import { createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ApiError, unauthorized } from './http.js';

export const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SESSION_LENGTH = 90 * DAY;
const LOGIN_WINDOW = 10 * MINUTE;
const USERNAME = /^[A-Za-z0-9_\p{Script=Han}]{2,20}$/u;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 };
const SCRYPT_PREFIX = 'scrypt$16384$8$1';
const deriveSecret = promisify(scrypt);
const DUMMY_PASSWORD = `${SCRYPT_PREFIX}$${Buffer.alloc(16).toString('hex')}$${Buffer.alloc(64).toString('hex')}`;

export const iso = time => new Date(time).toISOString();
const digest = value => createHash('sha256').update(value).digest('hex');

function isPassword(value) {
  if (typeof value !== 'string' || value.length > 256 || !value.isWellFormed()) return false;
  const length = [...value].length;
  return length >= 8 && length <= 128;
}

async function hashPassword(password, random) {
  const salt = Buffer.from(random(16));
  const result = await deriveSecret(password, salt, 64, SCRYPT_OPTIONS);
  return `${SCRYPT_PREFIX}$${salt.toString('hex')}$${result.toString('hex')}`;
}

async function matchesPassword(password, stored) {
  const fields = (stored ?? DUMMY_PASSWORD).split('$');
  const [salt, hash] = fields.slice(4);
  if (fields.slice(0, 4).join('$') !== SCRYPT_PREFIX ||
      !/^[\da-f]{32}$/.test(salt) || !/^[\da-f]{128}$/.test(hash)) return false;
  const result = await deriveSecret(password, Buffer.from(salt, 'hex'), 64, SCRYPT_OPTIONS);
  return timingSafeEqual(Buffer.from(hash, 'hex'), result);
}

function ipAddress(request) {
  return request.headers.get('x-forwarded-for')?.split(',', 1)[0].trim() || 'unknown';
}

export async function rateLimit(sql, now, key, limit, windowMs, userId = null) {
  const resetAt = (Math.floor(now / windowMs) + 1) * windowMs;
  const at = iso(now);
  const rows = await sql(`
    INSERT INTO bcards.rate (bucket, count, reset_at, user_id)
    VALUES ($1, 1, $3, $5)
    ON CONFLICT (bucket) DO UPDATE SET
      count = CASE WHEN bcards.rate.reset_at <= $2 THEN 1 ELSE bcards.rate.count + 1 END,
      reset_at = GREATEST(bcards.rate.reset_at, EXCLUDED.reset_at)
    WHERE bcards.rate.reset_at <= $2 OR bcards.rate.count < $4
    RETURNING bucket`, [digest(key), at, iso(resetAt), limit, userId]);
  // Sweep separately so concurrent upserts cannot hold bucket locks during cleanup.
  if (Math.random() < 1 / 50) {
    await sql(`DELETE FROM bcards.rate WHERE bucket IN (
      SELECT bucket FROM bcards.rate WHERE reset_at <= $1
      ORDER BY reset_at LIMIT 500 FOR UPDATE SKIP LOCKED
    )`, [at]);
  }
  if (rows.length === 0) {
    throw new ApiError(429, 'RATE_LIMITED', '操作太频繁，请稍后再试。', {
      'Retry-After': String(Math.ceil((resetAt - now) / 1000)),
    });
  }
}

export function publicUser(row) {
  return {
    username: row.username,
    displayName: row.display_name ?? row.username,
    onBoard: row.on_board,
    createdAt: iso(row.created_at),
  };
}

function makeToken(random) {
  const token = Buffer.from(random(32)).toString('base64url');
  return { token, tokenHash: digest(token) };
}

