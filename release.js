#!/usr/bin/env node
'use strict';
// Vault Finance — release script
//
//   node release.js            build ./release/ (index.html, sw.js, manifest.webmanifest) with sw.js stamped
//   node release.js --check    change nothing; exit 1 if ./sw.js is not stamped for the current ./index.html
//   node release.js --stamp    stamp ./sw.js in place (no release/ folder)
//
// The service worker's cache name is 'vault-finance-' + the first 8 hex characters of sha256(index.html), so it changes
// exactly when the app changes (and the old cache is evicted on the next visit). Nothing else in sw.js is touched.
// Only Node's own modules are used: no dependencies, no build step.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'release');
const FILES = ['index.html', 'sw.js', 'manifest.webmanifest'];     // what gets published; the manifest is optional
const NAME_RE = /const CACHE_NAME = 'vault-finance-[0-9a-zA-Z]*';/;

const die = msg => { console.error('release.js: ' + msg); process.exit(1); };
const read = f => { try { return fs.readFileSync(path.join(ROOT, f)); } catch (e) { return null; } };

const html = read('index.html'); if (!html) die('index.html not found in ' + ROOT);
const sw = read('sw.js');        if (!sw) die('sw.js not found in ' + ROOT);

// Sanity checks that would have caught earlier corruption: one document, balanced script tags.
const text = html.toString('utf8');
const count = (re) => (text.match(re) || []).length;
if (count(/<!DOCTYPE html/gi) !== 1 || count(/<\/html>/gi) !== 1) die('index.html does not contain exactly one document (doubled or truncated file?)');
if (count(/<script\b/gi) < count(/<\/script>/gi)) die('index.html has unbalanced <script> tags');

const hash = crypto.createHash('sha256').update(html).digest('hex').slice(0, 8);
const name = 'vault-finance-' + hash;
const swText = sw.toString('utf8');
if ((swText.match(new RegExp(NAME_RE.source, 'g')) || []).length !== 1) die("sw.js must contain exactly one line like: const CACHE_NAME = 'vault-finance-xxxxxxxx';");
const stamped = swText.replace(NAME_RE, `const CACHE_NAME = '${name}';`);

const mode = process.argv[2] || '';
if (mode === '--check') {
  if (stamped === swText) { console.log('OK: sw.js is stamped for this index.html (' + name + ')'); process.exit(0); }
  console.error('STALE: sw.js does not match index.html — expected ' + name); process.exit(1);
}
if (mode === '--stamp') {
  if (stamped !== swText) fs.writeFileSync(path.join(ROOT, 'sw.js'), stamped);
  console.log((stamped !== swText ? 'stamped ' : 'already stamped ') + 'sw.js -> ' + name); process.exit(0);
}
if (mode) die('unknown option ' + mode + ' (use --check or --stamp, or no option to build release/)');

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'index.html'), html);
fs.writeFileSync(path.join(OUT, 'sw.js'), stamped);
const man = read('manifest.webmanifest');
if (man) { try { JSON.parse(man.toString('utf8')); } catch (e) { die('manifest.webmanifest is not valid JSON: ' + e.message); } fs.writeFileSync(path.join(OUT, 'manifest.webmanifest'), man); }
else console.warn('note: manifest.webmanifest not found — release/ has no manifest');

console.log('release/ built: ' + FILES.filter(f => fs.existsSync(path.join(OUT, f))).join(', '));
console.log('cache name: ' + name + '  (index.html ' + html.length + ' bytes)');
