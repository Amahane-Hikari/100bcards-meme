import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const origin = 'https://game.example';
const index = origin + '/index.html';
const script = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

function worker(fetch) {
  const listeners = {};
  const entries = new Map();
  const timer = { callback: null };
  const removed = [];
  let claimed = false;
  const cache = {
    addAll: async requests => {
      const loaded = await Promise.all(requests.map(async request => [request.url, await fetch(request)]));
      for (const [url, response] of loaded) {
        assert.ok(response.ok);
        entries.set(url, response);
      }
    },
    match: async key => entries.get(key.url ?? key)?.clone(),
    put: async (key, response) => entries.set(key.url ?? key, response),
  };
  runInNewContext(script, {
    URL, Request, Response, AbortController, fetch,
    self: {
      registration: { scope: origin + '/' },
      clients: { claim: async () => { claimed = true; } },
      addEventListener: (type, listener) => { listeners[type] = listener; },
    },
    caches: {
      open: async () => cache,
      keys: async () => ['100bcards-meme-v0', '100bcards-meme-v1', 'different-app'],
      delete: async name => removed.push(name),
    },
    setTimeout(callback, delay) {
      assert.equal(delay, 3000);
      timer.callback = callback;
      return 1;
    },
    clearTimeout() { timer.callback = null; },
  });
  function event(type, request) {
    const result = {};
    listeners[type]({
      request,
      waitUntil: promise => { result.done = promise; },
      respondWith: promise => { result.response = promise; },
    });
    return result;
  }
  const request = (path, mode = 'same-origin', method = 'GET') =>
    event('fetch', { url: new URL(path, origin).href, mode, method });
  return { event, request, entries, timer, removed, get claimed() { return claimed; } };
}

test('preloads the offline shell and removes only old game caches on activation', async () => {
  const app = worker(async request => new Response(request.url));
  await app.event('install').done;
  assert.deepEqual([...app.entries.keys()].map(url => new URL(url).pathname), [
    '/index.html', '/manifest.webmanifest', '/icons/card.svg', '/icons/card-192.png', '/icons/card-512.png',
  ]);
  await app.event('activate').done;
  assert.deepEqual(app.removed, ['100bcards-meme-v0']);
  assert.ok(app.claimed);
});

test('serves pages network-first, refreshes the offline shell and falls back at 3 seconds', async () => {
  let slow = false;
  const app = worker(async (_request, { signal }) => {
    if (!slow) return new Response('fresh');
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  });
  app.entries.set(index, new Response('old'));
  const live = app.request('/?mode=test', 'navigate');
  assert.equal(await (await live.response).text(), 'fresh');
  await live.done;
  assert.equal(await app.entries.get(index).clone().text(), 'fresh');
  slow = true;
  const offline = app.request('/index.html');
  app.timer.callback();
  assert.equal(await (await offline.response).text(), 'fresh');
  await offline.done;
  assert.equal(app.timer.callback, null);
});

test('serves stale assets immediately and leaves API requests to the browser', async () => {
  let finish;
  let calls = 0;
  const app = worker(() => {
    calls++;
    return new Promise(resolve => { finish = resolve; });
  });
  const asset = origin + '/ext/sync.js';
  app.entries.set(asset, new Response('stale'));
  const stale = app.request(asset);
  assert.equal(await (await stale.response).text(), 'stale');
  finish(new Response('updated'));
  await stale.done;
  assert.equal(await app.entries.get(asset).text(), 'updated');
  assert.deepEqual(app.request('/api/me', 'navigate'), {});
  assert.deepEqual(app.request('/ap%69%2fme', 'navigate'), {});
  assert.deepEqual(app.request('/api/sync', 'same-origin', 'POST'), {});
  assert.deepEqual(app.request('https://other.example/index.html', 'navigate'), {});
  assert.equal(calls, 1);
});