export async function register(request, body, { sql, now, random }) {
  await rateLimit(sql, now, `register:${ipAddress(request)}`, 5, 60 * MINUTE);
  const { username, password, onBoard = true } = body;
  if (typeof username !== 'string' || !USERNAME.test(username)) {
    throw new ApiError(400, 'INVALID_USERNAME', '用户名须为 2–20 个汉字、英文字母、数字或下划线。');
  }
  if (!isPassword(password)) {
    throw new ApiError(400, 'INVALID_PASSWORD', '密码长度须为 8–128 个字符。');
  }
  if (typeof onBoard !== 'boolean') {
    throw new ApiError(400, 'INVALID_PROFILE', '排行榜设置须为布尔值。');
  }

  const id = Buffer.from(random(16)).toString('hex');
  const passHash = await hashPassword(password, random);
  const { token, tokenHash } = makeToken(random);
  const [user] = await sql(`
    WITH created AS (
      INSERT INTO bcards.users (id, username, username_lc, pass_hash, created_at, on_board)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (username_lc) DO NOTHING
      RETURNING id, username, display_name, on_board, created_at
    ), session AS (
      INSERT INTO bcards.sessions (token_hash, user_id, created_at, expires_at, last_seen)
      SELECT $7, id, created_at, $8, created_at FROM created
    )
    SELECT * FROM created`, [id, username, username.toLowerCase(), passHash, iso(now), onBoard,
    tokenHash, iso(now + SESSION_LENGTH)]);
  if (!user) throw new ApiError(409, 'USERNAME_TAKEN', '该用户名已被使用。');
  return { token, user: publicUser(user) };
}

export async function login(request, body, { sql, now, random }) {
  const { username, password } = body;
  const ip = ipAddress(request);
  await rateLimit(sql, now, `login-ip:${ip}`, 30, LOGIN_WINDOW);
  const usernameKey = typeof username === 'string' && USERNAME.test(username) ? username.toLowerCase() : '';
  await rateLimit(sql, now, `login:${JSON.stringify([ip, usernameKey])}`, 10, LOGIN_WINDOW);
  const invalid = new ApiError(401, 'INVALID_CREDENTIALS', '用户名或密码错误');
  if (!usernameKey || !isPassword(password)) throw invalid;
  const [user] = await sql(`
    SELECT id, username, display_name, on_board, created_at, pass_hash
    FROM bcards.users WHERE username_lc = $1`, [usernameKey]);
  if (!await matchesPassword(password, user?.pass_hash) || !user) throw invalid;

  const { token, tokenHash } = makeToken(random);
  const rows = await sql(`
    INSERT INTO bcards.sessions (token_hash, user_id, created_at, expires_at, last_seen)
    SELECT $1, id, $3, $4, $3 FROM bcards.users WHERE id = $2 FOR KEY SHARE
    RETURNING token_hash`, [tokenHash, user.id, iso(now), iso(now + SESSION_LENGTH)]);
  if (rows.length === 0) throw invalid;
  return { token, user: publicUser(user) };
}

export async function authenticate(request, { sql, now }, optional = false) {
  const authorization = request.headers.get('Authorization');
  if (optional && !authorization) return null;
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization ?? '');
  if (!match) throw unauthorized();

  const tokenHash = digest(match[1]);
  const [entry] = await sql(`
    SELECT user_id, last_seen FROM bcards.sessions
    WHERE token_hash = $1 AND expires_at > $2`, [tokenHash, iso(now)]);
  if (!entry) throw unauthorized();
  const olderThan = now - DAY;
  if (new Date(entry.last_seen).getTime() < olderThan) {
    await sql(`
      UPDATE bcards.sessions SET last_seen = $2, expires_at = $3
      WHERE token_hash = $1 AND expires_at > $2 AND last_seen < $4`,
    [tokenHash, iso(now), iso(now + SESSION_LENGTH), iso(olderThan)]);
  }
  return { userId: entry.user_id, tokenHash };
}

function profile(row) {
  if (!row) throw unauthorized();
  return {
    user: publicUser(row),
    save: row.rev === null ? null : { rev: row.rev, updatedAt: iso(row.updated_at), bytes: row.bytes },
  };
}

export async function readProfile(sql, userId) {
  const [row] = await sql(`
    SELECT u.username, u.display_name, u.on_board, u.created_at, s.rev, s.bytes, s.updated_at
    FROM bcards.users u LEFT JOIN bcards.saves s ON s.user_id = u.id WHERE u.id = $1`, [userId]);
  return profile(row);
}

