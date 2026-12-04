#!/usr/bin/env node
/**
 * Zero-dependency validation suite for 100bcards-meme (Meme + ACG editions).
 * Verifies:
 *   1. Offline hygiene & JS syntax in 100bcards.html and 礼物码生成器.html
 *   2. Dataset integrity for data/memes.json (50) and data/acg.json (108): IDs, HTTPS, wishes, talents, EN i18n
 *   3. Runtime engine checks in isolated VM:
 *      - Expansion cards render valid snapshots, occupations, tiers, fame ranks, ages, wishes and pixel props
 *      - ACG characters are isolated from real-world HISTORICAL_TIERS and non-curated country/era packs
 *      - drawFiltered() on PACK_KINDS.meme & PACK_KINDS.acg never stalls or falls back to ordinary cards
 *      - The market preserves 5-minute shelf slots and grants each unlocked 10-level milestone in the selected mode
 *      - Workshop cards persist without affecting ordinary draws, gifts or leaderboard stats
 *      - All 50 codes in 梗人物礼物码.txt and all 108 codes in 二次元礼物码.txt round-trip through giftSeal.decode()
 */

import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { REMOVED_LOCALES } from './patches/strip-locales.mjs';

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
});

// 2. Extract inline scripts and check JS syntax
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
assert.equal(scripts.length, 4, 'Expected registry core, game, workshop and sync scripts in order');
const [coreScript, gameScript, workshopScript, syncScript] = scripts;

