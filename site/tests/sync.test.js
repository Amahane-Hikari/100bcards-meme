import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setImmediate as settle } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../ext/sync.js', import.meta.url), 'utf8');
const customCore = readFileSync(new URL('../ext/custom-core.js', import.meta.url), 'utf8');
const AUTH = '100b-auth-v1';
const BASE = '100b-sync-base-v1';
const RESTORED = '100b-cloud-restored-v1';
const SAVED_AT = '100b-cloud-local-updated-v1';
const STORE = 'human-archive-pixel-2';
const before = { v: 1, save: { keys: ['1:20'] }, custom: { v: 1, cards: [] }, lang: 'zh' };
const after = { ...before, save: { keys: ['1:20', '2:21'] } };
const updatedAt = '2026-12-04T00:00:00Z';
const cloudAt = (rev, data) => ({ rev, data, updatedAt });
const saveHash = name => createHash('sha256').update(JSON.stringify({ name, image: null })).digest('hex');
const beforeHash = saveHash('{"custom":{"cards":[],"v":1},"lang":"zh","save":{"keys":["1:20"]},"v":1}');
const base = { username: 'player', rev: 1, hash: beforeHash, format: 2 };

function storage(entries) {
  const values = new Map(entries);
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

function control() {
  const listeners = new Map();
  return {
    dataset: {}, isConnected: true, setAttribute() {}, focus() {}, append() {},
    classList: { toggle() {} },
    addEventListener: (name, listener) => listeners.set(name, listener),
    async dispatch(name, details) {
      await listeners.get(name)?.({ ...details, currentTarget: this, preventDefault() {} });
    },
  };
}

function openGame({
  local = before, cloud = cloudAt(1, before), baseline, username = 'Player',
  localStorage = storage([[AUTH, 'test-token'], [BASE, JSON.stringify(baseline) ?? null]]),
  sessionStorage = storage(), put, get, onDigest, replaceError, online = true, secure = true,
  initialMarket = local.save.market, checkStale = false, loginError,
} = {}) {
  const document = new EventTarget();
  const window = new EventTarget();
  const modal = Object.assign(new EventTarget(), { open: false });
  const badge = control();
  const trophyEntry = control();
  const elements = [badge, trophyEntry];
  const initialSave = localStorage.getItem(STORE);
  let expectedSave = initialSave;
  const isStale = () => checkStale && localStorage.getItem(STORE) !== expectedSave;
  let saveChanged;
  let onTimer;
  let dialog;
  const uploads = [];
  const events = [];
  let reads = 0;
  document.hidden = false;
  document.createElement = () => elements.shift() ?? control();
  document.querySelector = selector => {
    if (selector === '#dialog') return modal;
    if (['.topbar .tools', '#trophyTitle', '#dialogTitle'].includes(selector)) return control();
    if (dialog && selector.split(', ').some(part => dialog.html.includes('id="' + part.slice(1) + '"'))) {
      return selector.startsWith('#hb-cloud-phase') ? dialog.root.querySelector(selector) : dialog.root;
    }
    return null;
  };
  const reply = (status, data) => ({ status, ok: status < 400, json: async () => data });
  const ctx = {
    window, document, location: { protocol: secure ? 'https:' : 'http:' }, navigator: { onLine: online },
    TextEncoder, AbortSignal, FormData: class {
      get(name) { return name === 'username' ? 'Player' : 'test-password'; }
    },
    clearTimeout() { onTimer = null; },
    setTimeout(callback) { onTimer = callback; return 1; },
    crypto: secure ? { subtle: { async digest(algorithm, bytes) {
      assert.equal(algorithm, 'SHA-256');
      await onDigest?.();
      return createHash('sha256').update(bytes).digest();
    } } } : undefined,
    async fetch(path, options) {
      if (path === '/api/me') return reply(200, { user: { username } });
      if (path === '/api/auth/login' && loginError) return reply(401, { error: { code: loginError } });
      if (path.startsWith('/api/leaderboard?')) return reply(200, { entries: [], me: null });
      assert.equal(path, '/api/sync');
      if (options.method === 'PUT') {
        const upload = { ...JSON.parse(options.body), keepalive: options.keepalive };
        uploads.push(upload);
        const response = put ? await put(upload, reply) : reply(200, { rev: upload.baseRev + 1, updatedAt });
        if (response.ok) cloud = { ...await response.json(), data: upload.data };
        return response;
      }
      reads++;
      const response = get?.(reply);
      if (response) return response;
      return cloud ? reply(200, cloud) : reply(404, { error: { code: 'NO_SAVE' } });
    },
  };
  Object.assign(window, {
    localStorage, sessionStorage,
    HB: {
      getSave: () => local.save, custom: { snapshot: () => local.custom }, language: () => local.lang,
      isStale, getInitialMarket: () => initialMarket,
      stats: () => ({}), onSave: callback => { saveChanged = callback; },
      summarizeSave: save => ({ cards: save.keys.length, level: 1, meme: 0 }),
      openDialog(title, html) {
        if (dialog) dialog.root.isConnected = false;
        const nodes = new Map();
        modal.open = true;
        dialog = {
          title, html, root: {
            ...control(), closest: () => modal,
            querySelector(selector) {
              if (!nodes.has(selector)) nodes.set(selector, control());
              return nodes.get(selector);
            },
          },
        };
        modal.dispatchEvent(new Event('hb-dialog-open'));
      },
      closeDialog() { modal.open = false; modal.dispatchEvent(new Event('close')); },
      exportBackup() { events.push('backup'); },
      replaceSave(save, { custom, language }) {
        events.push('replace');
        assert.deepEqual({ v: 1, save, custom, lang: language }, cloud.data);
        if (replaceError) throw replaceError;
        local = { v: 1, save, custom, lang: language };
        saveChanged();
      },
    },
  });
  runInNewContext(customCore + '\nwindow.HBCustomCore = HBCustomCore;\n' + source, ctx);
  return {
    badge, trophyEntry, document, window, localStorage, sessionStorage, uploads, events,
    closeDialog: window.HB.closeDialog,
    get local() { return local; },
    get cloud() { return cloud; },
    get reads() { return reads; },
    get dialog() { return dialog; },
    setCloud(value) { cloud = value; },
    baseline: () => JSON.parse(localStorage.getItem(BASE)),
    edit(data) {
      local = data;
      if (!checkStale) return saveChanged();
      if (isStale()) return false;
      expectedSave = JSON.stringify(data.save);
      localStorage.setItem(STORE, expectedSave);
      saveChanged();
      return true;
    },
    fireTimer() { onTimer?.(); },
    clickCloud(name) { return dialog.root.querySelector('[data-cloud="' + name + '"]').dispatch('click'); },
    reconnect() {
      ctx.navigator.onLine = true;
      window.dispatchEvent(new Event('online'));
    },
  };
}

test('an empty cloud uploads at revision zero and records the exact uploaded snapshot', async () => {
  const game = openGame({ cloud: null });
  await settle();
  assert.equal(game.uploads[0].baseRev, 0);
  assert.deepEqual(game.baseline(), base);
});

test('equal snapshots refresh the baseline even when object key order differs', async () => {
  const reordered = { save: before.save, lang: before.lang, custom: { cards: [], v: 1 }, v: 1 };
  const game = openGame({ cloud: cloudAt(4, reordered) });
  await settle();
  assert.equal(game.badge.dataset.state, 'clean');
  assert.deepEqual(game.baseline(), { ...base, rev: 4 });
  assert.deepEqual(game.uploads, []);
});

test('market-only differences share a baseline and never trigger an automatic upload', async () => {
  const local = withMarket({ slot: '5m#1', offers: ['base:1'] });
  const remote = withMarket({ slot: '5m#2', offers: ['gold:1'] });
  const game = openGame({ local, cloud: cloudAt(1, remote) });
  await settle();
  assert.equal(game.badge.dataset.state, 'clean');
  assert.deepEqual(game.baseline(), base);
  game.edit(remote);
  game.window.dispatchEvent(new Event('pagehide'));
  await settle();
  assert.equal(game.badge.dataset.state, 'clean');
  assert.deepEqual(game.uploads, []);
});

function withMarket(market) {
  return { ...before, save: { ...before.save, market: { goldClaimLevel: 0, baseAt: 0, claimed: [], ...market } } };
}

test('market rewards, cooldowns and claimed shelf positions count as local progress', async () => {
  for (const [local, remote] of [
    [withMarket({ goldClaimLevel: 10 }), withMarket({ goldClaimLevel: 0 })],
    [withMarket({ baseAt: 2000 }), withMarket({ baseAt: 1000 })],
    [withMarket({ slot: '5m#1', claimed: [1] }), withMarket({ slot: '5m#1', claimed: [0] })],
  ]) {
    const game = openGame({ local, cloud: cloudAt(1, remote), baseline: base });
    await settle();
    assert.deepEqual(game.uploads.map(({ data }) => data.save.market), [local.save.market]);
    assert.deepEqual(game.events, []);
  }
});

const legacyBase = { username: base.username, rev: base.rev, hash: base.hash };

for (const [name, rev, local, remote] of [
  ['the same revision has different market claims', 1,
    withMarket({ slot: '5m#1', claimed: [1] }), withMarket({ goldClaimLevel: 10 })],
  ['the remote revision advanced and the local market is at defaults', 2,
    withMarket({}), withMarket({ goldClaimLevel: 10 })],
]) {
  test(`a legacy baseline stays in conflict when ${name}`, async () => {
    const cloud = cloudAt(rev, remote);
    const game = openGame({ local, cloud, baseline: legacyBase });
    await settle();
    assert.equal(game.badge.dataset.state, 'conflict');
    await game.badge.dispatch('click');
    await game.clickCloud('sync');
    assert.match(game.dialog.html, /hb-cloud-conflict/);
    game.fireTimer();
    game.window.dispatchEvent(new Event('pagehide'));
    await settle();
    assert.deepEqual(game.events, []);
    assert.deepEqual(game.uploads, []);
    assert.deepEqual(game.local, local);
    assert.deepEqual(game.cloud, cloud);
    assert.deepEqual(game.baseline(), legacyBase);
  });
}

test('equal snapshots replace a legacy baseline with format 2', async () => {
  const game = openGame({ baseline: legacyBase });
  await settle();
  assert.equal(game.badge.dataset.state, 'clean');
  assert.deepEqual(game.baseline(), base);
  assert.deepEqual(game.uploads, []);
  assert.deepEqual(game.events, []);
});

test('a new shelf still allows cloud-only restore with a format 2 baseline', async () => {
  const oldMarket = { slot: '5m#1', offers: ['base:1'], claimed: [1], goldClaimLevel: 10 };
  const local = withMarket({ slot: '5m#2', offers: ['gold:1'], goldClaimLevel: 10 });
  const remote = { ...after, save: { ...after.save, market: oldMarket } };
  const cloud = cloudAt(2, remote);
  const hash = saveHash('{"custom":{"cards":[],"v":1},"lang":"zh","save":{"keys":["1:20"],"market":{"baseAt":0,"claimed":[1],"goldClaimLevel":10,"slot":"5m#1"}},"v":1}');
  const baseline = { ...base, hash };
  const game = openGame({ local, cloud, baseline, initialMarket: oldMarket });
  await settle();
  assert.deepEqual(game.events, ['backup', 'replace']);
  assert.deepEqual(game.uploads, []);
  assert.equal(game.baseline().rev, 2);
  const edited = { ...local, save: { ...local.save, keys: ['1:20', '3:22'] } };
  const divergent = openGame({ local: edited, cloud, baseline, initialMarket: oldMarket });
  await settle();
  assert.equal(divergent.badge.dataset.state, 'conflict');
  assert.deepEqual(divergent.events, []);
  assert.deepEqual(divergent.uploads, []);
});

test('Sync now pulls cloud progress when only the local market changed', async () => {
  const game = openGame();
  await settle();
  game.edit({ ...before, save: { ...before.save, market: { offers: ['gold:1'] } } });
  game.setCloud(cloudAt(2, after));
  await game.badge.dispatch('click');
  await game.clickCloud('sync');
  assert.deepEqual(game.events, ['backup', 'replace']);
  assert.deepEqual(game.uploads, []);
});

test('a shelf refresh during baseline hashing does not block cloud restoration', async () => {
  let finishDigest;
  const hashing = new Promise(resolve => { finishDigest = resolve; });
  const game = openGame({ cloud: cloudAt(2, after), baseline: base, onDigest: () => hashing });
  await settle();
  game.edit({ ...before, save: { ...before.save, market: { offers: ['gold:1'] } } });
  finishDigest();
  await settle();
  assert.deepEqual(game.events, ['backup', 'replace']);
  assert.deepEqual(game.uploads, []);
});

test('a delayed baseline write cannot replace a newer baseline from another tab', async () => {
  let restartDigest;
  const hashing = new Promise(resolve => { restartDigest = resolve; });
  const slow = openGame({ onDigest: () => hashing });
  await settle();
  const fast = openGame({ cloud: cloudAt(2, before), localStorage: slow.localStorage });
  await settle();
  assert.equal(fast.baseline().rev, 2);
  restartDigest();
  await settle();
  assert.equal(slow.baseline().rev, 2);
});

test('local-only changes upload immediately after a reload against the last known revision', async () => {
  const local = { ...after, save: { ...after.save, market: { offers: ['base:1'] } } };
  const game = openGame({ local, baseline: base });
  await settle();
  assert.equal(game.badge.dataset.state, 'clean');
  assert.deepEqual(game.uploads.map(({ baseRev, data }) => ({ baseRev, data })), [{ baseRev: 1, data: local }]);
  assert.equal(game.baseline().rev, 2);
  assert.equal(game.baseline().hash, saveHash('{"custom":{"cards":[],"v":1},"lang":"zh","save":{"keys":["1:20","2:21"]},"v":1}'));
});

test('cloud-only changes back up and restore the save, then show the update after reload', async () => {
  const cloud = cloudAt(2, after);
  const game = openGame({ cloud, baseline: base });
  await settle();
  assert.deepEqual(game.events, ['backup', 'replace']);
  assert.equal(game.baseline().rev, 2);
  assert.deepEqual(game.uploads, []);
  assert.deepEqual(JSON.parse(game.sessionStorage.getItem(RESTORED)), {
    username: 'player', rev: 2, savedAt: game.localStorage.getItem(SAVED_AT), automatic: true,
  });
  const loaded = { ...after, save: { ...after.save, level: { lv: 1 } } };
  const reloaded = openGame({
    cloud, local: loaded, localStorage: game.localStorage, sessionStorage: game.sessionStorage,
  });
  await settle();
  assert.equal(reloaded.badge.dataset.state, 'clean');
  assert.equal(reloaded.badge.textContent, '已从云端更新');
  assert.equal(reloaded.sessionStorage.getItem(RESTORED), null);
  assert.deepEqual(reloaded.baseline(), {
    username: 'player', rev: 2,
    hash: saveHash('{"custom":{"cards":[],"v":1},"lang":"zh","save":{"keys":["1:20","2:21"],"level":{"lv":1}},"v":1}'),
    format: 2,
  });
  assert.deepEqual(reloaded.events, []);
  assert.deepEqual(reloaded.uploads, []);
});

test('HTTP without SubtleCrypto uses the same baseline and can restore cloud-only changes', async () => {
  const game = openGame({ secure: false });
  await settle();
  assert.deepEqual(game.baseline(), base);
  const reloaded = openGame({ cloud: cloudAt(2, after), baseline: game.baseline(), secure: false });
  await settle();
  assert.deepEqual(reloaded.events, ['backup', 'replace']);
});

test('a local save made after restoration is uploaded on reload even when the restore marker exists', async () => {
  const cloud = cloudAt(2, after);
  const game = openGame({ cloud, baseline: base });
  await settle();
  const local = { ...after, lang: 'en' };
  game.localStorage.setItem(SAVED_AT, '2026-12-04T01:00:00Z');
  const reloaded = openGame({
    cloud, local, localStorage: game.localStorage, sessionStorage: game.sessionStorage,
  });
  await settle();
  assert.deepEqual(reloaded.uploads.map(({ baseRev, data }) => ({ baseRev, data })), [{ baseRev: 2, data: local }]);
  assert.equal(reloaded.baseline().rev, 3);
  assert.deepEqual(reloaded.events, []);
});

test('divergent edits, missing or mismatched baseline, and older cloud data stay in conflict', async () => {
  const remote = { ...before, lang: 'en' };
  const cases = [
    { local: after, cloud: cloudAt(2, remote), baseline: base },
    { cloud: cloudAt(1, remote), baseline: { ...base, rev: 2 } },
    { local: after },
    { local: after, baseline: { ...base, username: 'other-player' } },
  ];
  for (const options of cases) {
    const game = openGame(options);
    await settle();
    assert.equal(game.badge.dataset.state, 'conflict');
    assert.deepEqual(game.events, []);
    assert.deepEqual(game.uploads, []);
    if (options.baseline?.username === 'other-player') assert.equal(game.baseline(), null);
  }
});

test('automatic restore rechecks for local edits after hashing', async () => {
  let restartDigest;
  const hashing = new Promise(resolve => { restartDigest = resolve; });
  const game = openGame({ cloud: cloudAt(2, after), baseline: base, onDigest: () => hashing });
  await settle();
  game.edit({ ...before, lang: 'en' });
  restartDigest();
  await settle();
  assert.equal(game.badge.dataset.state, 'conflict');
  assert.deepEqual(game.events, []);
  assert.deepEqual(game.uploads, []);
  assert.deepEqual(game.baseline(), base);
});

test('an offline tab cannot automatically upload its stale snapshot after another tab saves', async () => {
  const offlineEdit = { ...before, save: { keys: ['1:20', '3:22'] } };
  for (const [cloud, editWhileOffline] of [[cloudAt(2, after), false], [cloudAt(2, after), true], [null, true]]) {
    const stale = openGame({ cloud, baseline: base, online: false, checkStale: true });
    const active = openGame({ baseline: base, localStorage: stale.localStorage, checkStale: true });
    await settle();
    active.edit(after);
    if (cloud) active.window.dispatchEvent(new Event('pagehide'));
    await settle();
    assert.equal(active.baseline().rev, cloud ? 2 : 1);
    if (editWhileOffline) assert.equal(stale.edit(offlineEdit), false);
    stale.reconnect();
    await settle();
    assert.equal(stale.badge.dataset.state, 'stale');
    assert.deepEqual(stale.uploads, []);
    assert.deepEqual(stale.events, []);
  }
});

test('initialized tabs refuse stale uploads from the timer, page hide, and Sync now', async () => {
  const triggers = [
    game => game.fireTimer(),
    game => game.window.dispatchEvent(new Event('pagehide')),
    async game => {
      await game.badge.dispatch('click');
      await game.clickCloud('sync');
    },
  ];
  for (const trigger of triggers) {
    const localStorage = storage([[AUTH, 'test-token'], [STORE, JSON.stringify(before.save)]]);
    const active = openGame({ localStorage, checkStale: true });
    const stale = openGame({ localStorage, checkStale: true });
    await settle();
    assert.equal(active.badge.dataset.state, 'clean');
    assert.equal(stale.badge.dataset.state, 'clean');
    assert.equal(stale.edit({ ...before, lang: 'en' }), true);
    assert.equal(active.edit(after), true);
    assert.equal(stale.edit(before), false);
    await trigger(stale);
    await settle();
    assert.equal(stale.badge.dataset.state, 'stale');
    assert.deepEqual(stale.uploads, []);
    assert.deepEqual(JSON.parse(localStorage.getItem(STORE)).keys, after.save.keys);
    active.window.dispatchEvent(new Event('pagehide'));
    await settle();
    assert.deepEqual(active.uploads[0].data, after);
  }
});

test('English conflict actions name the overwritten save and stale local upload is blocked', async () => {
  const local = { ...after, lang: 'en' };
  const localStorage = storage([[AUTH, 'test-token'], [STORE, JSON.stringify(local.save)], [BASE, JSON.stringify(base)]]);
  const game = openGame({ local, localStorage, baseline: base, cloud: cloudAt(2, before), checkStale: true });
  await settle();
  assert.equal(game.badge.textContent, 'Conflict');
  await game.badge.dispatch('click');
  await game.clickCloud('sync');
  assert.equal(game.dialog.title, 'Choose which save to keep');
  assert.match(game.dialog.html, /Use cloud save \(replaces local save\)/);
  assert.match(game.dialog.html, /Upload local save \(replaces cloud save\)/);
  localStorage.setItem(STORE, JSON.stringify(before.save));
  await game.clickCloud('use-local');
  assert.deepEqual(game.uploads, []);
  assert.match(game.dialog.root.querySelector('.hb-status').textContent, /Refresh this page/);
});

test('account entry, leaderboard and credential errors follow the selected language', async () => {
  for (const [lang, title, board, error] of [
    ['zh', '账号与云同步', '排行榜', '用户名或密码错误。'],
    ['en', 'Account and cloud sync', 'Leaderboard', 'Incorrect username or password.'],
  ]) {
    const game = openGame({ local: { ...before, lang }, localStorage: storage(), loginError: 'INVALID_CREDENTIALS' });
    assert.equal(game.badge.title, title);
    assert.equal(game.trophyEntry.textContent, board);
    await game.badge.dispatch('click');
    assert.equal(game.dialog.title, title);
    await game.dialog.root.querySelector('form').dispatch('submit', { submitter: control() });
    assert.equal(game.dialog.root.querySelector('.hb-status').textContent, error);
    await game.trophyEntry.dispatch('click');
    assert.equal(game.dialog.title, board);
  }
});

test('failed restore leaves the previous baseline and clears the restore marker', async () => {
  const game = openGame({ cloud: cloudAt(2, after), baseline: base, replaceError: new Error('write failed') });
  await settle();
  assert.deepEqual(game.events, ['backup', 'replace']);
  assert.deepEqual(game.baseline(), base);
  assert.equal(game.sessionStorage.getItem(RESTORED), null);
  assert.deepEqual(game.uploads, []);
});

test('restore preview survives timer expiry and reload without advancing cloud revision', async () => {
  const game = openGame();
  await settle();
  await game.badge.dispatch('click');
  game.edit(after);
  const account = game.dialog.root;
  const restore = game.clickCloud('restore');
  await account.querySelector('[data-cloud="sync"]').dispatch('click');
  await restore;
  game.fireTimer();
  game.document.hidden = true;
  game.document.dispatchEvent(new Event('visibilitychange'));
  game.window.dispatchEvent(new Event('pagehide'));
  await settle();
  assert.deepEqual(game.uploads, []);
  await game.clickCloud('use-cloud');
  assert.deepEqual(game.local, before);
  assert.deepEqual(game.events, ['backup', 'replace']);
  const reloaded = openGame({ local: game.local, cloud: game.cloud,
    localStorage: game.localStorage, sessionStorage: game.sessionStorage });
  await settle();
  assert.deepEqual(reloaded.local, before);
  assert.deepEqual(reloaded.uploads, []);
  assert.equal(reloaded.cloud.rev, 1);
});

test('changed cloud revision redisplays both restore and conflict choices before writing', async () => {
  for (const conflict of [false, true]) {
    const game = openGame(conflict ? { local: after, cloud: cloudAt(2, before) } : {});
    await settle();
    await game.badge.dispatch('click');
    await game.clickCloud(conflict ? 'sync' : 'restore');
    const oldPanel = game.dialog.root;
    const newer = { ...before, save: { keys: ['3:22', '4:23', '5:24'] } };
    game.setCloud(cloudAt(3, newer));
    game.window.dispatchEvent(new Event('pagehide'));
    await game.clickCloud('use-cloud');
    assert.deepEqual(game.events, []);
    assert.deepEqual(game.uploads, []);
    assert.notEqual(game.dialog.root, oldPanel);
    assert.match(game.dialog.root.querySelector('.hb-status').textContent, /刚刚更新/);
    assert.match(game.dialog.root.querySelector('#hb-cloud-remote').textContent, /3 张卡/);
    await game.clickCloud('use-cloud');
    assert.deepEqual(game.local, newer);
  }
});

test('a 409 and failed detail read require another confirmation after the conflict preview refreshes', async () => {
  let failNextRead = false;
  const game = openGame({
    local: after, cloud: cloudAt(2, before),
    put(upload, reply) {
      if (upload.baseRev === 2) {
        failNextRead = true;
        return reply(409, { error: { code: 'CONFLICT' } });
      }
      return reply(200, { rev: upload.baseRev + 1, updatedAt });
    },
    get(reply) {
      if (!failNextRead) return;
      failNextRead = false;
      return reply(503, { error: { code: 'UNAVAILABLE' } });
    },
  });
  await settle();
  await game.badge.dispatch('click');
  await game.clickCloud('sync');
  const original = game.dialog.root;
  assert.match(original.querySelector('#hb-cloud-remote').textContent, /1 张卡/);
  const newer = { ...before, save: { keys: ['3:22', '4:23', '5:24'] } };
  game.setCloud(cloudAt(3, newer));

  await game.clickCloud('use-local');
  assert.deepEqual(game.uploads.map(upload => upload.baseRev), [2]);
  assert.equal(game.dialog.root, original);
  assert.ok(original.querySelector('.hb-status').textContent);

  await game.clickCloud('use-local');
  assert.deepEqual(game.uploads.map(upload => upload.baseRev), [2]);
  assert.notEqual(game.dialog.root, original);
  assert.match(game.dialog.root.querySelector('#hb-cloud-remote').textContent, /3 张卡/);
  await original.querySelector('[data-cloud="use-local"]').dispatch('click');
  assert.deepEqual(game.uploads.map(upload => upload.baseRev), [2]);
  assert.equal(game.cloud.rev, 3);

  await game.clickCloud('use-local');
  assert.deepEqual(game.uploads.map(upload => upload.baseRev), [2, 3]);
  assert.deepEqual(game.cloud, cloudAt(4, after));
});

test('closing or backing out of a restore preview reschedules edits made while paused', async () => {
  for (const cancel of [game => game.closeDialog(), game => game.clickCloud('back')]) {
    const game = openGame();
    await settle();
    await game.badge.dispatch('click');
    await game.clickCloud('restore');
    game.edit(after);
    game.fireTimer();
    await settle();
    assert.deepEqual(game.uploads, []);
    await cancel(game);
    game.fireTimer();
    await settle();
    assert.equal(game.uploads.length, 1);
  }
});

test('restore preview waits for an in-flight upload before requesting cloud data', async () => {
  let finish;
  const game = openGame({
    put: (_upload, reply) => new Promise(resolve => { finish = () => resolve(reply(200, { rev: 2, updatedAt })); }),
  });
  await settle();
  game.edit(after);
  game.fireTimer();
  await game.badge.dispatch('click');
  const reads = game.reads;
  const preview = game.clickCloud('restore');
  await settle();
  assert.equal(game.reads, reads);
  finish();
  await preview;
  assert.equal(game.reads, reads + 1);
  assert.match(game.dialog.root.querySelector('#hb-cloud-remote').textContent, /2 张卡/);
});

test('conflict pause permits only the explicitly chosen upload', async () => {
  const game = openGame({ local: after, cloud: cloudAt(2, before) });
  await settle();
  await game.badge.dispatch('click');
  await game.clickCloud('sync');
  game.edit({ ...after, lang: 'en' });
  game.fireTimer();
  game.window.dispatchEvent(new Event('pagehide'));
  await settle();
  assert.deepEqual(game.uploads, []);
  await game.clickCloud('use-local');
  assert.equal(game.uploads.length, 1);
  assert.equal(game.uploads[0].baseRev, 2);
  assert.deepEqual(game.uploads[0].data, game.local);
  assert.equal(game.cloud.rev, 3);
});

test('pagehide flushes dirty saves with keepalive below 60 KB and avoids a duplicate visibility flush', async () => {
  for (const [extra, keepalive] of [['', true], ['x'.repeat(60_000), false]]) {
    const game = openGame();
    await settle();
    game.edit({ ...after, save: { ...after.save, extra } });
    game.window.dispatchEvent(new Event('pagehide'));
    game.document.hidden = true;
    game.document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    assert.equal(game.uploads.length, 1);
    assert.equal(game.uploads[0].keepalive, keepalive);
    assert.equal(game.baseline().rev, 2);
  }
});

test('an upload 409 leaves the old baseline and enters the existing conflict state', async () => {
  const game = openGame({
    local: after, baseline: base, put: (_upload, reply) => reply(409, { error: { code: 'REV_CONFLICT' } }),
  });
  await settle();
  assert.equal(game.badge.dataset.state, 'conflict');
  assert.equal(game.uploads.length, 1);
  assert.deepEqual(game.baseline(), base);
});

test('an edit made during upload stays pending and is excluded from the uploaded baseline', async () => {
  let finishUpload;
  const game = openGame({
    cloud: null,
    put: (_upload, reply) => new Promise(resolve => {
      finishUpload = () => resolve(reply(200, { rev: 1, updatedAt }));
    }),
  });
  await settle();
  game.edit(after);
  finishUpload();
  await settle();
  assert.equal(game.badge.dataset.state, 'pending');
  assert.deepEqual(game.baseline(), base);
});

test('cross-tab logout clears the persisted baseline', async () => {
  const game = openGame({ baseline: base });
  await settle();
  game.localStorage.removeItem(AUTH);
  game.window.dispatchEvent(Object.assign(new Event('storage'), { key: AUTH, newValue: null }));
  assert.equal(game.baseline(), null);
  assert.equal(game.badge.dataset.state, 'guest');
});
