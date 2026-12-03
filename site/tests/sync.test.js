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
const before = { v: 1, save: { keys: ['1:20'] }, custom: { v: 1, cards: [] }, lang: 'zh' };
const after = { ...before, save: { keys: ['1:20', '2:21'] } };
const updatedAt = '2026-12-04T00:00:00Z';
const cloudAt = (rev, data) => ({ rev, data, updatedAt });
const saveHash = name => createHash('sha256').update(JSON.stringify({ name, image: null })).digest('hex');
const beforeHash = saveHash('{"custom":{"cards":[],"v":1},"lang":"zh","save":{"keys":["1:20"]},"v":1}');
const base = { username: 'player', rev: 1, hash: beforeHash };

function storage(entries) {
  const values = new Map(entries);
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

function openGame({
  local = before, cloud = cloudAt(1, before), baseline, username = 'Player',
  localStorage = storage([[AUTH, 'test-token'], [BASE, JSON.stringify(baseline) ?? null]]),
  sessionStorage = storage(), put, onDigest, replaceError, online = true, secure = true,
} = {}) {
  const document = new EventTarget();
  const window = new EventTarget();
  const badge = { dataset: {}, setAttribute() {}, addEventListener() {} };
  let saveChanged;
  const uploads = [];
  const events = [];
  document.hidden = false;
  document.createElement = () => badge;
  document.querySelector = selector => ['.topbar .tools', '#trophyTitle'].includes(selector)
    ? { append() {} } : null;
  const reply = (status, data) => ({ status, ok: status < 400, json: async () => data });
  const ctx = {
    window, document, location: { protocol: secure ? 'https:' : 'http:' }, navigator: { onLine: online },
    TextEncoder, AbortSignal, clearTimeout() {}, setTimeout() { return 1; },
    crypto: secure ? { subtle: { async digest(algorithm, bytes) {
      assert.equal(algorithm, 'SHA-256');
      await onDigest?.();
      return createHash('sha256').update(bytes).digest();
    } } } : undefined,
    async fetch(path, options) {
      if (path === '/api/me') return reply(200, { user: { username } });
      assert.equal(path, '/api/sync');
      if (options.method === 'PUT') {
        const upload = { ...JSON.parse(options.body), keepalive: options.keepalive };
        uploads.push(upload);
        return put ? put(upload, reply) : reply(200, { rev: upload.baseRev + 1, updatedAt });
      }
      return cloud ? reply(200, cloud) : reply(404, { error: { code: 'NO_SAVE' } });
    },
  };
  Object.assign(window, {
    localStorage, sessionStorage,
    HB: {
      getSave: () => local.save, custom: { snapshot: () => local.custom }, language: () => local.lang,
      stats: () => ({}), onSave: callback => { saveChanged = callback; },
      exportBackup() { events.push('backup'); },
      replaceSave(save, { custom, language }) {
        events.push('replace');
        assert.deepEqual({ v: 1, save, custom, lang: language }, cloud.data);
        if (replaceError) throw replaceError;
        saveChanged();
      },
    },
  });
  runInNewContext(customCore + '\nwindow.HBCustomCore = HBCustomCore;\n' + source, ctx);
  return {
    badge, document, window, localStorage, sessionStorage, uploads, events,
    baseline: () => JSON.parse(localStorage.getItem(BASE)),
    edit(data) { local = data; saveChanged(); },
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
  const game = openGame({ local: after, baseline: base });
  await settle();
  assert.equal(game.badge.dataset.state, 'clean');
  assert.deepEqual(game.uploads.map(({ baseRev, data }) => ({ baseRev, data })), [{ baseRev: 1, data: after }]);
  assert.equal(game.baseline().rev, 2);
  assert.notEqual(game.baseline().hash, base.hash);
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
    const stale = openGame({ cloud, baseline: base, online: false });
    const active = openGame({ baseline: base, localStorage: stale.localStorage });
    await settle();
    active.edit(after);
    if (cloud) active.window.dispatchEvent(new Event('pagehide'));
    await settle();
    assert.equal(active.baseline().rev, cloud ? 2 : 1);
    if (editWhileOffline) stale.edit(offlineEdit);
    stale.reconnect();
    await settle();
    assert.equal(stale.badge.dataset.state, 'conflict');
    assert.deepEqual(stale.uploads, []);
    assert.deepEqual(stale.events, []);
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