check('Offline sync exits before touching the DOM or network, online transport stays under /api/', () => {
  const network = /\bfetch\s*\(|XMLHttpRequest|new\s+WebSocket/gi;
  assert.equal(scripts.slice(0, 3).concat(genHtml).join('\n').match(network), null);
  assert.deepEqual(syncScript.match(network), ['fetch(']);
  assert.match(syncScript, /fetch\('\/api\/' \+ path, \{[^}]*redirect: 'error'/);
  for (const protocol of ['file:', 'data:', 'ftp:']) {
    // An attempt to access any DOM, storage or network would fail in this context.
    vm.runInNewContext(syncScript, { location: { protocol } });
  }
});

const genScriptMatch = genHtml.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(genScriptMatch, 'Expected inline <script> in 礼物码生成器.html');
const genScript = genScriptMatch[1];

check('Valid JavaScript syntax in 100bcards.html and 礼物码生成器.html', () => {
  for (const script of scripts) new vm.Script(script, { filename: '100bcards.html' });
  new vm.Script(genScript, { filename: '礼物码生成器.html' });
});

check('No removed locale is directly referenced by the translation engine', () => {
  const codes = REMOVED_LOCALES.join('|');
  const access = `(?:\\?\\.)?\\s*\\[\\s*(['"])(?:${codes})\\1\\s*\\]|\\??\\.\\s*(?:${codes})\\b`;
  assert.doesNotMatch(gameScript, new RegExp(`\\bI18N\\s*(?:${access})`));
  assert.doesNotMatch(gameScript, /\b(?:i18nWishes|NL_LOCAL|NAME_LOCAL_CACHE)\b/);
});

// 3. Static dataset checks on data/memes.json and data/acg.json
check(`${memes.length + acg.length} unique custom cards (${memes.length} meme + ${acg.length} ACG across 4 categories) with HTTPS URLs & EN translations`, () => {
  assert.equal(memes.length, 50);
  assert.equal(acg.length, 108);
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

const sandboxTime = Date.UTC(2026, 11, 4, 12);
class SandboxDate extends Date {
  constructor(...args) { super(...(args.length ? args : [sandboxTime])); }
  static now() { return sandboxTime; }
}

function createSandbox(entries = []) {
  const storage = new Map(entries);
  const makeEl = (tag = 'div', id = '') => {
    const classes = new Set();
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id,
      dataset: {},
      style: { setProperty() {}, removeProperty() {}, getPropertyValue() { return ''; } },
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
      parentElement: { insertAdjacentHTML() {} },
      attributes: [],
      textContent: '',
      innerHTML: '',
      value: '',
      disabled: false,
      hidden: false,
      width: 200,
      height: 200,
      appendChild(c) { this.children.push(c); return c; },
      insertBefore(c, next) {
        const index = next ? this.children.indexOf(next) : this.children.length;
        this.children.splice(index, 0, c);
        return c;
      },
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
    Math: Object.create(Math),
    Date: SandboxDate,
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
    crypto: webcrypto,
    structuredClone,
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
    HISTORICAL_ROWS,HISTORICAL_TIERS,HISTORICAL_OCCUPATION_NAMES,HISTORICAL_OCCUPATIONS,
    detectLang,setLang,paintLangButton,tr,nameOf,storage:localStorage,document,navigator,
    MEME_IDS,ACG_IDS,CUSTOM_IDS,PACK_KINDS,PACK_ART,NATION_ICONS,I18N,LANGS,ABILITIES,
    historicalFame,customTierOf,identityOf,snapshot,famousWish,pxFigure,filterAccepts,
    drawFiltered,drawFromPack,personKey,giftSeal,save,load,storeSave,validPack,keyTier,isCustomKey,ownedHistoricalStages,
    marketState,rollShelf,SHELF_WEIGHTS,chestPack,CHEST_ODDS,goldNeed,goldTaken,claimGoldPack,SHELF_INTERVAL,BASE_CD,GOLD_CLAIM_INTERVAL,GIFT_DAILY_LIMIT,slotKey,
    currentSave:()=>save,HB:window.HB,FAMOUS_BY_NAME,idForTicket,TOTAL,HISTORICAL_BONUS,DRAW_WEIGHT,
    getMarketFree:()=>MARKET_FREE,setMarketFree,
    activePending:()=>pending, pendingName:()=>pastName, createPending, parkPending, collectPendingPack, loadCollectedPerson,
    finishReveal:()=>{pending=null;},
    enterPastName:name=>{pastName=name;},
    dramaScore,requiredDrama,HISTORICAL_FAME_ORDER,ORDINARY_POPULATION,scorePlacement,lifespanPlacement,
    PX_VISUALS,CURATED_CATALOG,TROPHY_TRACKS,trophyStats,claimCompensation,COMP_GIFT_ID
  };`;
  const instrumented = gameScript.replace(/\}\)\(\);\s*$/, `${exportTail}\n})();`);
  assert.notEqual(instrumented, gameScript, 'Expected IIFE ending in gameScript');
  vm.createContext(ctx);
  vm.runInContext(coreScript, ctx, { filename: 'custom-core (inline)' });
  vm.runInContext(instrumented, ctx, { filename: '100bcards.html' });
  vm.runInContext(workshopScript, ctx, { filename: 'workshop (inline)' });
  return Object.assign(ctx.__TEST__, {
    seedDraws(seed) {
      const random = () => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return (seed >>> 0) / 2 ** 32;
      };
      ctx.Math.random = random;
      ctx.crypto = {
        subtle: webcrypto.subtle,
        getRandomValues(values) {
          for (let i = 0; i < values.length; i++) values[i] = random() * 2 ** 32;
          return values;
        },
      };
    },
  });
}

const T = createSandbox();
const archiveKey = 'human-archive-pixel-2';
const savedArchive = game => JSON.parse(game.storage.getItem(archiveKey));
const bootArchive = save => createSandbox([[archiveKey, JSON.stringify({ baseLimited: true, ...save })]]);

function assertPendingRoundTrip(game, person, saved) {
  assert.deepEqual(savedArchive(game).pending, saved);
  assert.deepEqual(JSON.parse(JSON.stringify(game.currentSave().pending)), saved);
  const active = game.activePending();
  assert.ok(active, 'Startup should retain the pre-drawn card');
  assert.equal(game.personKey(active), saved.cards[0]);
  assert.equal(active.wishId, person.wishId);
  assert.equal(active.wish, person.wish);
  game.createPending();
  const collected = game.collectPendingPack();
  assert.equal(game.personKey(collected), saved.cards[0]);
  assert.equal(collected.wishId, person.wishId);
  assert.equal(collected.wish, person.wish);
  assert.ok(savedArchive(game).keys.includes(saved.cards[0]));
  const restored = game.loadCollectedPerson(saved.cards[0]);
  assert.equal(restored.wishId, person.wishId);
  assert.equal(restored.wish, person.wish);
}

check('Full startup and opening preserve a parked basic draw after the drama threshold rises', () => {
  const game = bootArchive({
    keys: ['1:20'], draws: 1, currentPack: 'base:1', packs: { 'base:1': 1, 'cn:1': 1 },
    drama: { left: [2, 5], targets: [7, 9], queue: [] },
  });
  game.seedDraws(1);
  game.createPending();
  const person = game.activePending(), saved = savedArchive(game).pending;
  assert.ok(person.wish);
  assert.ok(game.dramaScore(person) < 7);
  assert.equal(game.requiredDrama(game.currentSave().drama), 0);

  game.parkPending();
  game.currentSave().currentPack = 'cn:1';
  game.createPending();
  game.collectPendingPack();
  const returned = bootArchive(savedArchive(game));
  assert.equal(returned.requiredDrama(returned.currentSave().drama), 7);
  assert.deepEqual(savedArchive(returned).parked['base:1'], saved);
  assert.equal(returned.currentSave().currentPack, 'base:1');
  returned.createPending();
  assertPendingRoundTrip(bootArchive(savedArchive(returned)), person, saved);
});

check('Full startup and opening preserve a basic historical UR with zero drama at threshold nine', () => {
  const game = bootArchive({
    keys: ['1:20'], draws: 1, currentPack: 'base:1', packs: { 'base:1': 1 },
    drama: { left: [2, 1], targets: [7, 9], queue: [] }, level: { lv: 100, charge: 0 }, urPity: 500,
  });
  game.seedDraws(2);
  game.createPending();
  const person = game.activePending();
  assert.equal(game.requiredDrama(game.currentSave().drama), 9);
  assert.equal(person.tier, 4);
  assert.ok(person.historical);
  assert.equal(game.dramaScore(person), 0);
  assertPendingRoundTrip(bootArchive(savedArchive(game)), person, savedArchive(game).pending);
});

check('Full startup and opening retain a basic pre-drawn R despite the first-draw N rule', () => {
  const pack = 'base:1';
  const person = T.loadCollectedPerson('86867263051:164');
  assert.equal(person.tier, 1);
  const pending = { cards: [T.personKey(person)], queue: [], pack, rest: [], wishId: person.wishId };
  assertPendingRoundTrip(bootArchive({ pending, currentPack: pack, packs: { [pack]: 1 } }), person, pending);
});

check('Full startup and opening preserve a repeated past-life wish ID and text', () => {
  const first = bootArchive({ currentPack: 'past:1', packs: { 'past:1': 2 } });
  first.enterPastName('Lin');
  first.createPending();
  const previous = first.collectPendingPack();
  const second = bootArchive(savedArchive(first));
  second.enterPastName('Lin');
  second.createPending();
  const person = second.activePending(), saved = savedArchive(second).pending;
  assert.ok(person.wish);
  assert.equal(person.wishId, previous.wishId);
  assert.ok(second.currentSave().wishHistory.includes(saved.wishId));
  assertPendingRoundTrip(bootArchive(savedArchive(second)), person, saved);

  for (const wishId of [undefined, -1]) {
    const legacy = bootArchive({ ...savedArchive(second), pending: { ...saved, wishId } });
    const fallback = legacy.activePending();
    assert.notEqual(fallback.wishId, saved.wishId);
    assert.ok(fallback.wish);
    assert.equal(legacy.collectPendingPack().wish, fallback.wish);
  }
});

for (const pack of ['cn:3', 'asia:3']) {
  check(`Full startup and opening preserve a pre-drawn multi-card region pack (${pack})`, () => {
    const game = bootArchive({ currentPack: pack, packs: { [pack]: 1 } });
    game.seedDraws(1);
    game.createPending();
    const person = game.activePending(), saved = savedArchive(game).pending;
    assert.equal(saved.rest.length, 2);
    const booted = bootArchive(savedArchive(game));
    assertPendingRoundTrip(booted, person, saved);
    const collected = savedArchive(booted);
    for (const card of saved.rest) {
      assert.ok(collected.keys.includes(card.key));
      assert.equal(booted.loadCollectedPerson(card.key).wishId, card.wishId);
    }
  });
}

check('D1: Full startup round-trips 81 distinct parked market packs', () => {
  const game = bootArchive({ keys: ['1:20'], draws: 1 });
  game.seedDraws(1);
  const packs = new Set();
  for (let i = 0; i < 1000 && packs.size < 81; i++) {
    for (const pack of game.rollShelf()) packs.add(pack);
  }
  const selected = [...packs].slice(0, 81);
  assert.equal(selected.length, 81);
  const save = game.currentSave();
  save.packs = Object.fromEntries(selected.map(pack => [pack, 1]));
  for (const pack of selected) {
    save.currentPack = pack;
    game.createPending();
    game.parkPending();
  }
  assert.equal(game.storeSave(), true);
  const parked = savedArchive(game).parked;
  assert.equal(Object.keys(parked).length, 81);
  const reloaded = bootArchive(savedArchive(game));
  assert.equal(Object.keys(reloaded.currentSave().parked).length, 81);
  assert.equal(reloaded.storeSave(), true);
  const restored = savedArchive(reloaded).parked;
  assert.deepEqual(Object.keys(restored), Object.keys(parked));
  for (const pack of selected) {
    assert.equal(parked[pack].rest.length, Number(pack.split(':')[1]) - 1, pack);
    assert.deepEqual(restored[pack], parked[pack], pack);
  }
});

check('D2: Full startup and collection match legacy five-key and missing-tail saves', () => {
  const keys = ['1:20', '2:21', '3:22', '4:23', '5:24'];
  // Expected collection keys come from running these saves on 6d64b50 with the same seed.
  for (const [pack, pending, expected] of [
    ['base:1', { cards: keys }, ['1:20']],
    ['base:3', { cards: keys.slice(0, 1), pack: 'base:3' }, ['1:20', '1910356759:502', '79455805291:399']],
  ]) {
    const game = bootArchive({
      keys: [], draws: 1, packs: { [pack]: 1 }, currentPack: pack, pending,
      drama: { left: [3, 5], targets: [7, 9], queue: [] },
    });
    assert.deepEqual([...game.currentSave().pending.cards], ['1:20']);
    if (pack === 'base:3') assert.equal(game.currentSave().pending.rest, undefined);
    assert.equal(game.storeSave(), true);
    const reloaded = bootArchive(savedArchive(game));
    reloaded.seedDraws(1);
    reloaded.createPending();
    assert.equal(reloaded.personKey(reloaded.collectPendingPack()), '1:20');
    assert.deepEqual(savedArchive(reloaded).keys, expected);
    assert.deepEqual(savedArchive(reloaded).packs, {});
  }
});

check('D3: Full startup drops a misplaced Asia pack and preserves inventory on collection', () => {
  const packs = { 'asia:3': 1, 'cn:3': 1, 'base:1': 1 };
  const game = bootArchive({ keys: ['1:20'], draws: 1, packs, currentPack: 'asia:3' });
  game.seedDraws(1);
  game.createPending();
  const asia = savedArchive(game).pending;
  game.parkPending();
  game.currentSave().currentPack = 'base:1';
  game.createPending();
  const base = savedArchive(game).pending;
  const { pack: omitted, ...legacyAsia } = asia;
  const reloaded = bootArchive({
    ...savedArchive(game), currentPack: 'cn:3', pending: null,
    parked: { 'cn:3': asia, 'asia:3': legacyAsia, 'base:1': base },
  });
  assert.equal(reloaded.storeSave(), true);
  const restored = savedArchive(reloaded);
  assert.equal(restored.parked['cn:3'], undefined);
  assert.deepEqual(restored.parked['asia:3'], asia);
  assert.deepEqual(restored.parked['base:1'], base);
  assert.deepEqual(restored.packs, packs);
  reloaded.currentSave().currentPack = 'base:1';
  reloaded.createPending();
  assert.equal(reloaded.personKey(reloaded.collectPendingPack()), base.cards[0]);
  assert.deepEqual(savedArchive(reloaded).packs, { 'asia:3': 1, 'cn:3': 1 });
  reloaded.finishReveal();
  reloaded.currentSave().currentPack = 'asia:3';
  reloaded.createPending();
  assert.equal(reloaded.personKey(reloaded.collectPendingPack()), asia.cards[0]);
  assert.deepEqual(savedArchive(reloaded).packs, { 'cn:3': 1 });
});

check('D4: Active and parked queues cannot feed ACG or workshop cards into a basic pack', () => {
  const pack = 'cn:3';
  const game = bootArchive({ keys: ['1:20'], draws: 1, packs: { [pack]: 1, 'base:1': 1 }, currentPack: pack });
  const custom = game.HB.custom.upsert({ name: '队列测试', birthYear: 2000, age: 240, life: null,
    female: false, role: '画家', region: '中国', tier: 4, attr: [50, 50, 50, 50, 50, 50], tags: [] });
  game.seedDraws(1);
  game.createPending();
  const archive = savedArchive(game);
  const acgKey = `${acg[0].id}:240`, customKey = `${custom.id}:${custom.age}`, historicalKey = `${memes[0].id}:240`;
  const registry = '100b-custom-cards-v1';
  const forbidden = [[acg[0].id, acgKey], [custom.id, customKey]];

  for (const [index, [id, key]] of forbidden.entries()) {
    const queue = [key, forbidden[1 - index][1], historicalKey];
    if (index === 1) queue.push({ toString: null, valueOf: null });
    const record = { ...archive.pending, queue, rest: archive.pending.rest.map(card => ({ ...card, queue })) };
    const placement = index === 0 ? { pending: record } : { pending: null, parked: { [pack]: record } };
    const reloaded = createSandbox([
      [archiveKey, JSON.stringify({ ...archive, ...placement })], [registry, game.storage.getItem(registry)],
    ]);
    reloaded.createPending();
    const pending = JSON.parse(JSON.stringify(reloaded.currentSave().pending));
    assert.deepEqual(pending.cards, archive.pending.cards);
    assert.deepEqual(pending.rest.map(card => card.key), archive.pending.rest.map(card => card.key));
    for (const card of [pending, ...pending.rest]) assert.deepEqual(card.queue, [historicalKey]);
    reloaded.collectPendingPack();
    assert.deepEqual(savedArchive(reloaded).drama.queue, [historicalKey]);

    reloaded.finishReveal();
    const save = reloaded.currentSave();
    save.drama.left = [3, 5];
    save.level.lv = 100;
    save.urPity = 500;
    reloaded.seedDraws(1);
    // With the same rarity roll, an unfiltered queue would actually select the injected card.
    assert.equal(reloaded.drawFromPack('base:1', { ...save.drama, queue: [key] }).person.id, id);
    reloaded.seedDraws(1);
    reloaded.createPending();
    const person = reloaded.collectPendingPack();
    assert.equal(person.tier, 4);
    assert.ok(!forbidden.some(([id]) => id === person.id));
  }
});

check('Full startup discards malformed pending cards, packs, queues and tails before opening', () => {
  const pack = 'base:3';
  const game = bootArchive({ currentPack: pack, packs: { [pack]: 1 } });
  game.seedDraws(1);
  game.createPending();
  const archive = savedArchive(game), { pending } = archive;
  for (const invalid of [
    { ...pending, cards: ['invalid'] },
    { ...pending, pack: 'invalid:3' },
    { ...pending, queue: 'invalid' },
    { ...pending, rest: [{ ...pending.rest[0], key: 'invalid' }, pending.rest[1]] },
    { ...pending, rest: [{ ...pending.rest[0], queue: null }, pending.rest[1]] },
    { ...pending, rest: pending.rest.slice(0, 1) },
    { ...pending, rest: [] },
    { ...pending, rest: null },
  ]) {
    const reloaded = bootArchive({ ...archive, pending: invalid, parked: { [pack]: invalid } });
    assert.equal(reloaded.activePending(), null);
    assert.equal(reloaded.currentSave().pending, null);
    assert.equal(reloaded.currentSave().parked[pack], undefined);
    reloaded.seedDraws(1);
    reloaded.createPending();
    assert.ok(reloaded.activePending());
    reloaded.collectPendingPack();
    assert.equal(savedArchive(reloaded).draws, 1);
  }
});

check('Full startup and opening preserve a pre-drawn China card and wish when drama pity is due', () => {
  const key = '35979351518:256', pack = 'cn:1', store = 'human-archive-pixel-2';
  const person = T.loadCollectedPerson(key);
  const pending = { cards: [key], queue: [], pack, wishId: person.wishId, rest: [] };
  const drama = { left: [1, 5], targets: [7, 9], queue: [] };
  assert.ok(T.PACK_KINDS.cn.filter);
  assert.ok(person.wish);
  const booted = createSandbox([[store, JSON.stringify({
    keys: ['1:20'], draws: 9, packs: { [pack]: 1 }, currentPack: pack, pending, drama,
  })]]);
  assert.equal(booted.requiredDrama(booted.currentSave().drama), 7);
  assert.ok(booted.dramaScore(person) < 7);
  assertPendingRoundTrip(booted, person, pending);
});

check('Full startup preserves the first namesake pack R card, wish and entered name', () => {
  const key = '86867263051:164', pack = 'namesake:1', store = 'human-archive-pixel-2';
  const person = T.loadCollectedPerson(key);
  assert.equal(person.tier, 1);
  assert.ok(person.wish);
  const pending = { cards: [key], queue: [], pack, wishId: person.wishId, name: '张小明', rest: [] };
  const booted = createSandbox([[store, JSON.stringify({
    keys: [], draws: 0, packs: { [pack]: 1 }, currentPack: pack, pending,
  })]]);
  assert.equal(booted.pendingName(), pending.name);
  assertPendingRoundTrip(booted, person, pending);
});

for (const [kind, cards] of [['acg', acg], ['meme', memes]]) {
  check(`Full startup preserves the first ${kind} pack's pre-drawn card and wish`, () => {
    const card = cards.find(card => card.score >= 120 && card.wishes.length > 1);
    const person = T.snapshot(T.identityOf(card.id), 72);
    const pack = `${kind}:1`;
    assert.ok(T.PACK_KINDS[kind].curated && !T.PACK_KINDS[kind].famous && person.tier > 0);
    const saved = { cards: [T.personKey(person)], queue: [], pack, wishId: person.wishId, rest: [] };
    const key = 'human-archive-pixel-2';
    const booted = createSandbox([[key, JSON.stringify({
      keys: [], draws: 0, packs: { [pack]: 1 }, currentPack: pack, pending: saved, sound: false,
    })]]);
    assert.ok(person.wish);
    assert.equal(booted.currentSave().currentPack, pack);
    const persisted = JSON.parse(booted.storage.getItem(key));
    assert.equal(persisted.sound, true, 'Startup wrote the save back to storage');
    assert.equal(persisted.currentPack, pack);
    assert.deepEqual(persisted.pending, saved);
    assertPendingRoundTrip(booted, person, saved);
  });
}

