'use strict';
/**
 * Replace the live database with a snapshot. The current file is kept next to it
 * as <name>.before-restore-<timestamp> so a wrong restore is reversible.
 */
const path = require('path');
const fs = require('fs');

const source = process.argv[2];
if (!source || !fs.existsSync(source)) { console.error('Usage: npm run restore -- backups/creditledger-<stamp>.db'); process.exit(1); }
const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const target = path.join(dataDir, 'creditledger.db');
fs.mkdirSync(dataDir, { recursive: true });
if (fs.existsSync(target)) {
  const keep = `${target}.before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  fs.copyFileSync(target, keep);
  console.log(`Current database kept at ${keep}`);
  for (const suffix of ['-wal', '-shm']) { try { fs.unlinkSync(target + suffix); } catch {} }
}
fs.copyFileSync(source, target);
console.log(`Restored ${source} -> ${target}`);
