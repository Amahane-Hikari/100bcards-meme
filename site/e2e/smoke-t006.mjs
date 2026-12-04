// Coordinator-side e2e after merging the upstream ACG pack: an ACG pack opens an ACG card in zh and en, the card
// survives reload / backup validation, leaderboard stats count it as a card but not as a meme.
// Usage: node site/e2e/smoke-t006.mjs <baseUrl> <outDir>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [base = 'http://127.0.0.1:3917/', out = 'shots-t006'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const acg = JSON.parse(fs.readFileSync(new URL('../../data/acg.json', import.meta.url), 'utf8'));
const acgIds = new Set(acg.map(a => a.id));
const browser = await chromium.launch({ channel: 'msedge' });
const results = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };
const errors = [];

for (const lang of ['zh', 'en']) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  await ctx.addInitScript(l => { if (!localStorage.getItem('archive-lang')) localStorage.setItem('archive-lang', l); }, lang);
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(String(e)));
  const boot = async () => {
    await p.goto(base); await p.waitForFunction(() => !!window.HB, null, { timeout: 30000 }); await p.waitForTimeout(1200);
    for (let i = 0; i < 3; i++) { const c = p.locator('#authorNoteClose'); if (await c.isVisible().catch(() => false)) await c.click(); await p.waitForTimeout(150); }
  };
  await boot();
  await p.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('human-archive-pixel-2') || 'null') || window.HB.getSave();
    s.packs = { ...(s.packs || {}), 'acg:1': 3 }; s.currentPack = 'acg:1';
    localStorage.setItem('human-archive-pixel-2', JSON.stringify(s));
  });
  await boot();
  const pack = await p.evaluate(() => ({ current: window.HB.getSave().currentPack, n: window.HB.getSave().packs['acg:1'] }));
  ok(`${lang}: acg:1 pack accepted on load`, pack.current === 'acg:1' && pack.n === 3, JSON.stringify(pack));
  await p.locator('#pouch').click({ force: true });
  await p.waitForTimeout(3500);
  await p.screenshot({ path: path.join(out, `${lang}-acg-card.png`) });
  const keys = await p.evaluate(() => window.HB.getSave().keys);
  const got = keys.map(k => Number(k.split(':')[0])).filter(id => acgIds.has(id));
  ok(`${lang}: ACG pack draws an ACG card`, got.length === 1, keys.join(','));
  const name = await p.evaluate(() => document.querySelector('#personName')?.textContent || '');
  const entry = acg.find(a => a.id === got[0]);
  if (lang === 'en') ok('en: ACG card shows a latin name', /^[\x00-\x7FÀ-ɏ·.\-' ]+$/.test(name), name);
  else ok('zh: ACG card shows its Chinese name', !!entry && name.includes(entry.name), `${name} / ${entry?.name}`);
  const stats = await p.evaluate(() => window.HB.stats());
  ok(`${lang}: ACG card counts as a card, not a meme`, stats.cards === keys.length && stats.meme === 0, JSON.stringify(stats));
  await boot();
  const after = await p.evaluate(() => window.HB.getSave().keys);
  ok(`${lang}: ACG card persists after reload`, keys.every(k => after.includes(k)));
  await ctx.close();
}
ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
