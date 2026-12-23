'use strict';
/**
 * Licence keys for selling CreditLedger as a self-hosted product.
 *
 *   node scripts/license.js keygen
 *   node scripts/license.js issue --plan business --customer "Ahmed Stores" --days 365
 *   node scripts/license.js verify <key>
 *
 * The private key never ships: keep license-private.pem offline, put the public key in
 * src/license-public.pem so the app can check a key without phoning home.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { sign, verify } = require('../src/license');

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const privPath = path.join(__dirname, '..', 'license-private.pem');
const pubPath = path.join(__dirname, '..', 'src', 'license-public.pem');

if (cmd === 'keygen') {
  if (fs.existsSync(privPath)) { console.error('license-private.pem already exists; move it away first.'); process.exit(1); }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(privPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  fs.writeFileSync(pubPath, publicKey.export({ type: 'spki', format: 'pem' }));
  console.log(`Private key: ${privPath} (keep it offline, never commit it)`);
  console.log(`Public key:  ${pubPath} (commit this)`);
} else if (cmd === 'issue') {
  if (!fs.existsSync(privPath)) { console.error('Run `node scripts/license.js keygen` first.'); process.exit(1); }
  const days = Number(opt('days', 365));
  const payload = {
    plan: opt('plan', 'solo'),
    customer: opt('customer', 'unlicensed'),
    issued: new Date().toISOString().slice(0, 10),
    expires: days > 0 ? new Date(Date.now() + days * 86400000).toISOString().slice(0, 10) : null,
  };
  console.log(sign(payload, fs.readFileSync(privPath, 'utf8')));
} else if (cmd === 'verify') {
  const key = args[1] || process.env.LICENSE_KEY;
  const pub = fs.existsSync(pubPath) ? fs.readFileSync(pubPath, 'utf8') : null;
  if (!pub) { console.error('No src/license-public.pem'); process.exit(1); }
  console.log(JSON.stringify(verify(key, pub), null, 2));
} else {
  console.log('Usage: keygen | issue --plan <free|solo|business> --customer <name> --days <n> | verify <key>');
}
