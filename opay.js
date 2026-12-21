import crypto from 'node:crypto';

export const OPAY_URL = process.env.OPAY_MODE === 'live' ? 'https://liveapi.opaycheckout.com' : 'https://testapi.opaycheckout.com';
export function generateReference() { return `GPB${Date.now()}${crypto.randomBytes(5).toString('hex').toUpperCase()}`; }

export async function createOpayPayment({ reference, amountKobo, user }) {
  for (const key of ['OPAY_MERCHANT_ID', 'OPAY_PUBLIC_KEY', 'OPAY_PRIVATE_KEY', 'APP_URL']) {
    if (!process.env[key]) throw new Error(`Missing ${key}`);
  }
  const payload = {
    country: 'NG', reference,
    amount: { total: amountKobo, currency: 'NGN' },
    returnUrl: `${process.env.APP_URL}/?payment=return`,
    cancelUrl: `${process.env.APP_URL}/?payment=cancel`,
    callbackUrl: `${process.env.APP_URL}/api/opay/webhook`, expireAt: 30,
    userInfo: { userId: user.id, userName: user.name, userEmail: user.email },
    product: { name: 'Global Pilgrim Bank Deposit', description: 'Customer wallet funding' }
  };
  const response = await fetch(`${OPAY_URL}/api/v1/international/cashier/create`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPAY_PUBLIC_KEY}`, MerchantId: process.env.OPAY_MERCHANT_ID }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.code !== '00000' || !result.data?.cashierUrl) throw new Error(result.message || 'OPay payment creation failed');
  return result.data;
}

// Implemented to match the callback-signature construction supplied by the project owner.
// Confirm the exact canonicalization and signing algorithm against your assigned OPay merchant documentation before production.
export function verifyOpayCallback(callback) {
  const p = callback?.payload;
  const secret = process.env.OPAY_PRIVATE_KEY;
  if (!p || !callback.sha512 || !secret) return false;
  const signContent = `{Amount:"${p.amount}",Currency:"${p.currency}",Reference:"${p.reference}",Refunded:${p.refunded ? 't' : 'f'},Status:"${p.status}",Timestamp:"${p.timestamp}",Token:"${p.token || ''}",TransactionID:"${p.transactionId}"}`;
  const expected = crypto.createHmac('sha3-512', secret).update(signContent).digest('hex');
  const received = String(callback.sha512).toLowerCase();
  if (!/^[a-f0-9]{128}$/.test(received)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received, 'hex'));
}
