import {
  authenticate, changePassword, deleteAccount, login, logoutOthers, readProfile, register, updateProfile,
} from './account.js';
import { ApiError, json, readJson, unauthorized } from './http.js';
import { leaderboard, readSave, writeSave } from './sync.js';

export async function handle(request, { sql, now, random }) {
  try {
    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname}`;
    const deps = { sql, now: new Date(now()).getTime(), random };
    switch (route) {
      case 'POST /api/auth/register':
        return json(await register(request, await readJson(request), deps), 201);
      case 'POST /api/auth/login':
        return json(await login(request, await readJson(request), deps));
      case 'GET /api/leaderboard': {
        const session = await authenticate(request, deps, true);
        return json(await leaderboard(url, sql, session?.userId ?? null));
      }
      case 'POST /api/auth/logout': {
        const { tokenHash } = await authenticate(request, deps);
        await readJson(request, { optional: true });
        await sql('DELETE FROM bcards.sessions WHERE token_hash = $1', [tokenHash]);
        return json({ ok: true });
      }
      case 'POST /api/auth/logout-others': {
        const { userId, tokenHash } = await authenticate(request, deps);
        await readJson(request, { optional: true });
        return json(await logoutOthers(sql, userId, tokenHash));
      }
      case 'POST /api/auth/password': {
        const { userId, tokenHash } = await authenticate(request, deps);
        return json(await changePassword(deps, userId, tokenHash, await readJson(request)));
      }
      case 'GET /api/me': {
        const { userId } = await authenticate(request, deps);
        return json(await readProfile(sql, userId));
      }
      case 'PATCH /api/me': {
        const { userId } = await authenticate(request, deps);
        return json(await updateProfile(sql, userId, await readJson(request)));
      }
      case 'DELETE /api/me': {
        const { userId } = await authenticate(request, deps);
        return json(await deleteAccount(sql, userId, await readJson(request)));
      }
      case 'GET /api/sync': {
        const { userId } = await authenticate(request, deps);
        return json(await readSave(sql, userId));
      }
      case 'PUT /api/sync': {
        const { userId } = await authenticate(request, deps);
        return await writeSave(deps, userId, await readJson(request));
      }
      default:
        throw new ApiError(404, 'NOT_FOUND', '接口不存在。');
    }
  } catch (error) {
    // A protected write can race account deletion and lose its foreign-key target.
    if (error?.code === '23503') error = unauthorized();
    if (error instanceof ApiError) {
      return json({ error: { code: error.code, message: error.message } }, error.status, error.headers);
    }
    return json({ error: { code: 'SERVER_ERROR', message: '服务暂时无法使用，请稍后再试。' } }, 500);
  }
}