check('Historical scores, rarities and population rankings match the pre-ACG baseline', () => {
  // Captured by running the game script from git show 7f5d097:100bcards.html in the VM.
  const baseline = JSON.parse(fs.readFileSync(new URL('./historical-baseline.json', import.meta.url), 'utf8'));
  assert.equal(baseline.revision, '7f5d097');
  assert.equal(T.HISTORICAL_FAME_ORDER.length, 2031);
  assert.deepEqual([...T.HISTORICAL_FAME_ORDER], baseline.fameOrder);
  assert.equal(T.ORDINARY_POPULATION, baseline.ordinaryPopulation);
  const ids = new Set([...T.HISTORICAL_ROWS.map(([id]) => id).filter(id => !T.ACG_IDS.has(id)),
    ...T.HISTORICAL_FAME_ORDER]);
  assert.equal(ids.size, 2032);
  assert.deepEqual(ids, new Set(baseline.cards.map(([id]) => id)));
  for (const [id, score, tier, fameRank] of baseline.cards) {
    const actual = T.snapshot(T.identityOf(id), baseline.age);
    assert.deepEqual([actual.score, actual.tier, actual.attributes[3].rank],
      [score, tier, fameRank], `Historical card ${id}:${baseline.age}`);
  }
  for (const [score, placement] of baseline.scorePlacements) {
    assert.deepEqual({ ...T.scorePlacement(score) }, placement);
  }
  for (const [months, placement] of baseline.lifespanPlacements) {
    assert.deepEqual({ ...T.lifespanPlacement(months) }, placement);
  }
});

