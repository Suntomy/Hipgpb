import { createClient } from '@supabase/supabase-js';
import { verifyOpayCallback } from '../../lib/opay.js';

const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  try {
    const callback = req.body;
    if (!verifyOpayCallback(callback)) return res.status(401).json({ error: 'Invalid OPay signature' });
    const p = callback.payload;
    if (callback.type !== 'transaction-status' || p?.status !== 'SUCCESS' || p.refunded === true || p.currency !== 'NGN') return res.status(200).json({ received: true, credited: false });
    const { data: deposit, error } = await admin.from('gpb_opay_deposits').select('reference,amount_kobo').eq('reference', p.reference).maybeSingle();
    if (error || !deposit) return res.status(404).json({ error: 'Unknown transaction' });
    if (Number(p.amount) !== Number(deposit.amount_kobo)) return res.status(400).json({ error: 'Payment amount mismatch' });
    const { error: postingError } = await admin.rpc('gpb_post_opay_deposit', { p_reference: p.reference, p_transaction_id: String(p.transactionId) });
    if (postingError) { console.error('Ledger posting:', postingError.message); return res.status(500).json({ error: 'Ledger posting failed' }); }
    return res.status(200).json({ received: true, credited: true });
  } catch (error) { console.error('OPay webhook:', error.message); return res.status(500).json({ error: 'Webhook processing failed' }); }
}