export async function updateProfile(sql, userId, { onBoard, displayName }) {
  if (onBoard !== undefined && typeof onBoard !== 'boolean') {
    throw new ApiError(400, 'INVALID_PROFILE', '排行榜设置须为布尔值。');
  }
  if (displayName !== undefined && displayName !== null) {
    if (typeof displayName !== 'string' || !displayName.isWellFormed() || /\p{Cc}/u.test(displayName)) {
      throw new ApiError(400, 'INVALID_PROFILE', '昵称须为 1–40 个可显示字符。');
    }
    displayName = displayName.trim();
    if (!displayName || [...displayName].length > 40) {
      throw new ApiError(400, 'INVALID_PROFILE', '昵称须为 1–40 个可显示字符。');
    }
  }
  if (onBoard === undefined && displayName === undefined) return readProfile(sql, userId);
  const [row] = await sql(`
    WITH updated AS (
      UPDATE bcards.users SET on_board = COALESCE($2, on_board),
        display_name = CASE WHEN $3::boolean THEN $4::text ELSE display_name END
      WHERE id = $1 RETURNING id, username, display_name, on_board, created_at
    )
    SELECT u.username, u.display_name, u.on_board, u.created_at, s.rev, s.bytes, s.updated_at
    FROM updated u LEFT JOIN bcards.saves s ON s.user_id = u.id`,
  [userId, onBoard ?? null, displayName !== undefined, displayName ?? null]);
  return profile(row);
}

export async function deleteAccount(sql, userId, { password }) {
  const [user] = await sql('SELECT pass_hash FROM bcards.users WHERE id = $1', [userId]);
  if (!user) throw unauthorized();
  if (!isPassword(password) || !await matchesPassword(password, user.pass_hash)) {
    throw new ApiError(403, 'INVALID_PASSWORD', '密码错误，无法注销账号。');
  }
  await sql('DELETE FROM bcards.users WHERE id = $1', [userId]);
  return { ok: true };
}

export async function changePassword({ sql, now, random }, userId, tokenHash, { currentPassword, newPassword }) {
  await rateLimit(sql, now, `password:${userId}`, 5, LOGIN_WINDOW, userId);
  if (!isPassword(newPassword)) {
    throw new ApiError(400, 'INVALID_PASSWORD', '新密码长度须为 8–128 个字符。');
  }
  const [user] = await sql('SELECT pass_hash FROM bcards.users WHERE id = $1', [userId]);
  if (!user) throw unauthorized();
  if (!isPassword(currentPassword) || !await matchesPassword(currentPassword, user.pass_hash)) {
    throw new ApiError(403, 'INVALID_CURRENT_PASSWORD', '当前密码错误。');
  }
  if (currentPassword === newPassword) {
    throw new ApiError(400, 'SAME_PASSWORD', '新密码不能与当前密码相同。');
  }
  const nextHash = await hashPassword(newPassword, random);
  const [updated] = await sql(`
    WITH changed AS (
      UPDATE bcards.users SET pass_hash = $2 WHERE id = $1 RETURNING id
    ), revoked AS (
      DELETE FROM bcards.sessions
      WHERE user_id IN (SELECT id FROM changed) AND token_hash <> $3
      RETURNING token_hash
    )
    SELECT (SELECT COUNT(*)::integer FROM changed) AS ok,
           (SELECT COUNT(*)::integer FROM revoked) AS revoked`,
  [userId, nextHash, tokenHash]);
  if (!updated?.ok) throw unauthorized();
  return { ok: true, revoked: updated.revoked ?? 0 };
}

export async function logoutOthers(sql, userId, tokenHash) {
  const rows = await sql(
    'DELETE FROM bcards.sessions WHERE user_id = $1 AND token_hash <> $2 RETURNING token_hash',
    [userId, tokenHash]);
  return { ok: true, revoked: rows.length };
}
