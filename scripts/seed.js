'use strict';
/**
 * Demo data for a fresh install: `npm run seed`.
 * Every row is written under a business whose name says it is sample data.
 */
const path = require('path');
const { openDb, migrate } = require('../src/db');
const { seedDemo, DEMO_EMAIL, DEMO_PASSWORD } = require('../src/demo');

const file = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'creditledger.db');
const db = openDb(file);
migrate(db);
if (db.prepare('SELECT COUNT(*) n FROM businesses').get().n > 0) {
  console.log('Database already has data; nothing seeded.');
  process.exit(0);
}
seedDemo(db);
console.log(`Demo data seeded. Owner: ${DEMO_EMAIL} / ${DEMO_PASSWORD}. Customer login: 01012345678 / ${DEMO_PASSWORD}`);
console.log(`Database: ${file}`);
db.close();