check('All ACG card scores, rarities and fame ranks match the catalog', () => {
  for (const card of acg) {
    const person = T.snapshot(T.identityOf(card.id), 72);
    const tier = [0, 100, 120, 140, 160].findLastIndex(min => card.score >= min);
    assert.deepEqual([person.score, person.tier, person.attributes[3].rank],
      [card.score, tier, card.fameRank], card.name);
  }
});

check('Language selection preserves bilingual output and normalizes legacy preferences', () => {
  assert.deepEqual(Object.keys(T.I18N).sort(), ['en', 'zh-Hant']);
  const key = 'archive-lang';
  for (const legacy of REMOVED_LOCALES) {
    T.storage.setItem(key, legacy);
    assert.equal(T.detectLang(), 'en');
  }
  for (const legacy of ['zh-TW', 'zh-HK', 'zh-Hant', 'zh']) {
    T.storage.setItem(key, legacy);
    assert.equal(T.detectLang(), 'zh');
  }
  T.storage.removeItem(key);
  T.navigator.languages = ['ja-JP', 'zh-TW'];
  assert.equal(T.detectLang(), 'zh');
  T.navigator.languages = ['ru-RU'];
  assert.equal(T.detectLang(), 'en');
  T.setLang('ja');
  T.paintLangButton();
  assert.equal(T.storage.getItem(key), 'en');
  assert.equal(T.document.documentElement.lang, 'en');
  assert.match(T.document.getElementById('langButton').innerHTML, /<span>English<\/span>/);
  assert.equal(T.tr('基础包连抽'), 'Open all basic packs');
  for (const c of acg) {
    const person = T.snapshot(T.identityOf(c.id), 72);
    assert.equal(T.nameOf(person), c.enName);
    assert.equal(T.tr(c.basis), c.enBasis);
    for (const [, zh, en] of c.wishes) assert.equal(T.tr(zh), en);
  }
  T.setLang('zh-HK');
  T.paintLangButton();
  assert.equal(T.storage.getItem(key), 'zh');
  assert.equal(T.document.documentElement.lang, 'zh');
  assert.match(T.document.getElementById('langButton').innerHTML, /<span>简体中文<\/span>/);
  assert.equal(T.tr('基础包连抽'), '基础包连抽');
  for (const c of acg) {
    const person = T.snapshot(T.identityOf(c.id), 72);
    assert.equal(T.nameOf(person), c.name);
    assert.equal(T.tr(c.basis), c.basis);
  }
});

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
  const workshopAbilities = new Set(T.HB.abilities().map(a => a.name));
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
      assert.ok(workshopAbilities.has(tName), `Missing workshop ability ${tName} on ${c.name}`);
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

