import { ACG_IDS } from './acg-ids.js';
import { iso, MINUTE, rateLimit } from './account.js';
import { ApiError, isObject, json } from './http.js';
import { MEME_IDS } from './meme-ids.js';

const MAX_SAVE_BYTES = 2 * 1024 * 1024;
const FIRST_CUSTOM_ID = 100_000_100_001;
const LAST_CUSTOM_ID = 100_000_999_999;
const BOARDS = new Set(['score', 'cards', 'level', 'meme', 'acg']);
const STAT_FIELDS = ['cards', 'score', 'level', 'meme', 'acg', 'ur', 'ssr'];
const REQUIRED_STAT_FIELDS = ['cards', 'score', 'level', 'meme', 'ur', 'ssr'];
const count = value => Number.isSafeInteger(value) && value >= 0;

async function loadSave(sql, userId) {
  const [row] = await sql('SELECT rev, data, updated_at FROM bcards.saves WHERE user_id = $1', [userId]);
  return row ? { rev: row.rev, data: JSON.parse(row.data), updatedAt: iso(row.updated_at) } : null;
}

export async function readSave(sql, userId) {
  const save = await loadSave(sql, userId);
  if (!save) throw new ApiError(404, 'NO_SAVE', '还没有云存档。');
  return save;
}

function eligibleStats(stats, save) {
  if (!isObject(stats) || REQUIRED_STAT_FIELDS.some(key => !count(stats[key])) || !Array.isArray(save.keys)) return false;
  if (stats.acg !== undefined && !count(stats.acg)) return false;
  const gifted = new Set(Array.isArray(save.gifted) ? save.gifted : []);
  const memes = new Set();
  const acgs = new Set();
  let cards = 0;
  for (const key of new Set(save.keys)) {
    if (typeof key !== 'string' || !/^\d{1,12}:\d{1,4}$/.test(key) || gifted.has(key)) continue;
    const id = Number(key.split(':', 1)[0]);
    if (id >= FIRST_CUSTOM_ID && id <= LAST_CUSTOM_ID) continue;
    cards++;
    if (MEME_IDS.has(id)) memes.add(id);
    if (ACG_IDS.has(id)) acgs.add(id);
  }
  const acgCount = stats.acg ?? 0;
  return stats.cards === cards && stats.meme === memes.size && acgCount === acgs.size &&
    stats.level === save.level?.lv && stats.level >= 1 &&
    stats.ur + stats.ssr <= stats.cards && stats.score <= stats.cards * 200;
}

function summarize({ data, updatedAt }) {
  const { save } = data;
  return {
    cards: Array.isArray(save.keys) ? save.keys.length : 0,
    level: count(save.level?.lv) ? save.level.lv : 1,
    updatedAt,
  };
}

