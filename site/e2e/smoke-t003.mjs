// Coordinator-side e2e for t003: language switching after locale stripping, PWA install/offline.
// Usage: node site/e2e/smoke-t003.mjs <baseUrl> <outDir>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [base = 'http://127.0.0.1:3917/', out = 'shots-t003'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge' });
const results = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };

async function page(lang, locale) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  if (lang !== null) await p.addInitScript(l => localStorage.setItem('archive-lang', l), lang);
  await p.goto(base, { waitUntil: 'load' });
  await p.waitForFunction(() => !!window.HB);
  await p.waitForTimeout(1500);
  return { ctx, p, errors };
}

for (const [lang, locale, expectTitle] of [['zh', 'zh-CN', /1000亿/], ['en', 'en-US', /100 Billion/], ['ja', 'ja-JP', /100 Billion/], [null, 'zh-TW', /1000亿/], [null, 'fr-FR', /100 Billion/]]) {
  const { ctx, p, errors } = await page(lang, locale);
  const title = await p.evaluate(() => document.querySelector('#gameTitle')?.textContent || '');
  ok(`lang ${lang ?? 'auto'}/${locale} boots`, expectTitle.test(title) && errors.length === 0, `${title} ${errors.slice(0, 2).join(' | ')}`);
  if (lang === 'en') {
    await p.locator('#pouch').click({ force: true });
    await p.waitForTimeout(3500);
    await p.screenshot({ path: path.join(out, 'en-card.png') });
    const name = await p.evaluate(() => document.querySelector('#personName')?.textContent || '');
    ok('en card renders latin name', /^[\x00-\x7FÀ-ɏ·.\- ']+$/.test(name), name);
  }
  await ctx.close();
}

// PWA
{
  const { ctx, p, errors } = await page('zh', 'zh-CN');
  const manifest = await p.evaluate(async () => { const l = document.querySelector('link[rel="manifest"]'); if (!l) return null; const r = await fetch(l.href); return r.ok ? r.json() : null; });
  ok('manifest linked and valid', manifest && manifest.name && manifest.icons?.length, JSON.stringify(manifest?.icons?.map(i => i.sizes)));
  const sw = await p.evaluate(async () => { const r = await navigator.serviceWorker?.ready; return !!r?.active; });
  ok('service worker active', sw);
  await p.reload(); await p.waitForFunction(() => !!window.HB); await p.waitForTimeout(800);
  await ctx.setOffline(true);
  await p.reload().catch(() => {});
  const offlineOk = await p.waitForFunction(() => !!window.HB, null, { timeout: 15000 }).then(() => true).catch(() => false);
  ok('reload works offline (network-first fallback)', offlineOk);
  const api = await p.evaluate(async () => { try { const r = await fetch('/api/leaderboard?board=score'); return 'status ' + r.status; } catch (e) { return 'network error'; } });
  ok('api not served from cache while offline', api === 'network error', api);
  ok('no page errors (pwa)', errors.filter(e => !/net::ERR_INTERNET_DISCONNECTED|Failed to fetch|Failed to load resource/.test(e)).length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}
await browser.close();
const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