check('ACG IDs are separate from workshop IDs and excluded from real-world draw pools', () => {
  for (const c of acg) {
    assert.equal(T.isCustomKey(`${c.id}:72`), false);
    assert.equal(T.MEME_IDS.has(c.id), false);
    for (const name of [c.name, c.enName]) {
      assert.equal(T.ACG_IDS.has(T.FAMOUS_BY_NAME(name)), false, `ACG character in namesake lookup: ${name}`);
    }
    const identity = T.identityOf(c.id);
    for (const [key, {filter, curated}] of Object.entries(T.PACK_KINDS)) {
      if (filter && !curated) assert.equal(T.filterAccepts(filter, identity), false, `${c.name} in ${key}`);
    }
    assert.equal(T.filterAccepts(T.PACK_KINDS.acg.filter, identity), true);
    assert.equal(T.filterAccepts(T.PACK_KINDS.meme.filter, identity), false);
  }
  for (const tierList of T.HISTORICAL_TIERS) {
    for (const [, entry] of tierList) {
      assert.equal(T.ACG_IDS.has(entry.identity.id), false, `ACG character leaked into HISTORICAL_TIERS: ${entry.identity.name}`);
    }
  }
  for (let ticket = T.TOTAL; ticket < T.DRAW_WEIGHT; ticket += T.HISTORICAL_BONUS) {
    assert.equal(T.ACG_IDS.has(T.idForTicket(ticket)), false);
  }
});

