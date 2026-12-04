import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { handle } from '../server/app.js';

const START = Date.parse('2026-12-04T00:00:00Z');
const DAY = 86_400_000;
const PASSWORD = '安全 password!';
const schema = await readFile(new URL('../server/schema.sql', import.meta.url), 'utf8');
let database;
let clock;
let sqlError;

before(async () => {
  database = new PGlite();
  await database.exec(schema);
  await database.exec(schema);
});
beforeEach(async () => {
  clock = START;
  sqlError = null;
  await database.exec('TRUNCATE bcards.users, bcards.rate CASCADE');
});
after(async () => database.close());

async function api(path, { method = 'GET', token, body, media = 'application/json', ip = '203.0.113.1', headers,
  emptyBodyStream = false } = {}) {
  const request = new Request(`https://example.test/api${path}`, {
    method,
    headers: {
      'x-forwarded-for': ip,
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'Content-Type': media }),
      ...headers,
    },
    ...(emptyBodyStream ? {
      body: new ReadableStream({ start: controller => controller.close() }), duplex: 'half',
    } : { body: body === undefined ? undefined : media === 'text/plain' ? body : JSON.stringify(body) }),
  });
  const response = await handle(request, {
    async sql(text, params) {
      try {
        return (await database.query(text, params)).rows;
      } catch (error) {
        sqlError = error;
        throw error;
      }
    },
    now: () => clock,
    random: randomBytes,
  });
  const payload = await response.json();
  return { response, payload };
}

function expectStatus(result, status) {
  assert.equal(result.response.status, status, sqlError?.message ?? JSON.stringify(result.payload));
  return result.payload;
}

async function register(username, options = {}) {
  const { onBoard, ip } = options;
  return expectStatus(await api('/auth/register', {
    method: 'POST', body: { username, password: PASSWORD, onBoard }, ip,
  }), 201);
}

function login(username, password = PASSWORD, ip) {
  return api('/auth/login', { method: 'POST', body: { username, password }, ip });
}

function saveBody(baseRev, { keys = ['123:10'], gifted = [], level = 4, score = 3, stats, custom = {} } = {}) {
  return {
    baseRev,
    data: { v: 1, save: { keys, gifted, level: { lv: level } }, custom, lang: 'zh' },
    stats: stats ?? { cards: keys.length, level, score, ur: 0, ssr: 0, meme: 0 },
  };
}

function upload(token, body, options) {
  return api('/sync', { method: 'PUT', token, body, ...options });
}

