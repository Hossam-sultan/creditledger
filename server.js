'use strict';
const path = require('path');
const fs = require('fs');
const { openDb, migrate } = require('./src/db');
const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = openDb(path.join(DATA_DIR, 'creditledger.db'));
migrate(db);

const publicKeyPath = path.join(__dirname, 'src', 'license-public.pem');
const licensePublicKey = fs.existsSync(publicKeyPath) ? fs.readFileSync(publicKeyPath, 'utf8') : null;

// DEMO_MODE: a public instance that shows a working book and can be reset by anyone.
if (process.env.DEMO_MODE === '1' && db.prepare('SELECT COUNT(*) n FROM businesses').get().n === 0) {
  require('./src/demo').seedDemo(db);
  console.log('DEMO_MODE: demo data seeded');
}

const app = createApp(db, { licensePublicKey, demo: process.env.DEMO_MODE === '1' });
const server = app.listen(PORT, () => {
  console.log(`CreditLedger listening on http://localhost:${PORT}  (data: ${DATA_DIR})`);
});

function shutdown() {
  server.close(() => { try { db.close(); } catch {} process.exit(0); });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
module.exports = { app, db, server };
