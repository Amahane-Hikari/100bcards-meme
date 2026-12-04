// Export a genuine backup, inject malicious pack keys, re-import: must be rejected without executing anything.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
const [base, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'msedge' });
const ctx = await b.newContext({ acceptDownloads: true });
await ctx.addInitScript(() => localStorage.setItem('archive-lang', 'zh'));
const p = await ctx.newPage();
await p.goto(base); await p.waitForFunction(() => !!window.HB); await p.waitForTimeout(1200);
for (let i = 0; i < 3; i++) { const c = p.locator('#authorNoteClose'); if (await c.isVisible().catch(() => false)) await c.click(); await p.waitForTimeout(150); }
await p.locator('#aboutButton').click(); await p.waitForTimeout(300);
await p.locator('#hb-backup').click(); await p.waitForTimeout(300);
const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('#dialog button', { hasText: '下载备份' }).click()]);
const real = path.join(out, 'real.json'); await dl.saveAs(real);
const data = JSON.parse(fs.readFileSync(real, 'utf8'));
const saveObj = typeof data.save === 'string' ? JSON.parse(data.save) : data.save;
const evilKey = 'base:1:<img src=x onerror=window.__pwned=1>';
const inject = s => { s.packs = { ...(s.packs || {}), [evilKey]: 3 }; s.currentPack = evilKey; return s; };
if (typeof data.save === 'string') data.save = JSON.stringify(inject(saveObj)); else inject(data.save);
const evil = path.join(out, 'evil.json'); fs.writeFileSync(evil, JSON.stringify(data));
console.log('backup top-level keys', Object.keys(data).join(','));
await p.setInputFiles('#hb-backup-file', evil); await p.waitForTimeout(1000);
const msg = await p.evaluate(() => document.querySelector('#dialog [data-hb-status]')?.textContent || document.querySelector('#dialog')?.innerText.slice(-80));
const btns = await p.evaluate(() => [...document.querySelectorAll('#dialog button')].map(x => x.textContent.trim()));
console.log('after select:', msg, '| buttons:', btns.join(' / '));
const confirm = p.locator('#dialog button', { hasText: /确认|恢复/ });
if (await confirm.count()) { await confirm.first().click(); await p.waitForTimeout(2500); }
await p.waitForFunction(() => !!window.HB).catch(() => {});
const packs = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('human-archive-pixel-2') || '{}').packs || {}));
const pwned = await p.evaluate(() => !!window.__pwned);
console.log(JSON.stringify({ packs, pwned }));
await b.close();
process.exit(!pwned && !packs.includes(evilKey) ? 0 : 1);
