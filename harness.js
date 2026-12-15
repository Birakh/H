'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// ---- minimal DOM stubs ----
function makeEl(id) {
  const listeners = {};
  const el = {
    id,
    _children: [],
    style: {},
    classList: {
      _set: new Set(),
      add(...c){ c.forEach(x=>this._set.add(x)); },
      remove(...c){ c.forEach(x=>this._set.delete(x)); },
      toggle(c,f){ if(f===undefined){ this._set.has(c)?this._set.delete(c):this._set.add(c); } else if(f){ this._set.add(c);} else {this._set.delete(c);} },
      contains(c){ return this._set.has(c); }
    },
    dataset: {},
    addEventListener(evt, fn){ (listeners[evt] = listeners[evt]||[]).push(fn); },
    removeEventListener(){},
    dispatchEvent(){ return true; },
    querySelectorAll(){ return []; },
    querySelector(){ return null; },
    appendChild(c){ this._children.push(c); return c; },
    insertBefore(c){ this._children.unshift(c); return c; },
    remove(){},
    focus(){},
    blur(){},
    click(){},
    select(){},
    closest(){ return null; },
    contains(){ return false; },
    getAttribute(){ return null; },
    setAttribute(){},
    removeAttribute(){},
    get innerHTML(){ return this._innerHTML || ''; },
    set innerHTML(v){ this._innerHTML = v; },
    value: '',
    textContent: '',
    checked: false,
    disabled: false,
  };
  return el;
}

const elCache = new Map();
function getElementById(id) {
  if (!elCache.has(id)) elCache.set(id, makeEl(id));
  return elCache.get(id);
}

const documentStub = {
  addEventListener(){},
  removeEventListener(){},
  getElementById,
  querySelector(){ return null; },
  querySelectorAll(){ return []; },
  createElement(){ return makeEl('_created'); },
  createDocumentFragment(){ return makeEl('_frag'); },
  activeElement: null,
  documentElement: { style:{}, dataset:{}, setAttribute(){}, classList: { add(){}, remove(){}, toggle(){} } },
  body: makeEl('body'),
  cookie: '',
};

let _storage = {};
const localStorageStub = {
  getItem(k){ return Object.prototype.hasOwnProperty.call(_storage,k) ? _storage[k] : null; },
  setItem(k,v){ _storage[k] = String(v); },
  removeItem(k){ delete _storage[k]; },
  clear(){ _storage = {}; },
};

const navigatorStub = {
  serviceWorker: undefined,
  onLine: true,
  userAgent: 'node',
  clipboard: { writeText: () => Promise.resolve(), readText: () => Promise.resolve('') },
};

class EventStub {
  constructor(type, init = {}) { this.type = type; Object.assign(this, init); }
  preventDefault(){}
  stopPropagation(){}
}

const sandbox = {
  console,
  window: {},
  document: documentStub,
  navigator: navigatorStub,
  localStorage: localStorageStub,
  fetch: () => Promise.reject(new Error('network disabled in test harness')),
  matchMedia: () => ({ matches: false, addEventListener(){}, removeEventListener(){} }),
  Event: EventStub,
  CustomEvent: EventStub,
  setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  crypto: require('crypto').webcrypto,
  TextEncoder, TextDecoder,
  structuredClone,
  location: { href: 'http://localhost/', search: '', pathname: '/', reload(){} },
  addEventListener(){}, removeEventListener(){}, dispatchEvent(){},
  alert: () => {},
  confirm: () => true,
  prompt: () => null,
  URL,
  URLSearchParams,
  Blob: class Blob {},
  FileReader: class FileReader {},
};
sandbox.window = sandbox; // window === global scope, common browser-script assumption
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

const candidates = [
  process.argv[2],
  path.join(process.cwd(), 'index.html'),
  '/mnt/user-data/uploads/index.html',
  '/mnt/data/index.html',
].filter(Boolean);
const targetHtml = candidates.find(p => fs.existsSync(p));
if (!targetHtml) {
  console.error('HARNESS ERROR: no index.html found in', candidates);
  process.exit(1);
}

const src_html = fs.readFileSync(targetHtml, 'utf8');
const scriptMatches = [...src_html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if (scriptMatches.length !== 1) {
  console.log(`WARNING: found ${scriptMatches.length} inline <script> blocks (expected 1) — check for the doubled-document corruption bug before trusting anything else.`);
}
const src = scriptMatches[scriptMatches.length - 1][1];
try {
  vm.runInContext(src, sandbox, { filename: 'app.js' });
  console.log('SCRIPT LOADED OK (' + targetHtml + ')');
} catch (e) {
  console.log('SCRIPT LOAD ERROR:', e.stack);
  process.exit(1);
}

// ---- run self test + smoke test ----
try {
  const selfResult = vm.runInContext('typeof silentSelfTest === "function" ? silentSelfTest() : "NO_FN"', sandbox);
  console.log('silentSelfTest() returned:', JSON.stringify(selfResult, null, 2));
} catch (e) {
  console.log('silentSelfTest() THREW:', e.stack);
  process.exitCode = 1;
}

try {
  vm.runInContext(`
    (function(){
      globalThis.document.getElementById('smoke-list');
      globalThis.document.getElementById('smoke-badge');
      runSmokeTest();
    })();
  `, sandbox);
  const list = vm.runInContext(`document.getElementById('smoke-list').innerHTML`, sandbox);
  const badge = vm.runInContext(`document.getElementById('smoke-badge').innerHTML`, sandbox);
  console.log('SMOKE BADGE:', badge);
  console.log('SMOKE LIST HTML LENGTH:', list.length);
  console.log(list.replace(/<[^>]+>/g, m => m.includes('st-icon') ? m : '').replace(/\s+/g,' '));

  // ---- gate: any smoke-test failure fails this run, except the few that only fail because this Node page is a stub ----
  // (the real browser run in CI is the source of truth for those: they pass there). Add a name here only if it needs a real DOM.
  const KNOWN_STUB_ONLY = [/^help:/, /^getting started:/, /^faster unlock:/, /^quick unlock:/];
  const names = [...list.matchAll(/st-icon fail">✗<\/span>\s*<div class="st-body">\s*<div>([^<]*)<\/div>/g)].map(m => m[1].trim());
  const unexpected = names.filter(n => !KNOWN_STUB_ONLY.some(r => r.test(n)));
  if (!/\d+\/\d+ passed/.test(badge)) { console.log('GATE: the smoke test reported no result'); process.exitCode = 1; }
  console.log(`GATE: ${names.length - unexpected.length} known stub-only failure(s) ignored, ${unexpected.length} unexpected`);
  unexpected.forEach(n => console.log('GATE UNEXPECTED FAILURE:', n.slice(0, 240)));
  if (unexpected.length) process.exitCode = 1;
} catch (e) {
  console.log('runSmokeTest() THREW:', e.stack);
  process.exitCode = 1;
}

// the app starts timers that would keep Node alive forever
process.exit(process.exitCode || 0);
