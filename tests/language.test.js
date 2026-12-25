'use strict';
/**
 * The repo is read on GitHub, so everything a person reads there is in English: documentation, code
 * comments, test names. The product itself is bilingual - the UI strings and the Arabic names in the
 * data stay Arabic - so this test checks the documentation and the comments, not the product.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const arabic = /[\u0600-\u06FF]/;

const DOCS = ['README.md', 'TEST_PLAN.md', 'COMPARISON.md', 'COMPETITORS.md', 'LICENSE',
  'docs/GL-DESIGN.md', 'docs/DEMO.md', 'docs/LICENSING.md', 'docs/diagram.md'];

/** Every JavaScript file under src/, scripts/ and tests/. */
function jsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) jsFiles(rel, out);
    else if (entry.name.endsWith('.js')) out.push(rel);
  }
  return out;
}

test('repo language: no documentation file contains Arabic', () => {
  const offenders = [];
  for (const doc of DOCS) {
    const file = path.join(root, doc);
    if (!fs.existsSync(file)) continue;
    if (arabic.test(fs.readFileSync(file, 'utf8'))) offenders.push(doc);
  }
  assert.deepEqual(offenders, [], `these files must be English: ${offenders.join(', ')}`);
});

test('repo language: no code comment contains Arabic', () => {
  const offenders = [];
  for (const rel of [...jsFiles('src'), ...jsFiles('scripts'), ...jsFiles('tests')]) {
    const lines = fs.readFileSync(path.join(root, rel), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const trimmed = line.trim();
      const isComment = trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*');
      if (isComment && arabic.test(line)) offenders.push(`${rel}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, [], `comments must be English: ${offenders.join(', ')}`);
});

test('repo language: no file or directory name contains Arabic', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const rel = path.join(dir, entry.name);
      if (arabic.test(entry.name)) offenders.push(rel);
      if (entry.isDirectory()) walk(rel);
    }
  };
  walk('.');
  assert.deepEqual(offenders, [], `file names must be English: ${offenders.join(', ')}`);
});

test('repo language: test names are English', () => {
  const offenders = [];
  for (const rel of jsFiles('tests')) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const m of text.matchAll(/test\(\s*'([^']+)'/g)) {
      if (arabic.test(m[1])) offenders.push(`${rel}: ${m[1]}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('language: the two dictionaries carry exactly the same keys', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8');
  const window = {};
  new Function('window', source)(window);
  const ar = Object.keys(window.I18N.ar).sort();
  const en = Object.keys(window.I18N.en).sort();
  const missingInEn = ar.filter((k) => !en.includes(k));
  const missingInAr = en.filter((k) => !ar.includes(k));
  assert.deepEqual(missingInEn, [], 'keys the English side is missing');
  assert.deepEqual(missingInAr, [], 'keys the Arabic side is missing');
});

test('language: no English dictionary value is Arabic text', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8');
  const window = {};
  new Function('window', source)(window);
  const arabic = /[\u0600-\u06FF]/;
  const wrong = Object.entries(window.I18N.en).filter(([, v]) => typeof v === 'string' && arabic.test(v)).map(([k]) => k);
  assert.deepEqual(wrong, [], 'an English label that is really Arabic');
});
