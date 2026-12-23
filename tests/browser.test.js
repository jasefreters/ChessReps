// Opens the site with every other website blocked, visits each page, and restores a backup.
import { test } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)('playwright');

const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', wasm: 'application/wasm' };
const server = http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html');
  try { const b = await readFile(new URL('..' + p, import.meta.url)); res.writeHead(200, { 'content-type': TYPES[p.split('.').pop()] || 'text/plain' }); res.end(b); } catch { res.writeHead(404); res.end(); }
});

test('the site starts with no other website available, and every page opens', async (t) => {
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage(), errors = [], seen = new Set();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route((u) => u.hostname !== 'localhost', (r) => r.abort());
  await page.goto(base);
  await page.waitForFunction(() => !document.querySelector('#app .loading'));
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('book-moves:v1')));
  assert.ok(saved.repertoires.length > 0);
  const id = saved.repertoires[0].id;
  for (const h of ['tactics', 'puzzles-hanging', 'puzzle-new', 'puzzle-paste', `edit-${id}`, `lines-${id}`, `train-${id}`, 'home']) {
    await page.evaluate((x) => { location.hash = x; }, h);
    await page.waitForTimeout(300);
    const text = (await page.textContent('#app')).trim();
    assert.ok(text.length > 40, h + ' is empty');
    assert.ok(!seen.has(text), h + ' shows the same as another page');
    seen.add(text);
  }
  await page.setInputFiles('#restore-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ repertoires: [{ ...saved.repertoires[0], name: 'From a backup' }] })) });
  await page.waitForTimeout(200);
  assert.notStrictEqual((await page.evaluate(() => JSON.parse(localStorage.getItem('book-moves:v1')))).repertoires[0].name, 'From a backup', 'a restore must be confirmed first');
  assert.deepStrictEqual(errors, []);
});
