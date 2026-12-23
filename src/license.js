'use strict';
/**
 * Optional offline licence. A key is `CL1.<base64url payload>.<base64url signature>`,
 * signed with an Ed25519 private key the seller keeps offline (scripts/license.js keygen).
 * Without a key the app runs on the free plan. Nothing here phones home.
 */
const crypto = require('crypto');

const PLANS = {
  free: { label: 'Free', customers: 25, users: 5 },
  solo: { label: 'Solo', customers: Infinity, users: 1 },
  business: { label: 'Business', customers: Infinity, users: 10 },
};

const b64u = (buf) => Buffer.from(buf).toString('base64url');

function sign(payload, privateKeyPem) {
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.sign(null, Buffer.from(body), privateKeyPem);
  return `CL1.${body}.${b64u(sig)}`;
}

function verify(key, publicKeyPem, now = new Date()) {
  if (!key) return { valid: false, plan: 'free', limits: PLANS.free, reason: 'no_key' };
  const parts = String(key).trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'CL1') return { valid: false, plan: 'free', limits: PLANS.free, reason: 'malformed' };
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return { valid: false, plan: 'free', limits: PLANS.free, reason: 'malformed' };
  }
  let ok = false;
  try {
    ok = crypto.verify(null, Buffer.from(parts[1]), publicKeyPem, Buffer.from(parts[2], 'base64url'));
  } catch {
    ok = false;
  }
  if (!ok) return { valid: false, plan: 'free', limits: PLANS.free, reason: 'bad_signature' };
  if (payload.expires && Date.parse(payload.expires) < now.getTime()) {
    return { valid: false, plan: 'free', limits: PLANS.free, reason: 'expired', payload };
  }
  const plan = PLANS[payload.plan] ? payload.plan : 'free';
  return { valid: plan !== 'free', plan, limits: PLANS[plan], payload, reason: 'ok' };
}

module.exports = { PLANS, sign, verify };
