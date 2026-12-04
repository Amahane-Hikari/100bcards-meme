#!/usr/bin/env node
/**
 * Zero-dependency validation suite for 100bcards-meme (Meme + ACG editions).
 * Verifies:
 *   1. Offline hygiene & JS syntax in 100bcards.html and 礼物码生成器.html
 *   2. Dataset integrity for data/memes.json (50) and data/acg.json (60): IDs, HTTPS, wishes, talents, EN i18n
 *   3. Runtime engine checks in isolated VM:
 *      - All 110 custom cards (50 meme + 60 ACG) boot cleanly with valid occupations, tiers, fame ranks, wishes & pixel props
 *      - ACG characters are isolated from real-world HISTORICAL_TIERS and non-curated country/era packs
 *      - drawFiltered() on PACK_KINDS.meme & PACK_KINDS.acg never stalls or falls back to ordinary cards
 *      - claimGoldPack() grants every skipped level sequentially and supports 3-way mode switch (gold / meme / acg)
 *      - All 50 codes in 梗人物礼物码.txt and all 60 codes in 二次元礼物码.txt round-trip through giftSeal.decode()
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const memes = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'memes.json'), 'utf8'));
const acg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'acg.json'), 'utf8'));
const html = fs.readFileSync(path.join(ROOT, '100bcards.html'), 'utf8');
const genHtml = fs.readFileSync(path.join(ROOT, '礼物码生成器.html'), 'utf8');
const memeCodesTxt = fs.readFileSync(path.join(ROOT, '梗人物礼物码.txt'), 'utf8');
const acgCodesTxt = fs.readFileSync(path.join(ROOT, '二次元礼物码.txt'), 'utf8');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

console.log('Running 100bcards-meme validation suite...');

check('No third-party analytics/trackers in 100bcards.html', () => {
  assert.equal(/googletagmanager|cloudflareinsights|google-analytics/i.test(html), false);
  assert.equal(/\bfetch\s*\(|XMLHttpRequest|new\s+WebSocket/i.test(html), false);
});

const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, 'Expected inline <script> in 100bcards.html');
const gameScript = scriptMatch[1];

const genScriptMatch = genHtml.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(genScriptMatch, 'Expected inline <script> in 礼物码生成器.html');
const genScript = genScriptMatch[1];

check('Valid JavaScript syntax in 100bcards.html and 礼物码生成器.html', () => {
  new vm.Script(gameScript, { filename: '100bcards.html' });
  new vm.Script(genScript, { filename: '礼物码生成器.html' });
});

check(`${memes.length + acg.length} unique custom cards (${memes.length} meme + ${acg.length} ACG across 4 categories) with HTTPS URLs & EN translations`, () => {
  assert.ok(memes.length >= 50);
  assert.ok(acg.length >= 100);
  const ids = new Set();
  const rawIds = new Set();
  const qids = new Set();
  const acgCats = new Set();

  for (const c of [...memes, ...acg]) {
    assert.ok(!ids.has(c.id), `Duplicate id ${c.id}`);
    assert.ok(!rawIds.has(c.rawId), `Duplicate rawId ${c.rawId}`);
    assert.ok(!qids.has(c.qid), `Duplicate qid ${c.qid}`);
    ids.add(c.id);
    rawIds.add(c.rawId);
    qids.add(c.qid);
    assert.ok(c.source.startsWith('https://'), `Non-HTTPS URL for ${c.name}: ${c.source}`);
    assert.ok(c.enTitle && !/[\u4e00-\u9fa5]/.test(c.enTitle), `Invalid enTitle for ${c.name}`);
    assert.ok(c.enBasis && !/[\u4e00-\u9fa5]/.test(c.enBasis), `Invalid enBasis for ${c.name}`);
    assert.equal(c.wishes.length, 3, `Expected 3 age-staged wishes for ${c.name}`);
    assert.equal(c.wishes[0][0], 72, `First wish should start at 72m for ${c.name}`);
    assert.ok(c.wishes[1][0] > c.wishes[0][0] && c.wishes[2][0] > c.wishes[1][0], `Wish ages not increasing for ${c.name}`);
    if (c.category) {
      acgCats.add(c.category);
      assert.ok(c.work && c.place && c.enPlace, `Missing ACG metadata for ${c.name}`);
    }
  }
  assert.deepEqual([...acgCats].sort(), ['Galgame', '二游', '动漫', '小说']);
});

function createSandbox() {
  const storage = new Map();
  const makeEl = (tag = 'div', id = '') => {
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      dataset: {},
      style: { setProperty() {}, removeProperty() {} },
      classList: {
        add: (...cs) => cs.forEach(c => classes.add(c)),
        remove: (...cs) => cs.forEach(c => classes.delete(c)),
        toggle: (c, force) => {
          const on = force === undefined ? !classes.has(c) : !!force;
          if (on) classes.add(c); else classes.delete(c);
          return on;
        },
        contains: c => classes.has(c),
      },
      children: [],
      childNodes: [],
      attributes: [],
      textContent: '',
      innerHTML: '',
      value: '',
      disabled: false,
      hidden: false,
      width: 200,
      height: 200,
      appendChild(c) { this.children.push(c); return c; },
      removeChild(c) { return c; },
      after() {},
      before() {},
      remove() {},
      insertAdjacentElement(_, x) { return x; },
      insertAdjacentHTML() {},
      replaceChildren() {},
      scrollIntoView() {},
      setAttribute(k, v) { this[k] = v; },
      getAttribute(k) { return this[k] ?? null; },
      removeAttribute(k) { delete this[k]; },
      addEventListener() {},
      removeEventListener() {},
      focus() {},
      blur() {},
      click() {},
      scrollTo() {},
      closest() { return el; },
      querySelector() { return makeEl(); },
      querySelectorAll() { return []; },
      getBoundingClientRect() { return { x: 0, y: 0, width: 100, height: 100, top: 0, left: 0, right: 100, bottom: 100 }; },
      getContext() {
        return new Proxy({}, {
          get: (_, prop) => {
            if (prop === 'measureText') return () => ({ width: 10 });
            if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (prop === 'getImageData') return () => ({ data: new Uint8ClampedArray(16), width: 2, height: 2 });
            if (prop === 'createImageData') return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
            return () => {};
          },
          set: () => true,
        });
      },
      toBlob(cb) { cb?.(null); },
      toDataURL() { return 'data:image/png;base64,'; },
      firstElementChild: { textContent: '' },
      lastChild: { nodeValue: '' },
    };
    return el;
  };

  const els = new Map();
  const byId = id => {
    if (!els.has(id)) els.set(id, makeEl('div', id));
    return els.get(id);
  };
  const body = makeEl('body');
  const document = {
    documentElement: Object.assign(makeEl('html'), { clientWidth: 1280, clientHeight: 800 }),
    head: makeEl('head'),
    body,
    title: '',
    hidden: false,
    fonts: { load: () => Promise.resolve([]), ready: Promise.resolve(), addEventListener() {} },
    getElementById: byId,
    createElement: tag => makeEl(tag),
    createElementNS: (_, tag) => makeEl(tag),
    createDocumentFragment: () => makeEl('fragment'),
    createRange: () => ({ selectNodeContents() {}, getBoundingClientRect: () => ({ width: 100, height: 20 }) }),
    createTreeWalker: () => ({ currentNode: null, nextNode: () => null }),
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    execCommand: () => true,
  };

  const ctx = {
    console,
    Math,
    Date,
    BigInt,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    RegExp,
    JSON,
    Promise,
    Error,
    Uint8ClampedArray,
    Uint32Array,
    Float32Array,
    Int32Array,
    URLSearchParams,
    Event,
    document,
    location: { search: '', href: 'http://localhost/100bcards.html', origin: 'http://localhost' },
    navigator: { languages: ['zh-CN'], language: 'zh-CN', clipboard: { writeText: async () => {} } },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 800,
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ fontSize: '24px', getPropertyValue: () => '' }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    AudioContext: undefined,
    webkitAudioContext: undefined,
    Image: class {},
    OffscreenCanvas: undefined,
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
  };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;

  const exportTail = `\n;globalThis.__TEST__={
    HISTORICAL_ROWS,HISTORICAL_TIERS,HISTORICAL_OCCUPATION_NAMES,HISTORICAL_OCCUPATIONS,HISTORICAL_PROFILES,
    MEME_IDS,ACG_IDS,CUSTOM_IDS,CUSTOM_FAME,CUSTOM_SCORE,PACK_KINDS,PACK_ART,NATION_ICONS,I18N,LANGS,ABILITIES,PRESENT_MONTH,
    historicalFame,customTierOf,identityOf,snapshot,famousWish,pxFigure,filterAccepts,
    drawFiltered,personKey,giftSeal,save,marketState,goldNeed,goldTaken,claimGoldPack,
    getMarketFree:()=>MARKET_FREE,setMarketFree
  };`;
  const instrumented = gameScript.replace(/\}\)\(\);\s*$/, `${exportTail}\n})();`);
  assert.notEqual(instrumented, gameScript, 'Expected IIFE ending in gameScript');
  vm.createContext(ctx);
  vm.runInContext(instrumented, ctx, { filename: '100bcards.html' });
  return ctx.__TEST__;
}

const T = createSandbox();

check(`Runtime engine boots cleanly with ${1982 + memes.length + acg.length} rows (${memes.length} meme + ${acg.length} ACG) and custom ACG pack art`, () => {
  assert.equal(T.HISTORICAL_ROWS.length, 1982 + memes.length + acg.length);
  assert.equal(T.MEME_IDS.size, memes.length);
  assert.equal(T.ACG_IDS.size, acg.length);
  assert.equal(T.CUSTOM_IDS.size, memes.length + acg.length);
  assert.ok(T.PACK_KINDS.meme && T.PACK_KINDS.acg);
  assert.ok(T.PACK_ART.acg && typeof T.NATION_ICONS.acg === 'function');
  assert.equal(JSON.stringify(T.LANGS), JSON.stringify([['en', 'English'], ['zh', '简体中文']]));
});

check(`All ${memes.length} meme + ${acg.length} ACG cards have valid occupations, abilities, tiers, fame ranks, ages, wishes & EN i18n`, () => {
  const abilityNames = new Set(T.ABILITIES.map(a => a.name));
  const singerNames = new Set(['蔡徐坤', '庞麦郎', '大衣哥', '周杰伦', '陈一发儿', '面筋哥', '大张伟', '张学友', '小木曾雪菜']);
  const olderLiving = new Set(['马保国', '成龙', '潘长江', '张学友']);

  for (const c of [...memes, ...acg]) {
    const id = c.id;
    const occ = T.HISTORICAL_OCCUPATIONS.get(id);
    assert.ok(T.HISTORICAL_OCCUPATION_NAMES.includes(occ), `Invalid occupation for ${c.name}: ${occ}`);
    assert.notEqual(occ, 'POLITICAL SCIENTIST', `${c.name} should not be POLITICAL SCIENTIST`);
    if (singerNames.has(c.name)) assert.equal(occ, 'SINGER', `${c.name} should be SINGER, got ${occ}`);
    if (c.name === '手工耿') assert.equal(occ, 'INVENTOR');

    assert.equal(T.historicalFame.get(id), c.fameRank, `Fame rank mismatch for ${c.name}`);

    for (const [tName] of c.talents) {
      assert.ok(abilityNames.has(tName), `Unknown ability ${tName} on ${c.name}`);
    }

    const identity = T.identityOf(id);
    assert.ok(identity.maxAge <= 2047, `${c.name} maxAge (${identity.maxAge}) overflows 11-bit giftSeal age!`);
    if (olderLiving.has(c.name)) {
      assert.ok(identity.maxAge > 59 * 12, `${c.name} maxAge (${identity.maxAge}) is still capped at 59y!`);
    }

    for (const [wAge] of c.wishes) {
      assert.ok(wAge <= identity.maxAge, `${c.name} wish age ${wAge} exceeds maxAge ${identity.maxAge}`);
    }
    const childWish = T.famousWish(identity, 72, identity.birth + 6);
    assert.equal(childWish.text, c.wishes[0][1], `${c.name} age-6 wish mismatch`);
    const adultWish = T.famousWish(identity, c.wishes[1][0], identity.birth + Math.floor(c.wishes[1][0] / 12));
    assert.equal(adultWish.text, c.wishes[1][1], `${c.name} stage-2 wish mismatch`);

    const expectedTier = T.customTierOf(id);
    for (const testAge of [0, 72, Math.min(240, identity.maxAge), identity.maxAge]) {
      const p = T.snapshot(identity, testAge);
      assert.equal(p.tier, expectedTier, `${c.name} tier mismatch at age ${testAge}`);
      if (testAge >= 240) {
        const fig = T.pxFigure(p);
        if (singerNames.has(c.name)) assert.equal(fig.item, 'note', `${c.name} should hold note, got ${fig.item}`);
        if (c.name === '手工耿') assert.equal(fig.item, 'slate', `手工耿 should hold slate, got ${fig.item}`);
      }
    }

    assert.ok(T.I18N.en.words[c.title], `Missing EN title for ${c.title}`);
    assert.ok(T.I18N.en.words[c.basis], `Missing EN basis for ${c.name}`);
    if (c.place) assert.ok(T.I18N.en.words[c.place], `Missing EN place for ${c.place}`);
  }
});

check('ACG characters are isolated from real-world HISTORICAL_TIERS and non-curated packs', () => {
  for (const tierList of T.HISTORICAL_TIERS) {
    for (const [, entry] of tierList) {
      assert.equal(T.ACG_IDS.has(entry.identity.id), false, `ACG character leaked into HISTORICAL_TIERS: ${entry.identity.name}`);
    }
  }
  const sampleAcg = T.identityOf(acg[0].id);
  assert.equal(T.filterAccepts(T.PACK_KINDS.modern.filter, sampleAcg), false);
  assert.equal(T.filterAccepts(T.PACK_KINDS.cn.filter, sampleAcg), false);
  assert.equal(T.filterAccepts(T.PACK_KINDS.jp.filter, sampleAcg), false);
  assert.equal(T.filterAccepts(T.PACK_KINDS.acg.filter, sampleAcg), true);
  assert.equal(T.filterAccepts(T.PACK_KINDS.meme.filter, sampleAcg), false);
});

check('drawFiltered() on PACK_KINDS.meme and PACK_KINDS.acg never stalls or drops non-curated cards', () => {
  const origKeys = T.save.keys.slice();
  for (const [kind, list, idSet, label] of [
    [T.PACK_KINDS.meme, memes, T.MEME_IDS, 'meme'],
    [T.PACK_KINDS.acg, acg, T.ACG_IDS, 'acg'],
  ]) {
    const urList = list.filter(x => x.score >= 161);
    for (const x of urList) {
      const id = T.identityOf(x.id);
      for (let age = 0; age <= id.maxAge; age++) T.save.keys.push(`${x.id}:${age}`);
    }
    const t0 = Date.now();
    for (let i = 0; i < 200; i++) {
      const weights = i % 2 === 0 ? [0, 0, 0, 0, 1] : kind.weights;
      const card = T.drawFiltered(kind, weights, 10, false);
      assert.ok(idSet.has(card.id), `Non-${label} card returned from ${label} pack: ${card.name} (${card.id})`);
    }
    const elapsed = Date.now() - t0;
    T.save.keys.length = 0;
    T.save.keys.push(...origKeys);
    assert.ok(elapsed < 1000, `drawFiltered(${label}) took too long: ${elapsed}ms`);
  }
});

check('claimGoldPack() grants skipped levels sequentially across 3-way switch (gold / meme / acg)', () => {
  const m = T.marketState();
  m.goldClaimLevel = 1;
  T.save.level.lv = 4;

  const dummyBtn = {
    disabled: false,
    closest: () => ({
      classList: { add() {}, remove() {}, toggle() {} },
      querySelector: () => ({ getBoundingClientRect: () => ({ x: 0, y: 0, width: 60, height: 60 }) }),
    }),
  };

  T.setMarketFree('acg:1');
  assert.equal(T.getMarketFree(), 'acg:1');
  const beforeAcg = T.save.packs['acg:1'] ?? 0;
  T.claimGoldPack(dummyBtn, m);
  assert.equal(m.goldClaimLevel, 2);
  assert.equal(T.save.packs['acg:1'], beforeAcg + 1);

  T.setMarketFree('meme:1');
  const beforeMeme = T.save.packs['meme:1'] ?? 0;
  T.claimGoldPack(dummyBtn, m);
  assert.equal(m.goldClaimLevel, 3);
  assert.equal(T.save.packs['meme:1'], beforeMeme + 1);

  T.setMarketFree('goldFamous:1');
  const beforeGold = T.save.packs['goldFamous:1'] ?? 0;
  T.claimGoldPack(dummyBtn, m);
  assert.equal(m.goldClaimLevel, 4);
  assert.equal(T.save.packs['goldFamous:1'], beforeGold + 1);
  assert.equal(T.goldTaken(m), true);
});

check(`All ${memes.length} meme gift codes and all ${acg.length} ACG gift codes round-trip cleanly`, () => {
  for (const [txt, expectedCount, idSet, label] of [
    [memeCodesTxt, memes.length, T.MEME_IDS, '梗人物礼物码.txt'],
    [acgCodesTxt, acg.length, T.ACG_IDS, '二次元礼物码.txt'],
  ]) {
    const codeLines = txt.split(/\r?\n/).filter(l => /[2-9A-HJ-NP-Z]{5}(?:-[2-9A-HJ-NP-Z]{5}){4}/.test(l));
    assert.equal(codeLines.length, expectedCount, `Expected ${expectedCount} codes in ${label}, got ${codeLines.length}`);
    const seen = new Set();
    for (const line of codeLines) {
      const code = line.match(/[2-9A-HJ-NP-Z]{5}(?:-[2-9A-HJ-NP-Z]{5}){4}/)[0];
      const decoded = T.giftSeal.decode(code);
      assert.ok(decoded, `Failed to decode ${code} in ${label}`);
      assert.ok(idSet.has(decoded.id), `ID ${decoded.id} not in expected set for ${label}`);
      const identity = T.identityOf(decoded.id);
      assert.ok(decoded.age >= 0 && decoded.age <= identity.maxAge, `Age ${decoded.age} out of range for ${identity.name}`);
      seen.add(decoded.id);
    }
    assert.equal(seen.size, expectedCount, `Expected ${expectedCount} unique IDs in ${label}`);
  }
});

check('礼物码生成器.html supports category tabs, active highlight, and uncapped ages', () => {
  assert.ok(genHtml.includes('data-tab="acg"'));
  assert.ok(genHtml.includes('data-tab="meme"'));
  assert.ok(genHtml.includes("el.classList.add('on')"));
  assert.ok(genHtml.includes('PRESENT_MONTH'));
});

console.log(`\nAll ${passed} checks passed!`);
