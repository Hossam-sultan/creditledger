'use strict';
/**
 * The staff data library. Read-only by construction: the SQL is checked to be a single
 * SELECT/WITH, then run on a separate read-only connection with a row cap.
 */
const express = require('express');
const { fail, todayIn, addDays, monthStart, toCsv } = require('../util');
const { can } = require('../auth');
const { entries } = require('../library/queries');
const { openReadOnly } = require('../db');

const FORBIDDEN = /\b(insert|update|delete|drop|alter|create|replace|attach|detach|pragma|vacuum|reindex|begin|commit|rollback)\b/i;

function isReadOnlySql(sql) {
  const trimmed = String(sql).trim().replace(/;$/, '');
  if (!/^(select|with)\b/i.test(trimmed)) return false;
  if (trimmed.includes(';')) return false;
  return !FORBIDDEN.test(trimmed);
}

function resolveDefaults(params, tz, now) {
  const today = todayIn(tz, now);
  const weekStart = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const map = { today, week_start: weekStart, month_start: monthStart(today), year_start: `${today.slice(0, 4)}-01-01`, current: today.slice(0, 7) };
  const out = {};
  for (const p of params) {
    if (p.default === undefined) continue;
    out[p.name] = map[p.default] ?? p.default;
  }
  return out;
}

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo';

  const visible = (role) => entries.filter((e) => e.roles.includes(role));

  r.get('/library', auth.requireAuth, (req, res) => {
    const list = visible(req.user.role).map((e) => ({
      id: e.id, title: e.title, description: e.description, roles: e.roles, params: e.params, sql: e.sql, sqlServer: e.sqlServer,
    }));
    res.json({ readOnly: true, entries: list });
  });

  function runEntry(req, res, { csv = false } = {}) {
    const entry = entries.find((e) => e.id === req.params.id);
    if (!entry) return fail(res, 'query_not_found', {}, 404);
    if (!entry.roles.includes(req.user.role)) return fail(res, 'not_allowed', {}, 403);
    if (!isReadOnlySql(entry.sql)) return fail(res, 'query_not_read_only', {}, 500);
    const b = req.user.business_id;
    const tz = tzOf(b);
    const supplied = { ...(req.method === 'GET' ? req.query : req.body?.params || {}) };
    const params = { ...resolveDefaults(entry.params, tz, ctx.now()) };
    for (const p of entry.params) {
      const v = supplied[p.name];
      if (v !== undefined && v !== '') {
        if (p.type === 'number' && Number.isNaN(Number(v))) return fail(res, 'param_invalid', { field: p.name });
        params[p.name] = p.type === 'number' ? Number(v) : String(v);
      } else if (p.required) {
        return fail(res, 'param_required', { field: p.name }, 422);
      }
    }
    params.business_id = b;
    let rows;
    let columns = [];
    try {
      const ro = openReadOnly(db.name);
      try {
        const stmt = ro.prepare(`SELECT * FROM (${entry.sql}) LIMIT 501`);
        columns = stmt.columns().map((c) => c.name);
        rows = stmt.all(params);
      } finally { ro.close(); }
    } catch (e) {
      return fail(res, 'query_failed', { detail: String(e.message).slice(0, 300) }, 422);
    }
    const truncated = rows.length > 500;
    if (truncated) rows = rows.slice(0, 500);
    if (!columns.length && rows.length) columns = Object.keys(rows[0]);
    if (csv) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${entry.id}.csv"`);
      return res.send(toCsv(columns.map((k) => ({ key: k })), rows));
    }
    res.json({ id: entry.id, columns, rows, truncated, readOnly: true });
  }

  r.post('/library/:id/run', auth.requireAuth, (req, res) => runEntry(req, res));
  r.get('/library/:id.csv', auth.requireAuth, (req, res) => runEntry(req, res, { csv: true }));

  return r;
};
