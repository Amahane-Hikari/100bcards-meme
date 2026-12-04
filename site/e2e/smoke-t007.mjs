// Coordinator-side e2e for t007: when the workshop draft cannot be stashed, a stale reload keeps the form and
// offers export / discard instead of reloading. Usage: node site/e2e/smoke-t007.mjs <baseUrl> <outDir>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [base = 'http://127.0.0.1:3917/', out = 'shots-t007'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge' });
const results = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };
const errors = [];
const closeNotes = async p => { for (let i = 0; i < 3; i++) { const c = p.locator('#authorNoteClose'); if (await c.isVisible().catch(() => false)) await c.click(); await p.waitForTimeout(150); } };
const boot = async p => { await p.goto(base); await p.waitForFunction(() => !!window.HB, null, { timeout: 30000 }); await p.waitForTimeout(1200); await closeNotes(p); };
const openPack = async p => { await p.locator('#pouch').click({ force: true }); await p.waitForTimeout(3500); };

for (const lang of ['zh', 'en']) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true, serviceWorkers: 'block' });
  await ctx.addInitScript(l => { if (!localStorage.getItem('archive-lang')) localStorage.setItem('archive-lang', l); }, lang);
  const A = await ctx.newPage(); A.on('pageerror', e => errors.push(String(e)));
  await boot(A); await openPack(A); await boot(A);
  const B = await ctx.newPage(); B.on('pageerror', e => errors.push(String(e)));
  await boot(B);
  await B.bringToFront();
  if (await B.locator('#resultBack').isVisible().catch(() => false)) await B.locator('#resultBack').click();
  await B.locator('#binderButton').click(); await B.waitForTimeout(500);
  await B.locator('#hb-workshop').click(); await B.waitForSelector('#hb-editor');
  await B.fill('#hb-editor [name=name]', 'First');
  await B.waitForTimeout(1500); // an older draft is stashed successfully
  await B.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (this === window.sessionStorage) throw new DOMException('quota', 'QuotaExceededError');
      return set.call(this, k, v);
    };
    window.__sameDocument = true;
  });
  await B.fill('#hb-editor [name=name]', 'Latest');
  await B.waitForTimeout(1200);
  await A.bringToFront(); await openPack(A);
  await B.bringToFront(); await B.waitForTimeout(1500);
  const staleShown = await B.locator('#hb-archive-stale').isVisible().catch(() => false);
  ok(`${lang}: stale prompt shown`, staleShown);
  if (await B.locator('#hb-stale-reload').isVisible().catch(() => false)) await B.locator('#hb-stale-reload').click();
  await B.waitForTimeout(1500);
  const state = await B.evaluate(() => ({
    same: window.__sameDocument === true,
    name: document.querySelector('#hb-editor [name=name]')?.value,
    exportShown: !document.querySelector('#hb-stale-export')?.hidden,
    discardShown: !document.querySelector('#hb-stale-discard')?.hidden,
    detail: document.querySelector('#hb-stale-detail')?.textContent,
  }));
  await B.screenshot({ path: path.join(out, `${lang}-stash-failed.png`) });
  ok(`${lang}: page not reloaded when the draft cannot be stashed`, state.same, JSON.stringify(state));
  ok(`${lang}: latest edit kept in the form`, state.name === 'Latest', state.name);
  ok(`${lang}: export and discard offered`, state.exportShown && state.discardShown, state.detail);
  const dl = B.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await B.locator('#hb-stale-export').click();
  const file = await dl;
  let exported = '';
  if (file) { const p = path.join(out, `${lang}-draft.json`); await file.saveAs(p); exported = fs.readFileSync(p, 'utf8'); }
  ok(`${lang}: exported draft contains the latest edit`, exported.includes('Latest'), file ? file.suggestedFilename() : 'no download');
  let asked = 0;
  B.once('dialog', d => { asked++; d.dismiss(); });
  await B.locator('#hb-stale-discard').click(); await B.waitForTimeout(800);
  ok(`${lang}: cancelling the discard confirmation keeps the page`, asked === 1 && await B.evaluate(() => window.__sameDocument === true));
  B.once('dialog', d => d.accept());
  await B.locator('#hb-stale-discard').click();
  await B.waitForFunction(() => !window.__sameDocument && !!window.HB, null, { timeout: 30000 });
  await B.waitForTimeout(2000);
  const reopened = await B.evaluate(() => document.querySelector('#hb-editor [name=name]')?.value ?? null);
  ok(`${lang}: discarding reloads onto the latest save without the old draft`, reopened !== 'First', String(reopened));
  await ctx.close();
}
ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
