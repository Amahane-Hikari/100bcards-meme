// Coordinator-side e2e for t002 (optional login, cloud sync, leaderboard). Needs tools/dev-server.mjs running.
// Usage: node site/e2e/smoke-t002.mjs <baseUrl> <outDir>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [base = 'http://127.0.0.1:8790/', out = 'shots-t002'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge' });
const results = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };
const errors = [];
const user = 'e2e玩家' + Date.now().toString(36).slice(-4);
const pass = 'e2e-pass-' + Date.now().toString(36);

async function fresh(viewport = { width: 1280, height: 860 }) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/40[19]|409|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(() => localStorage.setItem('archive-lang', 'zh'));
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.HB);
  await page.waitForTimeout(1200);
  for (let i = 0; i < 3; i++) { const c = page.locator('#authorNoteClose'); if (await c.isVisible().catch(() => false)) await c.click(); await page.waitForTimeout(150); }
  return { ctx, page };
}
async function openPack(page) {
  await page.locator('#pouch').click({ force: true });
  await page.waitForTimeout(3500);
  await page.reload(); await page.waitForFunction(() => !!window.HB); await page.waitForTimeout(1200);
  for (let i = 0; i < 3; i++) { const c = page.locator('#authorNoteClose'); if (await c.isVisible().catch(() => false)) await c.click(); await page.waitForTimeout(150); }
}
const keys = page => page.evaluate(() => window.HB.getSave().keys.slice().sort());

// --- A registers and uploads
const A = await fresh();
await openPack(A.page);
const keysA = await keys(A.page);
ok('A account button present', await A.page.locator('#hb-account').isVisible());
await A.page.locator('#hb-account').click();
await A.page.locator('[data-cloud="register"]').click();
await A.page.fill('#dialog [name=username]', user);
await A.page.fill('#dialog [name=password]', pass);
await A.page.screenshot({ path: path.join(out, '01-register.png') });
await A.page.locator('#dialog form button[type=submit]').click();
await A.page.waitForTimeout(3000);
await A.page.screenshot({ path: path.join(out, '02-account.png') });
const token = await A.page.evaluate(() => localStorage.getItem('100b-auth-v1'));
ok('A got session token', !!token);
const cloud = await A.page.evaluate(async t => (await fetch('/api/sync', { headers: { Authorization: 'Bearer ' + t } })).json(), token);
ok('A cloud save matches local', JSON.stringify((cloud.data?.save?.keys || []).slice().sort()) === JSON.stringify(keysA), `rev ${cloud.rev}, ${cloud.data?.save?.keys?.length} keys`);

// --- B has a different local save, logs in, gets a conflict, takes cloud
const B = await fresh({ width: 375, height: 812 });
await openPack(B.page);
await openPack(B.page);
const keysB = await keys(B.page);
ok('B local differs', JSON.stringify(keysB) !== JSON.stringify(keysA), `${keysB.length} keys`);
await B.page.locator('#hb-account').click();
await B.page.fill('#dialog [name=username]', user.toUpperCase());
await B.page.fill('#dialog [name=password]', pass);
await B.page.locator('#dialog form button[type=submit]').click();
await B.page.waitForTimeout(3000);
const conflictShown = await B.page.locator('[data-cloud="use-cloud"]').isVisible().catch(() => false);
await B.page.screenshot({ path: path.join(out, '03-conflict-mobile.png') });
ok('B sees conflict choice', conflictShown);
if (conflictShown) {
  const dl = B.page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await B.page.locator('[data-cloud="use-cloud"]').click();
  const download = await dl;
  ok('B local backup downloaded before overwrite', !!download, download ? download.suggestedFilename() : '');
  await B.page.waitForTimeout(4000);
  await B.page.waitForFunction(() => !!window.HB);
  ok('B now has cloud save', JSON.stringify(await keys(B.page)) === JSON.stringify(keysA));
}

// --- A plays more, closes the tab quickly; on reopen the newer local save uploads without a conflict
await A.page.evaluate(() => window.HB.closeDialog());
await A.page.waitForTimeout(400);
const before = (await keys(A.page)).length;
await openPack(A.page);
ok('A opened another pack', (await keys(A.page)).length > before);
await A.page.waitForTimeout(18000);
const cloud2 = await A.page.evaluate(async t => (await fetch('/api/sync', { headers: { Authorization: 'Bearer ' + t } })).json(), token);
ok('A auto-sync after play', cloud2.rev > cloud.rev && cloud2.data.save.keys.length === (await keys(A.page)).length, `rev ${cloud.rev}→${cloud2.rev}`);

// --- leaderboard
await A.page.locator('#trophyButton').click().catch(() => {});
await A.page.waitForTimeout(500);
const boardEntry = A.page.locator('#trophyTitle button, #trophyTitle [data-cloud]');
if (await boardEntry.count()) await boardEntry.first().click(); else { await A.page.locator('#hb-account').click(); await A.page.locator('[data-cloud="board"]').click(); }
await A.page.waitForTimeout(1500);
await A.page.screenshot({ path: path.join(out, '04-leaderboard.png') });
const board = await A.page.evaluate(async () => (await fetch('/api/leaderboard?board=cards&limit=50')).json());
ok('leaderboard lists A', board.entries?.some(e => e.name.toLowerCase() === user.toLowerCase()), JSON.stringify(board.entries?.slice(0, 3)));
const xss = await A.page.evaluate(async () => {
  const r = await fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: '<img src=x onerror=alert(1)>', password: 'whatever123' }) });
  return r.status;
});
ok('script-like username rejected', xss === 400, String(xss));

// --- logout returns to guest
await A.page.evaluate(() => window.HB.closeDialog());
await A.page.locator('#hb-account').click();
await A.page.locator('[data-cloud="logout"]').click();
await A.page.waitForTimeout(1500);
ok('logout clears token', !(await A.page.evaluate(() => localStorage.getItem('100b-auth-v1'))));
ok('no page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
await browser.close();
const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
