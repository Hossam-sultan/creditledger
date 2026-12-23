'use strict';
/** The public demo: who it is, and a reset button that puts the sample book back. */
const express = require('express');
const { resetDemo, DEMO_EMAIL, DEMO_PASSWORD } = require('../demo');

module.exports = (ctx) => {
  const { db, auth, demo, demoAccountCap } = ctx;
  const r = express.Router();
  let lastReset = 0;

  r.get('/demo', (req, res) => {
    res.json({ demo: !!demo, accountCap: demo ? demoAccountCap : null, login: demo ? { email: DEMO_EMAIL, password: DEMO_PASSWORD } : null });
  });

  r.post('/demo/reset', auth.requireAuth, (req, res) => {
    if (!demo || req.user.email !== DEMO_EMAIL) return res.status(403).json({ error: { code: 'not_allowed' } });
    if (req.user.role !== 'owner') return res.status(403).json({ error: { code: 'not_allowed' } });
    const now = Date.now();
    if (now - lastReset < 60000) return res.status(429).json({ error: { code: 'reset_too_soon', params: { seconds: Math.ceil((60000 - (now - lastReset)) / 1000) } } });
    lastReset = now;
    resetDemo(db, req.user.business_id);
    auth.endSession(req, res);
    res.json({ ok: true });
  });

  return r;
};
