'use strict';
const crypto = require('crypto');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, saltB64, keyB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(keyB64, 'base64');
    const actual = crypto.scryptSync(password, salt, expected.length, { N: Number(N), r: Number(r), p: Number(p) });
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** A hash of a throwaway password, so a missing user costs the same time as a wrong password. */
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

const newSessionId = () => crypto.randomBytes(32).toString('hex');
const sessionKey = (id) => crypto.createHash('sha256').update(id).digest('hex');

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const SESSION_DAYS = 30;
const ROLES = ['owner', 'manager', 'cashier', 'customer', 'vendor'];
/** What each role may do. Enforced on the server; the UI only hides what it cannot do. */
const PERMISSIONS = {
  owner: ['read', 'write', 'money', 'costs', 'settings', 'users', 'admin', 'backup'],
  manager: ['read', 'write', 'money', 'costs', 'settings', 'backup'],
  cashier: ['read', 'write', 'money'],
  customer: ['portal'],
  vendor: ['portal'],
};

function can(role, permission) {
  return (PERMISSIONS[role] || []).includes(permission);
}

function createAuth(db, { cookieSecure }) {
  function currentUser(req) {
    const sid = parseCookies(req.headers.cookie).sid;
    if (!sid) return null;
    const row = db.prepare(`
      SELECT u.id, u.business_id, u.customer_id, u.supplier_id, u.name, u.email, u.phone, u.role, u.lang, u.active, s.expires_at,
             b.name AS business_name, b.currency, b.lang AS business_lang
      FROM sessions s JOIN users u ON u.id = s.user_id JOIN businesses b ON b.id = u.business_id
      WHERE s.id = ?`).get(sessionKey(sid));
    if (!row || !row.active) return null;
    if (Date.parse(row.expires_at) < Date.now()) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionKey(sid));
      return null;
    }
    return row;
  }

  function startSession(res, userId) {
    const id = newSessionId();
    const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
    db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(sessionKey(id), userId, expires);
    const parts = [`sid=${id}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${SESSION_DAYS * 86400}`];
    if (cookieSecure) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
    return expires;
  }

  function endSession(req, res) {
    const sid = parseCookies(req.headers.cookie).sid;
    if (sid) db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionKey(sid));
    const parts = ['sid=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
    if (cookieSecure) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  // A customer or a supplier login reaches its own portal and nothing else - never the shop's books.
  const PORTAL_ALLOWED = ['/api/portal/', '/api/vendor/', '/api/auth/me', '/api/auth/logout'];

  function requireAuth(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: { code: 'not_signed_in' } });
    const url = req.originalUrl || req.url || '';
    if ((user.role === 'customer' || user.supplier_id) && !PORTAL_ALLOWED.some((p) => url.startsWith(p))) {
      return res.status(403).json({ error: { code: 'not_allowed' } });
    }
    req.user = user;
    next();
  }

  function requirePermission(permission) {
    return (req, res, next) => {
      if (!req.user) return res.status(401).json({ error: { code: 'not_signed_in' } });
      if (!can(req.user.role, permission)) return res.status(403).json({ error: { code: 'not_allowed' } });
      next();
    };
  }

  return { currentUser, startSession, endSession, requireAuth, requirePermission, cookieSecure };
}

module.exports = { hashPassword, verifyPassword, DUMMY_HASH, parseCookies, createAuth, can, ROLES, PERMISSIONS, SESSION_DAYS };
