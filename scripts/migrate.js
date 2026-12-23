'use strict';
const path = require('path');
const { openDb, migrate } = require('../src/db');
const file = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'creditledger.db');
const db = openDb(file);
migrate(db);
console.log(`Schema applied to ${file}`);
db.close();
