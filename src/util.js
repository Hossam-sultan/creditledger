'use strict';
const { round2 } = require('./ledger');

const fail = (res, code, params = {}, status = 400) => res.status(status).json({ error: { code, params } });

const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));
const bool = (v) => v === true || v === 1 || v === '1' || v === 'true';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v) => typeof v === 'string' && DATE_RE.test(v) && !Number.isNaN(Date.parse(v));
const isEmail = (v) => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

/** Today's date in the business's own timezone, as YYYY-MM-DD. */
function todayIn(tz, now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function monthStart(dateStr) { return `${dateStr.slice(0, 7)}-01`; }

/** CSV with a UTF-8 BOM so Excel opens Arabic correctly. */
function toCsv(columns, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = columns.map((c) => esc(c.label || c.key)).join(',');
  const body = rows.map((r) => columns.map((c) => esc(typeof c.get === 'function' ? c.get(r) : r[c.key])).join(','));
  return `\uFEFF${[head, ...body].join('\r\n')}\r\n`;
}

function logActivity(db, businessId, userId, action, entity, entityId, detail = '') {
  db.prepare('INSERT INTO activity (business_id, user_id, action, entity, entity_id, detail) VALUES (?,?,?,?,?,?)')
    .run(businessId, userId || null, action, entity, entityId || null, String(detail).slice(0, 500));
}

module.exports = { fail, str, num, bool, isDate, isEmail, todayIn, addDays, monthStart, toCsv, logActivity, round2 };
