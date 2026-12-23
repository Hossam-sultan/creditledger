'use strict';
const express = require('express');
const { hashPassword, verifyPassword, DUMMY_HASH, can, ROLES } = require('../auth');
const { seedDemo, DEMO_EMAIL, DEMO_ACCOUNT_CAP } = require('../demo');
const { fail, str, isEmail } = require('../util');


const MAX_FAILS = 8;
const LOCK_MINUTES = 15;

module.exports = (ctx) => {
  const { db, auth, license, demo, demoAccountCap = DEMO_ACCOUNT_CAP } = ctx;
  const r = express.Router();

  const userPayload = (u) => ({
    id: u.id, name: u.name, email: u.email, phone: u.phone, lang: u.lang,
    role: u.supplier_id ? 'vendor' : u.role, customerId: u.customer_id, supplierId: u.supplier_id,
    businessId: u.business_id, businessName: u.business_name || u.business,
    currency: u.currency, timezone: u.tz,
    permissions: ['read', 'write', 'money', 'costs', 'settings', 'users', 'admin', 'backup', 'portal'].filter((p) => can(u.role, p)),
  });

  r.post('/register', (req, res) => {
    const business = str(req.body?.business, 120);
    const name = str(req.body?.name, 120);
    const email = str(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const tz = str(req.body?.timezone, 60) || 'Africa/Cairo';
    const lang = req.body?.lang === 'en' ? 'en' : 'ar';
    if (!business) return fail(res, 'business_required', { field: 'business' });
    if (!name) return fail(res, 'name_required', { field: 'name' });
    if (!isEmail(email)) return fail(res, 'email_invalid', { field: 'email' });
    if (password.length < 8) return fail(res, 'password_too_short', { field: 'password' });
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return fail(res, 'email_taken', { field: 'email' }, 409);

    const created = db.transaction(() => {
      if (ctx.demo) {
        const active = db.prepare('SELECT COUNT(*) AS count FROM demo_accounts').get().count;
        if (active >= demoAccountCap) {
          const oldest = db.prepare('SELECT business_id FROM demo_accounts ORDER BY created_at, business_id LIMIT 1').get();
          if (oldest) db.prepare('DELETE FROM businesses WHERE id = ?').run(oldest.business_id);
        }
        const businessId = seedDemo(db, {
          businessName: business, ownerName: name, ownerEmail: email, ownerPassword: password,
          lang, includePortalAccounts: false,
        });
        const owner = db.prepare(`SELECT u.*, b.name AS business_name, b.currency, b.tz FROM users u
          JOIN businesses b ON b.id = u.business_id WHERE u.email = ?`).get(email);
        db.prepare('INSERT INTO demo_accounts (business_id, owner_user_id) VALUES (?,?)').run(businessId, owner.id);
        return owner;
      }
      const b = db.prepare('INSERT INTO businesses (name, lang, tz) VALUES (?,?,?)').run(business, lang, tz);
      db.prepare("INSERT INTO warehouses (business_id, name, name_ar, is_default) VALUES (?,?,?,1)").run(b.lastInsertRowid, 'Main warehouse', 'المخزن الرئيسي');
      require('../gl').ensureChart(db, b.lastInsertRowid);
      const u = db.prepare('INSERT INTO users (business_id, name, email, password_hash, role, lang) VALUES (?,?,?,?,?,?)')
        .run(b.lastInsertRowid, name, email, hashPassword(password), 'owner', lang);
      return db.prepare(`SELECT u.*, b.name AS business_name, b.currency, b.tz FROM users u JOIN businesses b ON b.id = u.business_id WHERE u.id = ?`).get(u.lastInsertRowid);
    })();
    auth.startSession(res, created.id);
    res.status(201).json({ user: userPayload(created), demo: !!ctx.demo });
  });

  r.post('/login', (req, res) => {
    const identifier = str(req.body?.email ?? req.body?.identifier, 160);
    const email = identifier.toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const row = db.prepare(`SELECT u.*, b.name AS business_name, b.currency, b.tz FROM users u JOIN businesses b ON b.id = u.business_id
      WHERE u.email = ? OR (u.phone <> '' AND u.phone = ?)`).get(email, identifier);
    if (!row) { verifyPassword(password, DUMMY_HASH); return fail(res, 'bad_credentials', {}, 401); }
    if (!row.active) return fail(res, 'account_disabled', {}, 403);
    if (row.locked_until && Date.parse(row.locked_until) > Date.now()) return fail(res, 'account_locked', { minutes: LOCK_MINUTES }, 423);
    if (!verifyPassword(password, row.password_hash)) {
      const fails = row.failed_logins + 1;
      const lock = fails >= MAX_FAILS ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() : null;
      db.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?').run(lock ? 0 : fails, lock, row.id);
      return fail(res, 'bad_credentials', {}, 401);
    }
    db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').run(row.id);
    auth.startSession(res, row.id);
    // `demo` travels with the sign-in so the page can show the demo banner without a reload.
    res.json({ user: userPayload(row), demo: !!ctx.demo });
  });

  r.post('/demo-login', (req, res) => {
    if (!demo) return fail(res, 'not_found', {}, 404);
    const row = db.prepare(`SELECT u.*, b.name AS business_name, b.currency, b.tz FROM users u
      JOIN businesses b ON b.id = u.business_id WHERE u.email = ? AND u.role = 'owner' AND u.active = 1`).get(DEMO_EMAIL);
    if (!row) return fail(res, 'demo_unavailable', {}, 503);
    auth.startSession(res, row.id);
    res.json({ user: userPayload(row), demo: true });
  });

  r.post('/logout', (req, res) => {
    auth.endSession(req, res);
    res.json({ ok: true });
  });

  r.get('/me', auth.requireAuth, (req, res) => {
    const u = req.user;
    res.json({
      user: userPayload({ ...u, business: u.business_name }),
      license: { plan: license.plan, valid: license.valid, limits: { customers: license.limits.customers, users: license.limits.users } },
      demo: !!ctx.demo,
    });
  });

  r.patch('/me', auth.requireAuth, (req, res) => {
    const u = req.user;
    const updates = [];
    const args = [];
    if (typeof req.body?.name === 'string') { const name = str(req.body.name, 120); if (!name) return fail(res, 'name_required', { field: 'name' }); updates.push('name = ?'); args.push(name); }
    if (req.body?.lang === 'ar' || req.body?.lang === 'en') { updates.push('lang = ?'); args.push(req.body.lang); }
    if (typeof req.body?.password === 'string') {
      const current = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(u.id);
      if (!verifyPassword(req.body?.currentPassword || '', current.password_hash)) return fail(res, 'current_password_wrong', { field: 'currentPassword' });
      if (req.body.password.length < 8) return fail(res, 'password_too_short', { field: 'password' });
      updates.push('password_hash = ?'); args.push(hashPassword(req.body.password));
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    }
    if (!updates.length) return fail(res, 'nothing_to_update');
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...args, u.id);
    const fresh = db.prepare(`SELECT u.*, b.name AS business_name, b.currency, b.tz FROM users u JOIN businesses b ON b.id = u.business_id WHERE u.id = ?`).get(u.id);
    res.json({ user: userPayload(fresh) });
  });

  return r;
};
