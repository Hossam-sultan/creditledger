'use strict';
const express = require('express');
const path = require('path');
const { createAuth } = require('./auth');
const { verify: verifyLicense, PLANS } = require('./license');
const { todayIn } = require('./util');
const { DEMO_ACCOUNT_CAP } = require('./demo');

function createApp(db, opts = {}) {
  const app = express();
  const now = opts.now || (() => new Date());
  const publicKey = opts.licensePublicKey || null;
  const license = publicKey
    ? verifyLicense(process.env.LICENSE_KEY || opts.licenseKey, publicKey, now())
    : { valid: false, plan: 'free', limits: PLANS.free, reason: 'no_public_key' };

  const auth = createAuth(db, { cookieSecure: process.env.NODE_ENV === 'production' });
  const demo = process.env.DEMO_MODE === '1' || opts.demo === true;
  const ctx = { db, auth, now, license, todayIn, demo, demoAccountCap: opts.demoAccountCap ?? DEMO_ACCOUNT_CAP };

  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY ? 1 : false);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'");
    if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=15552000');
    next();
  });
  app.use(express.json({ limit: '200kb' }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.path.startsWith('/api/') && req.get('x-requested-with') !== 'fetch') {
      return res.status(403).json({ error: { code: 'csrf_check_failed' } });
    }
    next();
  });

  // Demo mode keeps the shared sample account read-only. Signup is allowed, but each signup gets
  // its own seeded copy, and all data-changing requests remain refused.
  if (demo) {
    const ALLOWED = new Set(['/auth/login', '/auth/demo-login', '/auth/logout', '/auth/register', '/demo/reset']);
    app.use('/api', (req, res, next) => {
      if (['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) return next();
      const path = req.path.replace(/\/+$/, '') || '/';
      // Running a staff query is a POST but reads only: the library runs on a read-only handle.
      if (ALLOWED.has(path) || /^\/library\/[^/]+\/run$/.test(path)) return next();
      return res.status(403).json({ error: { code: 'demo_read_only' } });
    });
  }

  // Books written before the journal existed, or edited straight in the database, get posted here.
  try {
    const gl = require('./gl');
    for (const row of db.prepare('SELECT id FROM businesses').all()) gl.catchUp(db, row.id);
  } catch (e) { console.error('general ledger catch-up failed:', e.message); }

  app.use('/api/auth', require('./routes/auth')(ctx));
  app.use('/api', require('./routes/catalog')(ctx));
  app.use('/api', require('./routes/sales')(ctx));
  app.use('/api', require('./routes/money')(ctx));
  app.use('/api', require('./routes/reports')(ctx));
  app.use('/api', require('./routes/analytics')(ctx));
  app.use('/api', require('./routes/inventory')(ctx));
  app.use('/api', require('./routes/latefees')(ctx));
  app.use('/api', require('./routes/books')(ctx));
  app.use('/api', require('./routes/reminders')(ctx));
  app.use('/api', require('./routes/quotes')(ctx));
  app.use('/api', require('./routes/credits')(ctx));
  app.use('/api', require('./routes/recurring')(ctx));
  app.use('/api', require('./routes/targets')(ctx));
  app.use('/api', require('./routes/alerts')(ctx));
  app.use('/api', require('./routes/importer')(ctx));
  app.use('/api', require('./routes/demo')(ctx));
  app.use('/api', require('./routes/portal')(ctx));
  app.use('/api', require('./routes/library')(ctx));
  app.use('/api', require('./routes/admin')(ctx));

  app.use('/api', (req, res) => res.status(404).json({ error: { code: 'not_found' } }));

  const pub = path.join(__dirname, '..', 'public');
  app.use(express.static(pub, { index: 'index.html', maxAge: '1h', setHeaders: (res, p) => {
    if (p.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache');
  } }));
  app.get('*', (req, res) => res.sendFile(path.join(pub, 'index.html')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'bad_json' } });
    console.error(err);
    const body = { error: { code: 'server_error' } };
    if (process.env.NODE_ENV !== 'production' && err) body.error.detail = String(err.message || err);
    res.status(500).json(body);
  });

  app.locals.ctx = ctx;
  return app;
}

module.exports = { createApp };