check('Market uses 5m slots, a 2m basic pack cooldown and unlimited daily gifts', () => {
  assert.equal(T.SHELF_INTERVAL, 5 * 60 * 1000);
  assert.equal(T.BASE_CD, 2 * 60 * 1000);
  assert.equal(T.GIFT_DAILY_LIMIT, Infinity);
  assert.deepEqual([...T.SHELF_WEIGHTS.map(w => w[0])], [20, 10, 18, 2]);
  assert.deepEqual([...T.CHEST_ODDS.map(w => w[1])], [36, 14, 10, 35, 5]);
  assert.equal(T.PACK_KINDS.meme.shelfWeight, 6);
  assert.equal(T.PACK_KINDS.acg.shelfWeight, 6);
  let memeSlots = 0, acgSlots = 0;
  for (let i = 0; i < 600; i++) {
    const offers = T.rollShelf();
    assert.equal(offers.length, 6);
    for (const o of offers) {
      if (o === 'meme:1') memeSlots++;
      if (o === 'acg:1') acgSlots++;
    }
  }
  assert.ok(memeSlots > 200 && acgSlots > 200, `Expected generous meme/acg shelf slots, got meme=${memeSlots}, acg=${acgSlots}`);
  let chestMeme = 0, chestAcg = 0;
  for (let i = 0; i < 2000; i++) {
    const key = T.chestPack();
    if (key === 'meme:1') chestMeme++;
    if (key === 'acg:1') chestAcg++;
  }
  assert.ok(chestMeme > 140 && chestAcg > 140, `Expected generous meme/acg drops from level chests, got meme=${chestMeme}, acg=${chestAcg}`);
  const slot = 1234, now = slot * T.SHELF_INTERVAL;
  assert.equal(T.slotKey(now - 1), '5m#1233');
  const saved = T.load({ keys: [], market: {
    slot: '5m#1234', offers: Array(6).fill('base:1'), claimed: [2], goldClaimLevel: 10, baseAt: now,
  } }).market;
  T.save.market = saved;
  assert.equal(T.marketState(now), saved);
  assert.deepEqual([...saved.claimed], [2]);
  T.marketState(now + T.SHELF_INTERVAL);
  assert.equal(saved.slot, '5m#1235');
  assert.deepEqual([...saved.claimed], []);
  assert.equal(saved.baseAt, now);
  assert.equal(saved.goldClaimLevel, 10);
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

    // Duplicate-free guarantee: first N draws yield all N distinct characters, then (N+1)th gracefully draws another age.
    T.save.keys.length = 0;
    const seenIds = new Set();
    for (let i = 0; i < list.length; i++) {
      const card = T.drawFiltered(kind, kind.weights, 10, false);
      assert.ok(idSet.has(card.id), `Non-${label} card in full sweep: ${card.id}`);
      assert.equal(seenIds.has(card.id), false, `Duplicate ${label} character drawn before completion: ${card.name} (${card.id}) at draw #${i + 1}`);
      seenIds.add(card.id);
      T.save.keys.push(T.personKey(card));
    }
    assert.equal(seenIds.size, list.length, `Expected all ${list.length} unique ${label} characters`);
    const extra = T.drawFiltered(kind, kind.weights, 10, false);
    assert.ok(idSet.has(extra.id), `Post-completion ${label} draw returned non-${label} card`);
    T.save.keys.length = 0;
    T.save.keys.push(...origKeys);
  }
});

