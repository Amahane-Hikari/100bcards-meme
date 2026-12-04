// Coordinator-side browser acceptance for t001 (custom card workshop). Not part of node --test.
// Usage: node site/e2e/smoke-t001.mjs <baseUrl> <outDir> <imagePath>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [base = 'http://127.0.0.1:8787/', out = 'shots', image] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge' });
const results = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };

async function closeNotes(page) {
  for (let i = 0; i < 3; i++) {
    const close = page.locator('#authorNoteClose');
    if (await close.isVisible().catch(() => false)) await close.click();
    await page.waitForTimeout(200);
  }
}

async function run(viewport, tag) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: tag === 'mobile' ? 2 : 1, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => { localStorage.setItem('archive-lang', 'zh'); });
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.HB, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await closeNotes(page);

  // open a basic pack first so the binder has a native card too
  await page.locator('#pouch').click({ force: true });
  await page.waitForTimeout(3500);
  await page.screenshot({ path: path.join(out, `${tag}-01-native-card.png`) });
  await page.reload();
  await page.waitForFunction(() => !!window.HB);
  await page.waitForTimeout(1500);
  await closeNotes(page);
  if (await page.locator('#resultBack').isVisible().catch(() => false)) await page.locator('#resultBack').click();
  await page.waitForTimeout(500);

  await page.locator('#binderButton').click();
  await page.waitForTimeout(600);
  ok(`${tag}: workshop entry visible`, await page.locator('#hb-workshop').isVisible());
  await page.locator('#hb-workshop').click();
  await page.waitForSelector('#hb-editor');
  await page.fill('#hb-editor [name=name]', '测试旅行者');
  await page.fill('#hb-editor [name=latin]', 'Test Traveler');
  await page.fill('#hb-editor [name=role]', '冒险家');
  await page.fill('#hb-editor [name=region]', '提瓦特');
  await page.locator('#hb-editor .hb-tier').nth(3).click();
  await page.fill('#hb-editor [name=attr0]', '150');
  await page.fill('#hb-editor [name=wish]', '想把世界看个遍');
  await page.fill('#hb-talent-search', '记忆');
  await page.waitForTimeout(300);
  const choice = page.locator('#hb-talent-choices button').first();
  if (await choice.count()) await choice.click();
  if (image) await page.setInputFiles('#hb-image-file', image);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(out, `${tag}-02-editor.png`), fullPage: false });
  const editor = page.locator('#hb-editor');
  await editor.screenshot({ path: path.join(out, `${tag}-03-editor-full.png`) }).catch(() => {});
  const pixel = await page.locator('#hb-pixel-preview').count();
  ok(`${tag}: pixel preview present`, pixel > 0);
  await page.locator('[data-hb-action="save-show"]').click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(out, `${tag}-04-custom-card.png`) });
  const shown = await page.evaluate(() => document.querySelector('#personName')?.textContent);
  ok(`${tag}: custom card shown`, shown === '测试旅行者', shown);
  ok(`${tag}: custom badge`, await page.locator('.hb-custom-badge').count() > 0);
  const stats = await page.evaluate(() => window.HB.stats());
  ok(`${tag}: stats exclude custom`, stats.cards === 1, JSON.stringify(stats));
  const list = await page.evaluate(() => window.HB.custom.list().map(c => ({ id: c.id, mode: c.image?.mode, len: c.image?.data.length })));
  ok(`${tag}: custom stored with pixel image`, list.length === 1 && list[0].mode === 'pixel', JSON.stringify(list));

  await page.evaluate(() => window.HB.closeDialog?.());
  if (await page.locator('#resultBack').isVisible().catch(() => false)) await page.locator('#resultBack').click();
  await page.waitForTimeout(600);
  if (!(await page.locator('#binderView').isVisible())) await page.locator('#binderButton').click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(out, `${tag}-05-binder.png`) });
  if (await page.locator('#hb-custom-tab').count()) {
    await page.locator('#hb-custom-tab').click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(out, `${tag}-06-binder-custom.png`) });
  }
  // share code roundtrip
  const code = await page.evaluate(async id => await window.HB.custom.exportCode(id), list[0]?.id);
  ok(`${tag}: share code`, typeof code === 'string' && code.startsWith('100B-CARD1:'), String(code).slice(0, 40) + '… len ' + String(code).length);
  const imported = await page.evaluate(async code => { try { const r = await window.HB.custom.importCode(code); return r; } catch (e) { return 'ERR ' + e.message; } }, code);
  const nAfter = await page.evaluate(() => window.HB.custom.list().length);
  ok(`${tag}: duplicate import deduped`, nAfter === 1, JSON.stringify(imported).slice(0, 160));
  // reload persists
  await page.reload();
  await page.waitForFunction(() => !!window.HB);
  const after = await page.evaluate(() => ({ n: window.HB.custom.list().length, keys: window.HB.getSave().keys.length }));
  ok(`${tag}: persisted after reload`, after.n >= 1 && after.keys >= 2, JSON.stringify(after));
  ok(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

await run({ width: 1280, height: 860 }, 'desktop');
await run({ width: 375, height: 812 }, 'mobile');
await browser.close();
const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