test('registers a unique username and only stores salted password and token hashes', async () => {
  const { token, user } = await register('玩家_A');
  assert.deepEqual(user, { username: '玩家_A', displayName: '玩家_A', onBoard: true, createdAt: new Date(START).toISOString() });
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  const { rows: [dbUser] } = await database.query('SELECT username_lc, pass_hash FROM bcards.users');
  assert.equal(dbUser.username_lc, '玩家_a');
  assert.match(dbUser.pass_hash, /^scrypt\$16384\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  const { rows: [session] } = await database.query('SELECT token_hash FROM bcards.sessions');
  assert.equal(session.token_hash, createHash('sha256').update(token).digest('hex'));

  const taken = await api('/auth/register', { method: 'POST', body: { username: '玩家_a', password: PASSWORD } });
  assert.equal(expectStatus(taken, 409).error.code, 'USERNAME_TAKEN');
  const invalid = await api('/auth/register', {
    method: 'POST', body: { username: "abc' OR '1'='1", password: PASSWORD },
  });
  assert.equal(expectStatus(invalid, 400).error.code, 'INVALID_USERNAME');

  const success = expectStatus(await login('玩家_A'), 200);
  assert.equal(success.user.username, '玩家_A');
  assert.notEqual(success.token, token);
  const wrong = expectStatus(await login('玩家_a', 'wrong password'), 401);
  const noAccount = expectStatus(await login('other_name'), 401);
  assert.deepEqual(wrong, noAccount);
  assert.equal(wrong.error.message, '用户名或密码错误');
});

test('slides sessions after one day, expires them at 90 days and revokes only the current login', async () => {
  const { token } = await register('session_test');
  const currentSession = async () => {
    const { rows: [row] } = await database.query('SELECT expires_at, last_seen FROM bcards.sessions');
    return [new Date(row.expires_at).getTime(), new Date(row.last_seen).getTime()];
  };
  const expiry = START + 90 * DAY;
  clock = START + DAY;
  expectStatus(await api('/me', { token }), 200);
  assert.deepEqual(await currentSession(), [expiry, START]);
  clock += 1_000;
  expectStatus(await api('/me', { token }), 200);
  assert.deepEqual(await currentSession(), [clock + 90 * DAY, clock]);
  clock += 90 * DAY;
  expectStatus(await api('/me', { token }), 401);

  const { token: otherToken } = expectStatus(await login('session_test'), 200);
  const { token: logoutToken } = expectStatus(await login('session_test'), 200);
  expectStatus(await api('/auth/logout', { method: 'POST', token: logoutToken, emptyBodyStream: true }), 200);
  expectStatus(await api('/me', { token: logoutToken }), 401);
  expectStatus(await api('/me', { token: otherToken }), 200);
});

test('checks revisions and saves opaque JSON with byte and media limits', async () => {
  const { token } = await register('cloud_test');
  assert.equal(expectStatus(await api('/me', { token }), 200).save, null);
  assert.equal(expectStatus(await api('/sync', { token }), 404).error.code, 'NO_SAVE');
  const original = saveBody(0, { custom: { '自制': '\u0000🎨' } });
  const first = expectStatus(await upload(token, original), 200);
  assert.equal(first.rev, 1);
  const loaded = expectStatus(await api('/sync', { token }), 200);
  assert.deepEqual(loaded, { rev: first.rev, updatedAt: first.updatedAt, data: original.data });
  assert.equal(expectStatus(await api('/me', { token }), 200).save.bytes, Buffer.byteLength(JSON.stringify(original.data)));
  const next = saveBody(1, { level: 7, keys: ['123:10', '456:20'] });
  clock += 500;
  const second = expectStatus(await upload(token, next), 200);
  assert.equal(second.rev, 2);
  const latest = expectStatus(await upload(token, original), 409);
  assert.deepEqual(latest.summary, { cards: 2, level: 7, updatedAt: second.updatedAt });
  assert.equal(latest.rev, 2);
  assert.equal(latest.updatedAt, second.updatedAt);

  const tooLarge = saveBody(2, { custom: { image: '編'.repeat(720_000) } });
  assert.equal(expectStatus(await upload(token, tooLarge), 413).error.code, 'SAVE_TOO_LARGE');
  const tooMuchBody = saveBody(2, { custom: { image: '編'.repeat(890_000) } });
  assert.equal(expectStatus(await upload(token, tooMuchBody), 413).error.code, 'BODY_TOO_LARGE');
  assert.equal(expectStatus(await upload(token, next, { headers: { 'Content-Length': '3000000' } }), 413).error.code, 'BODY_TOO_LARGE');
  expectStatus(await upload(token, 'not JSON', { media: 'text/plain' }), 415);
  assert.deepEqual(expectStatus(await api('/sync', { token }), 200).data, next.data);
});

test('keeps the first upload and later save CAS atomic with the leaderboard update', async t => {
  const { token } = await register('concurrency_test');
  for (const baseRev of [0, 1]) {
    const first = saveBody(baseRev, { level: 2, score: 5 });
    const second = saveBody(baseRev, { level: 6, score: 11 });
    const results = await Promise.all([upload(token, first), upload(token, second)]);
    assert.deepEqual(results.map(result => result.response.status).sort(), [200, 409]);
    const winner = results[0].response.status === 200 ? first : second;
    const loser = results.find(result => result.response.status === 409);
    assert.equal(loser.payload.rev, baseRev + 1);
    assert.equal(loser.payload.summary.level, winner.data.save.level.lv);
    const current = expectStatus(await api('/sync', { token }), 200);
    assert.equal(current.rev, baseRev + 1);
    assert.deepEqual(current.data, winner.data);
    assert.equal(expectStatus(await api('/leaderboard'), 200).entries[0].value, winner.stats.score);
  }
  await database.exec('ALTER TABLE bcards.board ADD CONSTRAINT prevent_test_score CHECK (score <> 145)');
  t.after(() => database.exec('ALTER TABLE bcards.board DROP CONSTRAINT prevent_test_score'));
  expectStatus(await upload(token, saveBody(2, { score: 145 })), 500);
  assert.equal(sqlError.code, '23514');
  assert.equal(expectStatus(await api('/sync', { token }), 200).rev, 2);
});

test('ranks visible players by value and time, preserving established ties on identical stats', async () => {
  const alice = await register('alice');
  const bob = await register('bob');
  const hidden = await register('hidden', { onBoard: false });
  expectStatus(await upload(alice.token, saveBody(0, { score: 30 })), 200);
  clock += 1_000;
  expectStatus(await upload(bob.token, saveBody(0, { score: 30 })), 200);
  clock += 1_000;
  expectStatus(await upload(hidden.token, saveBody(0, { score: 100 })), 200);
  expectStatus(await upload(alice.token, saveBody(1, { score: 30 })), 200);
  const preview = expectStatus(await api('/leaderboard?limit=1', { token: bob.token }), 200);
  assert.deepEqual(preview.entries.map(entry => entry.name), ['alice']);
  assert.deepEqual(preview.me, { rank: 2, value: 30 });
  assert.equal(expectStatus(await api('/leaderboard', { token: hidden.token }), 200).me, null);

  const profile = expectStatus(await api('/me', {
    method: 'PATCH', token: alice.token, body: { onBoard: false, displayName: '新名字' },
  }), 200);
  assert.equal(profile.user.displayName, '新名字');
  assert.equal(profile.user.onBoard, false);
  assert.equal(profile.save.rev, 2);
  assert.equal(expectStatus(await api('/leaderboard?board=level'), 200).entries[0].name, 'bob');
  expectStatus(await api('/me', { method: 'PATCH', token: alice.token, body: { onBoard: true } }), 200);
  assert.equal(expectStatus(await api('/leaderboard?board=cards'), 200).entries[0].name, '新名字');

  const badStats = saveBody(2, {
    keys: ['123:10', '456:20', '100000100001:20'], gifted: ['456:20'],
    stats: { cards: 2, level: 4, score: 50, ur: 0, ssr: 0, meme: 0 },
  });
  assert.equal(expectStatus(await upload(alice.token, badStats), 200).boardRejected, true);
  assert.equal(expectStatus(await api('/sync', { token: alice.token }), 200).rev, 3);
  assert.equal(expectStatus(await api('/leaderboard', { token: alice.token }), 200).me.value, 30);
});

test('checks unique eligible meme characters and card counts without rejecting progress', async () => {
  const { token } = await register('meme_test');
  const [{ id: meme }, { id: giftedMeme }] = JSON.parse(await readFile(new URL('../../data/memes.json', import.meta.url), 'utf8'));
  const board = () => api('/leaderboard?board=meme', { token });
  const empty = saveBody(0, { keys: [], stats: { cards: 0, level: 4, score: 0, ur: 0, ssr: 0, meme: 1 } });
  const rejected = expectStatus(await upload(token, empty), 200);
  assert.equal(rejected.boardRejected, true);
  assert.deepEqual(expectStatus(await api('/sync', { token }), 200).data, empty.data);
  assert.deepEqual(expectStatus(await board(), 200).entries, []);

  const eligible = saveBody(1, {
    keys: [`${meme}:240`, `${meme}:264`, `${meme}:288`, `${giftedMeme}:240`, '123:10', '100000100001:240'],
    gifted: [`${meme}:288`, `${giftedMeme}:240`],
    stats: { cards: 3, level: 4, score: 5, ur: 0, ssr: 0, meme: 1 },
  });
  assert.equal(expectStatus(await upload(token, eligible), 200).boardRejected, undefined);
  const before = expectStatus(await board(), 200);
  assert.deepEqual(before.me, { rank: 1, value: 1 });
  assert.equal(before.entries[0].cards, 3);

  const wrongMeme = { ...eligible, baseRev: 2, stats: { ...eligible.stats, meme: 2 } };
  assert.equal(expectStatus(await upload(token, wrongMeme), 200).boardRejected, true);
  const wrongCards = saveBody(3, {
    keys: [...eligible.data.save.keys, '321:10'],
    gifted: eligible.data.save.gifted,
    stats: eligible.stats,
  });
  clock += 1_000;
  assert.equal(expectStatus(await upload(token, wrongCards), 200).boardRejected, true);
  const latest = expectStatus(await api('/sync', { token }), 200);
  assert.equal(latest.rev, 4);
  assert.deepEqual(latest.data, wrongCards.data);
  assert.deepEqual(expectStatus(await board(), 200), before);
});

test('uses atomic, fixed rate windows for registration, login and uploads', async () => {
  const attempts = await Promise.all(Array.from({ length: 6 }, (_, index) => api('/auth/register', {
    method: 'POST', ip: `203.0.113.5, 198.51.100.${index}`,
    body: { username: `Rate${index}`, password: PASSWORD },
  })));
  assert.deepEqual(attempts.map(result => result.response.status).sort(), [201, 201, 201, 201, 201, 429]);
  assert.equal(attempts.find(result => result.response.status === 429).response.headers.get('Retry-After'), '3600');
  const username = attempts.find(result => result.response.status === 201).payload.user.username;
  for (let i = 0; i < 10; i++) expectStatus(await login(username.toUpperCase(), 'wrong password'), 401);
  expectStatus(await login(username), 429);
  expectStatus(await login(username, PASSWORD, '203.0.113.2'), 200);
  clock += 10 * 60_000;
  const { token } = expectStatus(await login(username), 200);
  for (let baseRev = 0; baseRev < 12; baseRev++) expectStatus(await upload(token, saveBody(baseRev)), 200);
  expectStatus(await upload(token, saveBody(12)), 429);
  clock += 60_000;
  expectStatus(await upload(token, saveBody(12)), 200);
});

test('limits each login IP before creating buckets for new usernames', async () => {
  const ip = '203.0.113.10';
  for (let i = 0; i < 30; i++) {
    expectStatus(await login(`user_${i}`, 'short', `${ip}, 198.51.100.${i}`), 401);
  }
  const blocked = await login('user_30', 'short', ip);
  assert.equal(expectStatus(blocked, 429).error.code, 'RATE_LIMITED');
  assert.equal(blocked.response.headers.get('Retry-After'), '600');
  const { rows: [{ total }] } = await database.query('SELECT count(*) AS total FROM bcards.rate');
  assert.equal(Number(total), 31);
  expectStatus(await login('user_30', 'short', '203.0.113.11'), 401);
  clock += 10 * 60_000;
  expectStatus(await login('user_30', 'short', ip), 401);
});

test('sweeps expired rate buckets in bounded batches while keeping active windows', async t => {
  const attempt = () => api('/auth/register', { method: 'POST', body: { username: '?' } });
  for (let i = 0; i < 5; i++) expectStatus(await attempt(), 400);
  const expires = START + 10 * 60_000;
  await database.query(`INSERT INTO bcards.rate (bucket, count, reset_at)
    SELECT 'expired-' || i, 1, $1 FROM generate_series(1, 501) AS seed(i)`, [new Date(expires).toISOString()]);
  const oldBuckets = async () => {
    const { rows: [{ total }] } = await database.query("SELECT count(*) AS total FROM bcards.rate WHERE bucket LIKE 'expired-%'");
    return Number(total);
  };
  t.mock.method(Math, 'random', () => 0);

  clock = expires - 1;
  expectStatus(await attempt(), 429);
  assert.equal(await oldBuckets(), 501);
  clock = expires;
  const blocked = await attempt();
  expectStatus(blocked, 429);
  assert.equal(blocked.response.headers.get('Retry-After'), '3000');
  assert.equal(await oldBuckets(), 1);
  expectStatus(await login('someone', 'short', '203.0.113.12'), 401);
  assert.equal(await oldBuckets(), 0);
  expectStatus(await attempt(), 429);
});

test('requires the current password for deletion and cascades all account-owned records', async () => {
  const { token } = await register('remove_me');
  const second = expectStatus(await login('remove_me'), 200);
  expectStatus(await upload(token, saveBody(0)), 200);
  expectStatus(await api('/me', { method: 'DELETE', token, body: { password: 'wrong password' } }), 403);
  expectStatus(await api('/me', { token }), 200);
  expectStatus(await api('/me', { method: 'DELETE', token, body: { password: PASSWORD } }), 200);
  expectStatus(await api('/me', { token }), 401);
  expectStatus(await api('/me', { token: second.token }), 401);
  assert.deepEqual(expectStatus(await api('/leaderboard'), 200).entries, []);
  const { rows: [records] } = await database.query(`SELECT
    (SELECT count(*) FROM bcards.users) AS users,
    (SELECT count(*) FROM bcards.sessions) AS sessions,
    (SELECT count(*) FROM bcards.saves) AS saves,
    (SELECT count(*) FROM bcards.board) AS board,
    (SELECT count(*) FROM bcards.rate WHERE user_id IS NOT NULL) AS rates`);
  assert.deepEqual(Object.values(records).map(Number), [0, 0, 0, 0, 0]);
});

test('validates unique eligible ACG characters and ranks the acg leaderboard', async () => {
  const { token } = await register('acg_test');
  const [{ id: acgA }, { id: acgGift }] = JSON.parse(await readFile(new URL('../../data/acg.json', import.meta.url), 'utf8'));
  const board = () => api('/leaderboard?board=acg', { token });
  const bad = saveBody(0, { keys: [], stats: { cards: 0, level: 4, score: 0, ur: 0, ssr: 0, meme: 0, acg: 1 } });
  assert.equal(expectStatus(await upload(token, bad), 200).boardRejected, true);
  assert.deepEqual(expectStatus(await board(), 200).entries, []);

  const good = saveBody(1, {
    keys: [`${acgA}:240`, `${acgA}:264`, `${acgGift}:240`, '123:10'],
    gifted: [`${acgGift}:240`],
    stats: { cards: 3, level: 4, score: 205, ur: 2, ssr: 0, meme: 0, acg: 1 },
  });
  assert.equal(expectStatus(await upload(token, good), 200).boardRejected, undefined);
  const ranked = expectStatus(await board(), 200);
  assert.deepEqual(ranked.me, { rank: 1, value: 1 });
  assert.equal(ranked.entries[0].value, 1);
});

test('changes password, revokes other sessions, and supports logout-others', async () => {
  const { token: mainToken } = await register('pw_user');
  const { token: other1 } = expectStatus(await login('pw_user'), 200);
  const { token: other2 } = expectStatus(await login('pw_user'), 200);

  const kicked = expectStatus(await api('/auth/logout-others', { method: 'POST', token: mainToken }), 200);
  assert.equal(kicked.revoked, 2);
  expectStatus(await api('/me', { token: mainToken }), 200);
  expectStatus(await api('/me', { token: other1 }), 401);
  expectStatus(await api('/me', { token: other2 }), 401);

  const { token: other3 } = expectStatus(await login('pw_user'), 200);
  expectStatus(await api('/auth/password', {
    method: 'POST', token: mainToken, body: { currentPassword: 'wrong password', newPassword: 'new-password-123' },
  }), 403);
  expectStatus(await api('/auth/password', {
    method: 'POST', token: mainToken, body: { currentPassword: PASSWORD, newPassword: PASSWORD },
  }), 400);
  const changed = expectStatus(await api('/auth/password', {
    method: 'POST', token: mainToken, body: { currentPassword: PASSWORD, newPassword: 'new-password-123' },
  }), 200);
  assert.equal(changed.revoked, 1);
  expectStatus(await api('/me', { token: mainToken }), 200);
  expectStatus(await api('/me', { token: other3 }), 401);
  expectStatus(await login('pw_user', PASSWORD), 401);
  expectStatus(await login('pw_user', 'new-password-123'), 200);
});