check('claimGoldPack() grants 10-level milestones sequentially across all three modes', () => {
  assert.equal(T.GOLD_CLAIM_INTERVAL, 10);
  const m = T.marketState();
  m.goldClaimLevel = 0;
  T.save.level.lv = 35;

  const dummyBtn = {
    disabled: false,
    closest: () => ({
      classList: { add() {}, remove() {}, toggle() {} },
      querySelector: () => ({ getBoundingClientRect: () => ({ x: 0, y: 0, width: 60, height: 60 }) }),
    }),
  };

  const initial = T.HB.getSave();
  T.setMarketFree('acg:1');
  assert.equal(T.getMarketFree(), 'acg:1');
  assert.equal(T.storage.getItem('archive-market-free'), 'acg:1');
  assert.deepEqual(T.HB.getSave(), initial);
  const beforeAcg = T.save.packs['acg:1'] ?? 0;
  assert.equal(T.goldNeed(m), 10);
  T.claimGoldPack(dummyBtn, m);
  assert.equal(m.goldClaimLevel, 10);
  assert.equal(T.save.packs['acg:1'], beforeAcg + 1);

  T.setMarketFree('meme:1');
  assert.equal(T.getMarketFree(), 'meme:1');
  const before = T.save.packs['meme:1'] ?? 0;
  assert.equal(T.goldNeed(m), 20);
  T.claimGoldPack(dummyBtn, m);
  assert.equal(m.goldClaimLevel, 20);
  T.claimGoldPack(dummyBtn, m);
  assert.equal(m.goldClaimLevel, 30);
  assert.equal(T.goldNeed(m), 40);
  assert.equal(T.goldTaken(m), true);
  T.claimGoldPack(dummyBtn, m);
  assert.equal(m.goldClaimLevel, 30);
  assert.equal(T.save.packs['meme:1'], before + 2);

  T.setMarketFree('goldFamous:1');
  assert.equal(T.getMarketFree(), 'goldFamous:1');
  T.save.level.lv = 40;
  const goldBefore = T.save.packs['goldFamous:1'] ?? 0;
  assert.equal(T.goldTaken(m), false);
  T.claimGoldPack(dummyBtn, m);
  assert.equal(m.goldClaimLevel, 40);
  assert.equal(T.goldTaken(m), true);
  assert.equal(T.save.packs['goldFamous:1'], goldBefore + 1);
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
      assert.equal(T.giftSeal.encode(decoded.id, decoded.age, decoded.wish), code);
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

check('Workshop cards survive loading and stay out of packs, gifts and leaderboard stats', () => {
  const { HB } = T;
  const card = HB.custom.upsert({ name: '工坊校验', birthYear: 2000, age: 240, life: null,
    female: false, role: '画家', region: '中国', tier: 4, attr: [50, 50, 50, 50, 50, 50], tags: [] });
  const key = T.personKey(T.snapshot(T.identityOf(card.id), card.age));
  assert.deepEqual([...T.load().keys], [key]);
  assert.equal(T.load().urPity, 0);
  assert.equal(T.validPack([key]), false);
  assert.equal(T.ownedHistoricalStages([key]).size, 0);
  assert.equal(T.giftSeal.decode(T.giftSeal.encode(card.id, card.age, 0)), null);

  const save = T.currentSave();
  save.level.lv = 1;
  const first = T.drawFromPack('base:1').person;
  assert.equal(first.tier, 0);
  assert.equal(T.isCustomKey(T.personKey(first)), false);
  for (const kind of [T.PACK_KINDS.meme, T.PACK_KINDS.acg, T.PACK_KINDS.cn, T.PACK_KINDS.cnRare]) {
    for (let i = 0; i < 10; i++) {
      const person = T.drawFiltered(kind, kind.weights, 1, false);
      assert.equal(T.isCustomKey(T.personKey(person)), false, kind.name);
    }
  }

  const [meme, gift] = memes;
  const eligible = [meme.id + ':72', meme.id + ':73'];
  const gifted = gift.id + ':72';
  save.keys.push(...eligible, gifted);
  save.gifted.push(gifted);
  const tiers = eligible.map(T.keyTier), weights = [1, 3, 10, 40, 200];
  assert.deepEqual({ ...HB.stats() }, {
    cards: 2, score: tiers.reduce((sum, tier) => sum + weights[tier], 0), level: 1, meme: 1, acg: 0,
    ur: tiers.filter(tier => tier === 4).length, ssr: tiers.filter(tier => tier === 3).length,
  });
});

check('All 158 Meme & ACG cards apply bespoke pixel visuals and curated bond trophies', () => {
  assert.equal(Object.keys(T.PX_VISUALS).length, memes.length + acg.length);
  assert.equal(T.CURATED_CATALOG.length, memes.length + acg.length);
  const byName = name => [...memes, ...acg].find(c => c.name === name);
  const luffy = T.pxFigure(T.snapshot(T.identityOf(byName('蒙奇·D·路飞').id), 228));
  assert.equal(luffy.hat, 'straw');
  assert.equal(luffy.pal.c, '#d83034');
  const frieren = T.pxFigure(T.snapshot(T.identityOf(byName('芙莉莲').id), 240));
  assert.equal(frieren.hair, '#eef0f8');
  assert.equal(frieren.item, 'staff');
  assert.equal(frieren.pal.e, '#48b878');
  const murasame = T.pxFigure(T.snapshot(T.identityOf(byName('丛雨').id), 240));
  assert.equal(murasame.hair, '#48b868');
  assert.equal(murasame.item, 'sword');
  const furina = T.pxFigure(T.snapshot(T.identityOf(byName('芙宁娜').id), 240));
  assert.equal(furina.hat, 'tophat');
  const trackIds = new Set(T.TROPHY_TRACKS.map(t => t.id));
  for (const id of ['meme_col', 'acg_col', 'acg_anime', 'acg_novel', 'acg_gacha', 'acg_gal',
    'bond_yuzu', 'bond_hoyo', 'bond_ba', 'bond_tm', 'bond_key']) {
    assert.ok(trackIds.has(id), `Missing trophy track ${id}`);
  }
});

check('One-time compensation grants 3 meme packs and 3 ACG packs once per archive', () => {
  const fresh = createSandbox();
  const beforeMeme = fresh.currentSave().packs['meme:1'] ?? 0;
  const beforeAcg = fresh.currentSave().packs['acg:1'] ?? 0;
  assert.equal(fresh.claimCompensation(), true);
  assert.equal(fresh.currentSave().packs['meme:1'], beforeMeme + 3);
  assert.equal(fresh.currentSave().packs['acg:1'], beforeAcg + 3);
  assert.ok(fresh.currentSave().freeUsed.includes(fresh.COMP_GIFT_ID));
  assert.equal(fresh.claimCompensation(), false);
  assert.equal(fresh.currentSave().packs['meme:1'], beforeMeme + 3);
  assert.equal(fresh.currentSave().packs['acg:1'], beforeAcg + 3);
  const reloaded = fresh.load(JSON.parse(JSON.stringify(fresh.currentSave())));
  assert.ok(reloaded.freeUsed.includes(fresh.COMP_GIFT_ID));
});

console.log(`\nAll ${passed} checks passed!`);
