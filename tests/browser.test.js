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

test('a backup is suggested after 30 days, and "Not now" puts it off for another 30', async (t) => {
  const srv = http.createServer(server.listeners('request')[0]);
  await new Promise((r) => srv.listen(0, r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); srv.close(); srv.closeAllConnections(); });
  const page = await browser.newPage(), url = `http://localhost:${srv.address().port}/`;
  await page.route((u) => u.hostname !== 'localhost', (r) => r.abort());
  const ready = async () => { await page.goto(url); await page.waitForSelector('.home'); return page.locator('.backup-ask').count(); };
  assert.strictEqual(await ready(), 0, 'someone new is not asked');
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('book-moves:v1')); d.repertoires.forEach((r) => { r.created = Date.now() - 31 * 86400000; }); localStorage.setItem('book-moves:v1', JSON.stringify(d)); });
  assert.strictEqual(await ready(), 1);
  await page.click('[data-act="backup-later"]');
  assert.strictEqual(await page.locator('.backup-ask').count(), 0);
  assert.strictEqual(await ready(), 0);
  await page.evaluate(() => localStorage.setItem('book-moves:v1:backup-asked', String(Date.now() - 31 * 86400000)));
  assert.strictEqual(await ready(), 1);
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('.backup-ask [data-act="backup"]')]);
  assert.match(file.suggestedFilename(), /^book-moves-backup-/);
  assert.strictEqual(await ready(), 0);
});
