'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { fail, str, isEmail, logActivity } = require('../util');
const { hashPassword } = require('../auth');
const { ROLES } = require('../auth');

module.exports = (ctx) => {
  const { db, auth, license } = ctx;
  const r = express.Router();

  r.get('/settings', auth.requireAuth, (req, res) => {
    const b = db.prepare('SELECT id, name, currency, lang, tz, phone, address, vat_rate, late_fee_type, late_fee_value, late_fee_grace_days, cost_of_money_rate FROM businesses WHERE id = ?').get(req.user.business_id);
    res.json({ business: b });
  });

  r.patch('/settings', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const b = req.user.business_id;
    const sets = [];
    const args = [];
    for (const [k, col] of Object.entries({ name: 'name', currency: 'currency', lang: 'lang', tz: 'tz', phone: 'phone', address: 'address' })) {
      if (typeof req.body?.[k] === 'string') { sets.push(`${col} = ?`); args.push(str(req.body[k], 160)); }
    }
    for (const [k, col] of Object.entries({ lateFeeType: 'late_fee_type' })) {
      if (typeof req.body?.[k] === 'string') {
        if (!['none', 'flat', 'percent'].includes(req.body[k])) return fail(res, 'late_fee_type_invalid', { field: k });
        sets.push(`${col} = ?`); args.push(req.body[k]);
      }
    }
    for (const [k, col] of Object.entries({ lateFeeValue: 'late_fee_value', lateFeeGraceDays: 'late_fee_grace_days', costOfMoneyRate: 'cost_of_money_rate' })) {
      if (req.body?.[k] !== undefined) {
        const v = Number(req.body[k]);
        if (!(v >= 0)) return fail(res, 'value_invalid', { field: k });
        sets.push(`${col} = ?`); args.push(v);
      }
    }
    if (req.body?.vatRate !== undefined) {
      const rate = Number(req.body.vatRate);
      if (!(rate >= 0 && rate <= 100)) return fail(res, 'vat_invalid', { field: 'vatRate' });
      sets.push('vat_rate = ?'); args.push(rate);
    }
    if (!sets.length) return fail(res, 'nothing_to_update');
    if (req.body?.lang && !['ar', 'en'].includes(req.body.lang)) return fail(res, 'lang_invalid', { field: 'lang' });
    db.prepare(`UPDATE businesses SET ${sets.join(', ')} WHERE id = ?`).run(...args, b);
    logActivity(db, b, req.user.id, 'settings.update', 'business', b);
    res.json({ business: db.prepare('SELECT id, name, currency, lang, tz, phone, address FROM businesses WHERE id = ?').get(b) });
  });

  r.get('/users', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const rows = db.prepare(`SELECT u.id, u.name, u.email, u.phone,
        CASE WHEN u.supplier_id IS NOT NULL THEN 'vendor' ELSE u.role END AS role,
        u.active, u.customer_id, c.name AS customer_name, u.supplier_id, s.name AS supplier_name
      FROM users u LEFT JOIN customers c ON c.id = u.customer_id LEFT JOIN suppliers s ON s.id = u.supplier_id
      WHERE u.business_id = ? ORDER BY role, u.name`).all(req.user.business_id);
    res.json({ users: rows });
  });

  r.post('/users', auth.requireAuth, auth.requirePermission('users'), (req, res) => {
    const b = req.user.business_id;
    const name = str(req.body?.name, 120);
    const email = str(req.body?.email, 160).toLowerCase();
    const phone = str(req.body?.phone, 40);
    const role = ROLES.includes(req.body?.role) && req.body.role !== 'customer' ? req.body.role : 'cashier';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!name) return fail(res, 'name_required', { field: 'name' });
    if (!email && !phone) return fail(res, 'email_or_phone_required', { field: 'email' });
    if (email && !isEmail(email)) return fail(res, 'email_invalid', { field: 'email' });
    if (password.length < 8) return fail(res, 'password_too_short', { field: 'password' });
    const staffCount = db.prepare("SELECT COUNT(*) AS n FROM users WHERE business_id = ? AND role <> 'customer' AND active = 1").get(b).n;
    if (license.limits.users !== Infinity && staffCount >= license.limits.users) return fail(res, 'license_user_limit', { limit: license.limits.users }, 402);
    if (email && db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return fail(res, 'email_taken', { field: 'email' }, 409);
    if (phone && db.prepare('SELECT 1 FROM users WHERE business_id = ? AND phone = ?').get(b, phone)) return fail(res, 'phone_taken', { field: 'phone' }, 409);
    const u = db.prepare('INSERT INTO users (business_id, name, email, phone, password_hash, role) VALUES (?,?,?,?,?,?)')
      .run(b, name, email || null, phone, hashPassword(password), role);
    logActivity(db, b, req.user.id, 'user.create', 'user', u.lastInsertRowid, `${name} ${role}`);
    res.status(201).json({ user: db.prepare('SELECT id, name, email, phone, role, active FROM users WHERE id = ?').get(u.lastInsertRowid) });
  });

  r.patch('/users/:id', auth.requireAuth, auth.requirePermission('users'), (req, res) => {
    const b = req.user.business_id;
    const u = db.prepare('SELECT * FROM users WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!u) return fail(res, 'user_not_found', {}, 404);
    if (u.role === 'owner' && req.body?.role && req.body.role !== 'owner') {
      const owners = db.prepare("SELECT COUNT(*) AS n FROM users WHERE business_id = ? AND role = 'owner' AND active = 1").get(b).n;
      if (owners <= 1) return fail(res, 'last_owner');
    }
    const sets = [];
    const args = [];
    if (typeof req.body?.name === 'string') { sets.push('name = ?'); args.push(str(req.body.name, 120)); }
    if (req.body?.role && ROLES.includes(req.body.role)) { sets.push('role = ?'); args.push(req.body.role); }
    if (req.body?.active !== undefined) { sets.push('active = ?'); args.push(req.body.active ? 1 : 0); }
    if (typeof req.body?.password === 'string') {
      if (req.body.password.length < 8) return fail(res, 'password_too_short', { field: 'password' });
      sets.push('password_hash = ?'); args.push(hashPassword(req.body.password));
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    }
    if (!sets.length) return fail(res, 'nothing_to_update');
    db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...args, u.id);
    logActivity(db, b, req.user.id, 'user.update', 'user', u.id, u.name);
    res.json({ user: db.prepare('SELECT id, name, email, phone, role, active FROM users WHERE id = ?').get(u.id) });
  });

  /** Give a customer his own login (phone + password) so he can see his own account. */
  r.post('/customers/:id/portal', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const b = req.user.business_id;
    const c = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!c) return fail(res, 'customer_not_found', {}, 404);
    const phone = str(req.body?.phone, 40) || c.phone;
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!phone) return fail(res, 'phone_required', { field: 'phone' });
    if (password.length < 8) return fail(res, 'password_too_short', { field: 'password' });
    const existing = db.prepare("SELECT * FROM users WHERE business_id = ? AND customer_id = ? AND role = 'customer'").get(b, c.id);
    if (existing) {
      db.prepare('UPDATE users SET phone = ?, password_hash = ?, active = 1, name = ? WHERE id = ?')
        .run(phone, hashPassword(password), c.name, existing.id);
      logActivity(db, b, req.user.id, 'portal.reset', 'customer', c.id, c.name);
      return res.json({ portal: { id: existing.id, phone } });
    }
    const u = db.prepare("INSERT INTO users (business_id, customer_id, name, phone, password_hash, role) VALUES (?,?,?,?,?,'customer')")
      .run(b, c.id, c.name, phone, hashPassword(password));
    if (c.phone !== phone) db.prepare('UPDATE customers SET phone = ? WHERE id = ?').run(phone, c.id);
    logActivity(db, b, req.user.id, 'portal.create', 'customer', c.id, c.name);
    res.status(201).json({ portal: { id: u.lastInsertRowid, phone } });
  });

  r.get('/license', auth.requireAuth, (req, res) => {
    res.json({ license: { plan: license.plan, valid: license.valid, reason: license.reason, limits: { customers: license.limits.customers, users: license.limits.users }, payload: license.payload || null } });
  });

  r.get('/activity', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const rows = db.prepare(`SELECT a.*, u.name AS user_name FROM activity a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.business_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT 200`).all(req.user.business_id);
    res.json({ activity: rows });
  });

  /** Owner downloads a consistent snapshot of the database (SQLite VACUUM INTO). */
  r.get('/admin/backup', auth.requireAuth, auth.requirePermission('backup'), (req, res) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(os.tmpdir(), `creditledger-${stamp}.db`);
    try {
      db.prepare('VACUUM INTO ?').run(target);
      res.download(target, `creditledger-${stamp}.db`, () => { try { fs.unlinkSync(target); } catch {} });
    } catch (e) {
      try { fs.unlinkSync(target); } catch {}
      fail(res, 'backup_failed', { detail: String(e.message) }, 500);
    }
  });

  return r;
};
