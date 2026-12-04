// Coordinator-side e2e for review fixes: cross-tab stale protection, malicious backup rejection, English sync UI.
// Usage: node site/e2e/smoke-t004.mjs <baseUrl> <outDir>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [base = 'http://127.0.0.1:3917/', out = 'shots-t004'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge' });
const results = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
await ctx.addInitScript(() => localStorage.setItem('archive-lang', 'zh'));
const errors = [];
async function open() {
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(String(e)));
  await p.goto(base); await p.waitForFunction(() => !!window.HB); await p.waitForTimeout(1200);
  for (let i = 0; i < 3; i++) { const c = p.locator('#authorNoteClose'); if (await c.isVisible().catch(() => false)) await c.click(); await p.waitForTimeout(150); }
  return p;
}

// cross-tab: A draws, B (stale) tries to save a custom card
const A = await open();
const B = await open();
await A.bringToFront();
await A.locator('#pouch').click({ force: true });
await A.waitForTimeout(3500);
const keysA = await A.evaluate(() => JSON.parse(localStorage.getItem('human-archive-pixel-2')).keys);
await B.bringToFront();
await B.waitForTimeout(1500);
const staleB = await B.evaluate(() => window.HB.isStale?.());
ok('B marked stale after A saves', staleB === true);
await B.screenshot({ path: path.join(out, '01-stale-tab.png') });
const wrote = await B.evaluate(() => { try { return window.HB.storeSave(); } catch (e) { return 'ERR ' + e.message; } });
ok('B storeSave refused', wrote === false, String(wrote));
const after = await B.evaluate(() => JSON.parse(localStorage.getItem('human-archive-pixel-2')).keys);
ok('A progress preserved', JSON.stringify(after) === JSON.stringify(keysA) && keysA.length > 0, JSON.stringify(after));
await A.close(); await B.close();

// malicious backup
const C = await open();
const evil = { kind: '100b-backup', v: 1, save: { keys: [], packs: { 'base:1:<img src=x onerror=window.__pwned=1>': 3, 'base:1': 2 }, currentPack: 'base:1"><svg onload=window.__pwned=1>' } };
const evilPath = path.join(out, 'evil-backup.json');
fs.writeFileSync(evilPath, JSON.stringify(evil));
await C.locator('#aboutButton').click();
await C.waitForTimeout(400);
const backupBtn = C.locator('#hb-backup');
if (await backupBtn.count()) {
  await backupBtn.click();
  await C.setInputFiles('#hb-backup-file', evilPath);
  await C.waitForTimeout(800);
  const confirm = C.locator('#dialog [data-hb-action="confirm-restore"], #dialog [data-hb-action="restore"]');
  if (await confirm.count()) await confirm.first().click().catch(() => {});
  await C.waitForTimeout(2000);
  await C.screenshot({ path: path.join(out, '02-evil-backup.png') });
}
await C.waitForFunction(() => !!window.HB).catch(() => {});
const packs = await C.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('human-archive-pixel-2') || '{}').packs || {}));
const pwned = await C.evaluate(() => !!window.__pwned);
ok('malicious pack keys not persisted', !packs.some(k => k.includes('<') || k.split(':').length > 2), JSON.stringify(packs));
ok('no script executed', !pwned);
await C.close();

// English sync UI
const ctxEn = await browser.newContext({ viewport: { width: 375, height: 812 } });
await ctxEn.addInitScript(() => localStorage.setItem('archive-lang', 'en'));
const E = await ctxEn.newPage();
await E.goto(base); await E.waitForFunction(() => !!window.HB); await E.waitForTimeout(1200);
for (let i = 0; i < 3; i++) { const c = E.locator('#authorNoteClose'); if (await c.isVisible().catch(() => false)) await c.click(); await E.waitForTimeout(150); }
await E.locator('#hb-account').click();
await E.waitForTimeout(500);
const text = await E.evaluate(() => document.querySelector('#dialog')?.innerText || '');
await E.screenshot({ path: path.join(out, '03-account-en.png') });
ok('account dialog in English', /Sign in|Log in/i.test(text) && !/[一-鿿]/.test(text), text.slice(0, 120).replace(/\n/g, ' / '));
await ctxEn.close();

ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
