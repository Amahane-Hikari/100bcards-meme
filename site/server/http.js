const MAX_BODY_BYTES = 2.5 * 1024 * 1024;

export class ApiError extends Error {
  constructor(status, code, message, headers) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export function json(body, status = 200, headers) {
  const response = Response.json(body, { status, headers });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  return response;
}

export function unauthorized() {
  return new ApiError(401, 'UNAUTHORIZED', '登录已过期，请重新登录。');
}

export function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function readJson(request, { optional = false } = {}) {
  const mediaType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  const unsupported = new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', '请求类型必须为 application/json。');
  if (!optional && mediaType !== 'application/json') throw unsupported;
  if (Number(request.headers.get('Content-Length')) > MAX_BODY_BYTES) {
    throw new ApiError(413, 'BODY_TOO_LARGE', '请求体不能超过 2.5 MB。');
  }
  if (!request.body) {
    if (optional) return;
    throw new ApiError(400, 'INVALID_JSON', '请输入 JSON 对象。');
  }

  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        throw new ApiError(413, 'BODY_TOO_LARGE', '请求体不能超过 2.5 MB。');
      }
      if (length > 0 && mediaType !== 'application/json') {
        void reader.cancel().catch(() => {});
        throw unsupported;
      }
      chunks.push(value);
    }
    if (optional && length === 0) return;
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length)));
    if (isObject(body)) return body;
  } catch (error) {
    if (error instanceof ApiError) throw error;
  } finally {
    reader.releaseLock();
  }
  throw new ApiError(400, 'INVALID_JSON', '请输入 JSON 对象。');
}
