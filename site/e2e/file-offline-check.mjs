// file:// single-file build: no account UI, no network requests, no service worker.
import { chromium } from 'playwright-core';
const url = process.argv[2];
const b = await chromium.launch({ channel: 'msedge' });
const p = await (await b.newContext()).newPage();
const net = [];
p.on('request', r => { if (!r.url().startsWith('file:') && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) net.push(r.url()); });
await p.goto(url); await p.waitForFunction(() => !!window.HB); await p.waitForTimeout(3000);
const r = await p.evaluate(async () => ({ account: !!document.querySelector('#hb-account'), sw: !!(await navigator.serviceWorker?.getRegistration?.().catch(() => null)) }));
console.log(JSON.stringify({ ...r, network: net }));
await b.close();
process.exit(!r.account && !r.sw && net.length === 0 ? 0 : 1);