export async function writeSave({ sql, now }, userId, { baseRev, data, stats }) {
  await rateLimit(sql, now, `sync:${userId}`, 12, MINUTE, userId);
  if (!count(baseRev) || baseRev > 2147483647 || !isObject(data) || data.v !== 1 ||
      !isObject(data.save) || !isObject(data.custom) || (data.lang !== undefined && typeof data.lang !== 'string')) {
    throw new ApiError(400, 'INVALID_SAVE', '存档格式或版本号有误。');
  }
  let serialized;
  try {
    serialized = JSON.stringify(data);
  } catch {
    throw new ApiError(400, 'INVALID_SAVE', '存档格式或版本号有误。');
  }
  const bytes = Buffer.byteLength(serialized);
  if (bytes > MAX_SAVE_BYTES) throw new ApiError(413, 'SAVE_TOO_LARGE', '云存档不能超过 2 MB。');
  const statsValid = eligibleStats(stats, data.save);
  const values = STAT_FIELDS.map(key => statsValid ? (stats[key] ?? 0) : null);

  // The first upload and the revision-checked update are mutually exclusive.
  // A leaderboard write runs only when the same statement committed the save.
  const [result] = await sql(`
    WITH inserted AS (
      INSERT INTO bcards.saves (user_id, rev, data, bytes, updated_at)
      SELECT $1, 1, $3, $4, $5 WHERE $2::integer = 0
      ON CONFLICT (user_id) DO NOTHING
      RETURNING rev, updated_at
    ), updated AS (
      UPDATE bcards.saves SET rev = rev + 1, data = $3, bytes = $4, updated_at = $5
      WHERE user_id = $1 AND rev = $2 AND $2 > 0
      RETURNING rev, updated_at
    ), applied AS (
      SELECT * FROM inserted UNION ALL SELECT * FROM updated
    ), ranked AS (
      INSERT INTO bcards.board (user_id, cards, score, level, meme, acg, ur, ssr, updated_at)
      SELECT $1, $6, $7, $8, $9, $10, $11, $12, updated_at FROM applied WHERE $13::boolean
      ON CONFLICT (user_id) DO UPDATE SET
        cards = EXCLUDED.cards, score = EXCLUDED.score, level = EXCLUDED.level,
        meme = EXCLUDED.meme, acg = EXCLUDED.acg, ur = EXCLUDED.ur, ssr = EXCLUDED.ssr,
        updated_at = EXCLUDED.updated_at
      WHERE (bcards.board.cards, bcards.board.score, bcards.board.level,
        bcards.board.meme, bcards.board.acg, bcards.board.ur, bcards.board.ssr) IS DISTINCT FROM
        (EXCLUDED.cards, EXCLUDED.score, EXCLUDED.level, EXCLUDED.meme, EXCLUDED.acg, EXCLUDED.ur, EXCLUDED.ssr)
    )
    SELECT * FROM applied`, [userId, baseRev, serialized, bytes, iso(now), ...values, statsValid]);

  if (result) {
    return json({ rev: result.rev, updatedAt: iso(result.updated_at), ...(!statsValid && { boardRejected: true }) });
  }
  // A separate query sees a competing first upload committed while this statement was waiting.
  const current = await loadSave(sql, userId);
  return json({
    error: { code: 'REV_CONFLICT', message: '云存档已更新，请选择要保留的进度。' },
    rev: current?.rev ?? 0,
    updatedAt: current?.updatedAt ?? null,
    summary: current ? summarize(current) : null,
  }, 409);
}

export async function leaderboard(url, sql, userId) {
  const board = url.searchParams.get('board') ?? 'score';
  const rawLimit = url.searchParams.get('limit') ?? '50';
  const limit = Number(rawLimit);
  if (!BOARDS.has(board) || !/^\d{1,2}$/.test(rawLimit) || limit < 1 || limit > 50) {
    throw new ApiError(400, 'INVALID_BOARD', '排行榜类型或条数有误。');
  }
  const rows = await sql(`
    WITH visible AS (
      SELECT b.user_id, COALESCE(u.display_name, u.username) AS name, b.cards, b.level, b.updated_at,
        CASE $1 WHEN 'score' THEN b.score WHEN 'cards' THEN b.cards
          WHEN 'level' THEN b.level WHEN 'meme' THEN b.meme WHEN 'acg' THEN b.acg END AS value
      FROM bcards.board b JOIN bcards.users u ON u.id = b.user_id WHERE u.on_board
    ), ranked AS (
      SELECT *, row_number() OVER (ORDER BY value DESC, updated_at, user_id) AS rank FROM visible
    )
    SELECT *, user_id = $3 AS is_me FROM ranked WHERE rank <= $2 OR user_id = $3 ORDER BY rank`,
  [board, limit, userId]);
  const entries = rows.filter(row => Number(row.rank) <= limit).map(row => ({
    rank: Number(row.rank), name: row.name, value: Number(row.value), cards: row.cards,
    level: Number(row.level), updatedAt: iso(row.updated_at),
  }));
  const me = rows.find(row => row.is_me);
  return { board, entries, me: me ? { rank: Number(me.rank), value: Number(me.value) } : null };
}
