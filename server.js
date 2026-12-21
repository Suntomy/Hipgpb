import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { createOpayPayment, generateReference } from './lib/opay.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.APP_URL || false }));
app.use(compression());
// OPay webhook needs the raw bytes for signature verification; parse JSON after preserving rawBody.
app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); } }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/api/', rateLimit({ windowMs: 60_000, limit: 100, standardHeaders: 'draft-8', legacyHeaders: false }));

const configured = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.SUPABASE_ANON_KEY);
const admin = configured ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
const anon = configured ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } }) : null;

async function requireUser(req, res, next) {
  try {
    if (!configured) return res.status(503).json({ error: 'Authentication is not configured. Add Supabase settings to the server environment.' });
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Login required.' });
    const { data, error } = await anon.auth.getUser(token);
    if (error || !data.user) return res.status(401).json({ error: 'Session is invalid or expired.' });
    req.user = data.user;
    next();
  } catch { res.status(401).json({ error: 'Unable to verify session.' }); }
}

async function requireAdmin(req, res, next) {
  const { data, error } = await admin.from('gpb_profiles').select('role').eq('id', req.user.id).single();
  if (error || data?.role !== 'admin') return res.status(403).json({ error: 'Administrator permission required.' });
  next();
}

app.get('/api/config', (_req, res) => res.json({ supabaseUrl: process.env.SUPABASE_URL || '', supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '' }));

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'Global Pilgrim Bank', mode: process.env.NODE_ENV || 'development', databaseConfigured: configured }));

app.get('/api/me', requireUser, async (req, res) => {
  const { data: profile, error } = await admin.from('gpb_profiles').select('id, full_name, email, role, kyc_status, created_at').eq('id', req.user.id).single();
  if (error) return res.status(404).json({ error: 'Customer profile not found.' });
  const { data: accounts, error: accountError } = await admin.from('gpb_accounts').select('id, account_number, currency, account_type, status').eq('user_id', req.user.id);
  if (accountError) return res.status(500).json({ error: 'Unable to load accounts.' });
  const { data: balances, error: balanceError } = await admin.rpc('gpb_account_balances', { p_user_id: req.user.id });
  if (balanceError) return res.status(500).json({ error: 'Unable to calculate ledger balances.' });
  res.json({ profile, accounts, balances });
});

app.post('/api/opay/create', requireUser, async (req, res) => {
  try {
    if (!configured) return res.status(503).json({ error: 'Database is not configured.' });
    const amountNaira = req.body?.amountNaira;
    if (!Number.isSafeInteger(amountNaira) || amountNaira < 100 || amountNaira > 1_000_000) return res.status(400).json({ error: 'Enter an amount between ₦100 and ₦1,000,000.' });
    const reference = generateReference();
    const amountKobo = amountNaira * 100;
    const { error: insertError } = await admin.from('gpb_opay_deposits').insert({ reference, user_id: req.user.id, amount_kobo: amountKobo, status: 'PENDING' });
    if (insertError) throw insertError;
    const payment = await createOpayPayment({ reference, amountKobo, user: { id: req.user.id, name: req.user.user_metadata?.full_name || 'GPB Customer', email: req.user.email } });
    const { error: updateError } = await admin.from('gpb_opay_deposits').update({ opay_order_no: payment.orderNo, cashier_url: payment.cashierUrl }).eq('reference', reference);
    if (updateError) throw updateError;
    res.json({ success: true, reference, status: 'PENDING', cashierUrl: payment.cashierUrl });
  } catch (err) {
    console.error('OPay create error:', err.message);
    res.status(502).json({ error: 'Could not start payment. Check merchant configuration and server logs.' });
  }
});

// The webhook handler is intentionally not mounted through requireUser: payment providers call it server-to-server.
app.post('/api/opay/webhook', async (req, res) => {
  try {
    const { verifyOpayCallback } = await import('./lib/opay.js');
    const callback = req.body;
    if (!verifyOpayCallback(callback)) return res.status(401).json({ error: 'Invalid payment signature.' });
    const p = callback.payload;
    if (callback.type !== 'transaction-status' || p?.status !== 'SUCCESS' || p?.refunded === true || p?.currency !== 'NGN') return res.status(200).json({ received: true, credited: false });
    const { data: deposit, error } = await admin.from('gpb_opay_deposits').select('reference,user_id,amount_kobo,status').eq('reference', p.reference).maybeSingle();
    if (error || !deposit) return res.status(404).json({ error: 'Unknown payment reference.' });
    if (Number(p.amount) !== Number(deposit.amount_kobo)) return res.status(400).json({ error: 'Payment amount mismatch.' });
    const { error: creditError } = await admin.rpc('gpb_post_opay_deposit', { p_reference: p.reference, p_transaction_id: String(p.transactionId) });
    if (creditError) { console.error('Ledger posting failed:', creditError.message); return res.status(500).json({ error: 'Ledger posting failed.' }); }
    res.json({ received: true, credited: true });
  } catch (err) {
    console.error('OPay webhook error:', err.message);
    res.status(500).json({ error: 'Webhook processing failed.' });
  }
});

app.get('/api/admin/overview', requireUser, requireAdmin, async (_req, res) => {
  const [customers, journals, exceptions] = await Promise.all([
    admin.from('gpb_profiles').select('id,full_name,email,kyc_status,created_at').order('created_at', { ascending: false }).limit(100),
    admin.from('gpb_journal_entries').select('id,reference_id,description,status,created_at').order('created_at', { ascending: false }).limit(100),
    admin.from('gpb_reconciliation_records').select('id,reference,provider,status,created_at').neq('status', 'MATCHED').limit(100)
  ]);
  if (customers.error || journals.error || exceptions.error) return res.status(500).json({ error: 'Unable to load admin overview.' });
  res.json({ customers: customers.data, journals: journals.data, reconciliation: exceptions.data });
});

app.post('/api/support/messages', requireUser, async (req, res) => {
  const subject = String(req.body?.subject || '').trim().slice(0, 140);
  const message = String(req.body?.message || '').trim().slice(0, 5000);
  if (!subject || !message) return res.status(400).json({ error: 'Subject and message are required.' });
  const { data, error } = await admin.from('gpb_support_messages').insert({ user_id: req.user.id, subject, message }).select('id,created_at').single();
  if (error) return res.status(500).json({ error: 'Message could not be saved.' });
  res.status(201).json({ success: true, message: data });
});

app.get(/.*/, (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
const port = Number(process.env.PORT || 3100);
if (process.env.NODE_ENV !== 'production' || process.env.RUN_LOCAL_SERVER === 'true') {
  app.listen(port, () => console.log(`Global Pilgrim Bank listening on ${port}`));
}

export default app;
