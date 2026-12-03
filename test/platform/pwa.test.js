// PWA (3.14): manifest, icon và service worker phải khớp phiên bản và trỏ tới file có thật.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const PUB = path.join(__dirname, '..', '..', 'public');
const VERSION = require('../../package.json').version;
const read = f => fs.readFileSync(path.join(PUB, f), 'utf8');

test('service worker, app.js và index.html cùng phiên bản với package.json', () => {
  assert.match(read('sw.js'), new RegExp(`const VERSION = '${VERSION.replace(/\./g, '\\.')}'`));
  assert.match(read('core/app.js'), new RegExp(`APP_VERSION = '${VERSION.replace(/\./g, '\\.')}'`));
  const vs = [...read('index.html').matchAll(/\?v=([\d.]+)/g)].map(m => m[1]);
  assert.ok(vs.length > 0);
  for (const v of vs) assert.strictEqual(v, VERSION);
});

test('mọi file cài sẵn trong service worker đều có thật và khớp với index.html', () => {
  const sw = read('sw.js');
  const list = sw.slice(sw.indexOf('const PRECACHE'), sw.indexOf('];'));
  const files = [...list.matchAll(/'(\/[^']+)'/g)].map(m => m[1]);
  const versioned = [...list.matchAll(/'(\/[^']+)' \+ Q/g)].map(m => m[1]);
  assert.ok(files.length >= 4);
  for (const f of files) assert.ok(fs.existsSync(path.join(PUB, f)), 'thiếu ' + f);
  const html = read('index.html');
  for (const f of versioned) assert.ok(html.includes(f + '?v=' + VERSION), 'index.html không nạp ' + f);
  // ngược lại: CSS/JS có ?v= trong index.html đều được cài sẵn
  for (const m of html.matchAll(/(?:href|src)="(\/[^"?]+)\?v=/g)) assert.ok(versioned.includes(m[1]), 'sw.js chưa cài sẵn ' + m[1]);
});

test('service worker không chặn /api, /health', () => {
  const sw = read('sw.js');
  assert.match(sw, /p === '\/api'/);
  assert.match(sw, /p === '\/health'/);
});

test('manifest hợp lệ và icon tồn tại', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.strictEqual(m.display, 'standalone');
  assert.ok(m.start_url && m.name && m.short_name);
  const sizes = m.icons.map(i => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  assert.ok(m.icons.some(i => i.purpose === 'maskable'));
  for (const i of m.icons) assert.ok(fs.existsSync(path.join(PUB, i.src)), 'thiếu ' + i.src);
  const html = read('index.html');
  assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon" href="\/icons\/apple-touch-icon.png"/);
});
