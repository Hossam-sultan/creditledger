'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDb, migrate } = require('../src/db');
const { createApp } = require('../src/app');

/** Boot the real app on an ephemeral port against a throwaway database file. */
async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-test-'));
  const db = openDb(path.join(dir, 'test.db'));
  migrate(db);
  const app = createApp(db, {});
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function call(method, url, body) {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', 'x-requested-with': 'fetch', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    let json;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, body: json };
  }
  return {
    db, server, base, call,
    close: () => new Promise((resolve) => { server.close(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); resolve(); }); }),
    setCookie: (c) => { cookie = c; },
    getCookie: () => cookie,
  };
}

async function owner(call, extra = {}) {
  const res = await call('POST', '/api/auth/register', { business: 'Nile Trading', name: 'Hossam', email: 'owner@example.com', password: 'secret123', ...extra });
  return res;
}

module.exports = { boot, owner };
