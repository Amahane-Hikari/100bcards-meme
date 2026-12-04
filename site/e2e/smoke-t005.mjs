// Coordinator-side e2e for round-3 fixes: custom-card self-heal after a rollback, workshop draft survives a
// stale reload, and cloud restore pauses background uploads. Needs tools/dev-server.mjs running.
// Usage: node site/e2e/smoke-t005.mjs <baseUrl> <outDir> <oldBuildHtml>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [base = 'http://127.0.0.1:3917/', out = 'shots-t005', oldHtml] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge' });
const results = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };
const errors = [];
const watch = p => { p.on('pageerror', e => errors.push(String(e))); return p; };
const closeNotes = async p => { for (let i = 0; i < 3; i++) { const c = p.locator('#authorNoteClose'); if (await c.isVisible().catch(() => false)) await c.click(); await p.waitForTimeout(150); } };
const boot = async (p, url = base) => { await p.goto(url); await p.waitForFunction(() => !!window.HB, null, { timeout: 30000 }); await p.waitForTimeout(1200); await closeNotes(p); };
const save = p => p.evaluate(() => JSON.parse(localStorage.getItem('human-archive-pixel-2') || '{}'));
const openPack = async p => { await p.locator('#pouch').click({ force: true }); await p.waitForTimeout(3500); };
const newContext = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true, serviceWorkers: 'block' });
  await ctx.addInitScript(() => { if (!localStorage.getItem('archive-lang')) localStorage.setItem('archive-lang', 'zh'); });
  return ctx;
};
async function openWorkshop(p) {
  if (await p.locator('#resultBack').isVisible().catch(() => false)) await p.locator('#resultBack').click();
  if (!(await p.locator('#binderView').isVisible().catch(() => false))) await p.locator('#binderButton').click();
  await p.waitForTimeout(500);
  await p.locator('#hb-workshop').click();
  await p.waitForSelector('#hb-editor');
}

// ---- 0. R and SR pity survive a reload with different values
{
  const ctx = await newContext();
  const p = watch(await ctx.newPage()); await boot(p);
  await openPack(p); await boot(p);
  await p.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('human-archive-pixel-2'));
    s.pity = { off: true, boost: 0 }; s.pitySR = { off: false, boost: 0.14 };
    localStorage.setItem('human-archive-pixel-2', JSON.stringify(s));
  });
  await boot(p);
  const mem = await p.evaluate(() => { const s = window.HB.getSave(); return { pity: s.pity, pitySR: s.pitySR }; });
  await p.evaluate(() => window.HB.storeSave());
  const disk = await save(p);
  ok('R/SR pity loaded separately', mem.pity.off === true && mem.pitySR.off === false && mem.pitySR.boost === 0.14, JSON.stringify(mem));
  ok('R/SR pity written back unchanged', disk.pity?.off === true && disk.pitySR?.off === false && disk.pitySR?.boost === 0.14, JSON.stringify({ pity: disk.pity, pitySR: disk.pitySR }));
  await ctx.close();
}

// ---- 1. custom card survives a rollback to the live (old) build
{
  const ctx = await newContext();
  if (oldHtml) await ctx.route('**/old.html', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fs.readFileSync(oldHtml) }));
  const p = watch(await ctx.newPage());
  await boot(p);
  await openPack(p);
  await boot(p);
  await openWorkshop(p);
  await p.fill('#hb-editor [name=name]', '回退测试员');
  await p.fill('#hb-editor [name=role]', '测试');
  await p.locator('[data-hb-action="save-show"]').click();
  await p.waitForTimeout(2500);
  const customKey = await p.evaluate(() => { const c = window.HB.custom.list()[0]; return c ? `${c.id}:${c.age}` : null; });
  await p.locator('#favoriteButton').click().catch(() => {});
  await p.waitForTimeout(800);
  const before = await save(p);
  ok('custom card owned and favourited before rollback', before.keys?.includes(customKey) && before.favorites?.includes(customKey), `${customKey} fav=${before.favorites?.includes(customKey)}`);
  if (oldHtml) {
    await p.goto(new URL('old.html', base).href); await p.waitForTimeout(2500); await closeNotes(p);
    await openPack(p);
    const old = await save(p);
    ok('old build stripped the custom card (precondition)', !old.keys.includes(customKey), `${old.keys.length} keys`);
    await boot(p);
    await p.waitForTimeout(800);
    const healed = await save(p);
    const mem = await p.evaluate(() => window.HB.getSave());
    ok('custom card restored after upgrading again', mem.keys.includes(customKey) && healed.keys.includes(customKey));
    ok('favourite restored after upgrading again', mem.favorites.includes(customKey) && healed.favorites.includes(customKey));
    ok('cards from the old build kept', old.keys.every(k => healed.keys.includes(k)), `${old.keys.length} → ${healed.keys.length}`);
    await p.screenshot({ path: path.join(out, '01-healed.png') });
  }
  await ctx.close();
}

