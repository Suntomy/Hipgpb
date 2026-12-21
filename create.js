import { createClient } from '@supabase/supabase-js';
import { createOpayPayment, generateReference } from '../../lib/opay.js';

const admin = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Login required' });
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);
    const { data: auth, error: authError } = await client.auth.getUser(token);
    if (authError || !auth.user) return res.status(401).json({ error: 'Invalid session' });
    const amountNaira = req.body?.amountNaira;
    if (!Number.isSafeInteger(amountNaira) || amountNaira < 100 || amountNaira > 1_000_000) return res.status(400).json({ error: 'Invalid deposit amount' });
    const reference = generateReference(); const amountKobo = amountNaira * 100; const db = admin();
    const { error: insertError } = await db.from('gpb_opay_deposits').insert({ reference, user_id: auth.user.id, amount_kobo: amountKobo, status: 'PENDING' });
    if (insertError) throw insertError;
    const payment = await createOpayPayment({ reference, amountKobo, user: { id: auth.user.id, name: auth.user.user_metadata?.full_name || 'GPB Customer', email: auth.user.email } });
    const { error: updateError } = await db.from('gpb_opay_deposits').update({ opay_order_no: payment.orderNo, cashier_url: payment.cashierUrl }).eq('reference', reference);
    if (updateError) throw updateError;
    return res.status(200).json({ success: true, reference, status: 'PENDING', cashierUrl: payment.cashierUrl });
  } catch (error) { console.error('OPay create:', error.message); return res.status(502).json({ error: 'Unable to create payment session' }); }
}
