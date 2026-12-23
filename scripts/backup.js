'use strict';
/** Consistent snapshot of the live database, without stopping the server. */
const path = require('path');
const fs = require('fs');
const { openDb } = require('../src/db');

const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const outDir = path.resolve(process.argv[3] || path.join(__dirname, '..', 'backups'));
const source = path.join(dataDir, 'creditledger.db');
if (!fs.existsSync(source)) { console.error(`No database at ${source}`); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.join(outDir, `creditledger-${stamp}.db`);
const db = openDb(source);
db.prepare('VACUUM INTO ?').run(target);
db.close();
console.log(target);