// ---- 2. workshop draft survives a stale reload caused by another tab
{
  const ctx = await newContext();
  const A = watch(await ctx.newPage()); await boot(A);
  await openPack(A); await boot(A); // a first card makes the dock and binder available
  const B = watch(await ctx.newPage()); await boot(B);
  await B.bringToFront();
  await openWorkshop(B);
  await B.fill('#hb-editor [name=name]', '草稿未保存');
  await B.fill('#hb-editor [name=attr0]', '123');
  await B.waitForTimeout(1500);
  await A.bringToFront();
  await openPack(A);
  await B.bringToFront();
  await B.waitForTimeout(1500);
  const staleShown = await B.locator('#hb-archive-stale').isVisible().catch(() => false);
  ok('stale prompt shown in workshop tab', staleShown);
  await B.screenshot({ path: path.join(out, '02-stale.png') });
  const refused = await B.evaluate(() => window.HB.storeSave());
  ok('stale tab still refuses to write', refused === false);
  if (staleShown) await B.locator('#hb-stale-reload').click();
  await B.waitForFunction(() => !!window.HB, null, { timeout: 30000 });
  await B.waitForTimeout(2500);
  const editorBack = await B.locator('#hb-editor').isVisible().catch(() => false);
  const fields = editorBack ? await B.evaluate(() => ({ name: document.querySelector('#hb-editor [name=name]')?.value, a0: document.querySelector('#hb-editor [name=attr0]')?.value })) : null;
  await B.screenshot({ path: path.join(out, '03-draft-restored.png') });
  ok('draft restored after reload', editorBack && fields?.name === '草稿未保存' && fields?.a0 === '123', JSON.stringify(fields));
  const keysA = (await save(A)).keys;
  if (editorBack) {
    await B.locator('[data-hb-action="save-show"]').click();
    await B.waitForTimeout(2500);
    const s = await save(B);
    ok('saving the restored draft keeps the other tab\'s cards', keysA.every(k => s.keys.includes(k)) && s.keys.length === keysA.length + 1, `${keysA.length} → ${s.keys.length}`);
    await B.reload(); await B.waitForFunction(() => !!window.HB); await B.waitForTimeout(2000);
    ok('draft cleared after saving', !(await B.locator('#hb-editor').isVisible().catch(() => false)));
  }
  await ctx.close();
}

// ---- 3. cloud restore preview pauses background uploads
{
  const ctx = await newContext();
  const p = watch(await ctx.newPage()); await boot(p);
  await openPack(p); await boot(p);
  const user = 'r3玩家' + Date.now().toString(36).slice(-4), pass = 'r3-pass-' + Date.now().toString(36);
  await p.locator('#hb-account').click();
  await p.locator('[data-cloud="register"]').click();
  await p.fill('#dialog [name=username]', user);
  await p.fill('#dialog [name=password]', pass);
  await p.locator('#dialog form button[type=submit]').click();
  await p.waitForTimeout(3000);
  const token = await p.evaluate(() => localStorage.getItem('100b-auth-v1'));
  const cloudNow = () => p.evaluate(async t => (await fetch('/api/sync', { headers: { Authorization: 'Bearer ' + t } })).json(), token);
  const c1 = await cloudNow();
  const keys1 = (c1.data?.save?.keys || []).slice().sort();
  ok('registered and uploaded', !!token && keys1.length > 0, `rev ${c1.rev}`);
  await p.evaluate(() => window.HB.closeDialog());
  await openPack(p); // local change; debounce timer starts
  await p.evaluate(() => document.querySelector('#hb-account').click());
  await p.waitForTimeout(500);
  await p.locator('[data-cloud="restore"]').click();
  await p.waitForTimeout(1500);
  ok('restore preview open', await p.locator('[data-cloud="use-cloud"]').isVisible().catch(() => false));
  await p.screenshot({ path: path.join(out, '04-restore-preview.png') });
  await p.waitForTimeout(20000); // past the 15 s debounce
  const c2 = await cloudNow();
  ok('no background upload while preview is open', c2.rev === c1.rev, `rev ${c1.rev} → ${c2.rev}`);
  const dl = p.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await p.locator('[data-cloud="use-cloud"]').click();
  await dl;
  await p.waitForTimeout(4000);
  await p.waitForFunction(() => !!window.HB, null, { timeout: 30000 });
  await p.waitForTimeout(18000);
  const local = (await p.evaluate(() => window.HB.getSave().keys)).slice().sort();
  const c3 = await cloudNow();
  ok('local cards equal the chosen cloud save after reload', JSON.stringify(local) === JSON.stringify(keys1), `${local.length} vs ${keys1.length}`);
  // Whole-save comparison. The shelf (slot/offers/claimed) may restock on startup, so only its tracked fields count.
  const norm = s => {
    const sorted = (_k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v;
    const { market, ...rest } = s;
    return JSON.stringify({ ...rest, keys: [...rest.keys].sort(), market: market && { goldClaimLevel: market.goldClaimLevel ?? 0, baseAt: market.baseAt ?? 0 } }, sorted);
  };
  const localFull = await save(p);
  const a = norm(localFull), b = norm(c1.data.save);
  let at = 0; while (at < a.length && a[at] === b[at]) at++;
  ok('whole local save equals the chosen cloud save', a === b, a === b ? '' : `differs near: ${a.slice(Math.max(0, at - 40), at + 60)} | ${b.slice(Math.max(0, at - 40), at + 60)}`);
  ok('cloud kept the chosen save', JSON.stringify((c3.data?.save?.keys || []).slice().sort()) === JSON.stringify(keys1), `rev ${c3.rev}`);
  await ctx.close();
}

ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
