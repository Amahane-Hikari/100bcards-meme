import { PGlite } from '@electric-sql/pglite';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { handle } from '../server/app.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { data: { type: 'string' }, port: { type: 'string' } },
});
const port = Number(values.port ?? positionals[0] ?? process.env.PORT ?? 8787);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('端口无效。');

const database = new PGlite(values.data ? resolve(values.data) : undefined);
await database.exec(await readFile(new URL('../server/schema.sql', import.meta.url), 'utf8'));
const deps = {
  sql: async (text, params) => (await database.query(text, params)).rows,
  now: Date.now,
  random: randomBytes,
};

const staticTypes = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml', png: 'image/png',
};

const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url, 'http://127.0.0.1');
    let response;
    if (url.pathname.startsWith('/api/')) {
      const method = incoming.method;
      const headers = new Headers(incoming.headers);
      headers.set('x-forwarded-for', incoming.socket.remoteAddress ?? '127.0.0.1');
      const hasBody = method !== 'GET' && method !== 'HEAD' &&
        (Number(headers.get('Content-Length')) > 0 || headers.has('Transfer-Encoding'));
      const body = hasBody ? { body: Readable.toWeb(incoming), duplex: 'half' } : {};
      response = await handle(new Request(url, { method, headers, ...body }), deps);
    } else {
      const file = url.pathname === '/' ? '/index.html' : url.pathname;
      if ((incoming.method === 'GET' || incoming.method === 'HEAD') &&
          /^\/(?:index\.html|sw\.js|manifest\.webmanifest|icons\/[\w-]+\.(?:svg|png)|ext\/[\w-]+\.(?:js|css))$/.test(file)) {
        const data = await readFile(new URL('..' + file, import.meta.url));
        response = new Response(incoming.method === 'HEAD' ? null : data, {
          headers: { 'Content-Type': staticTypes[file.split('.').at(-1)], 'X-Content-Type-Options': 'nosniff' },
        });
        if (file === '/sw.js') response.headers.set('Service-Worker-Allowed', '/');
      } else {
        response = new Response('路径不存在。', { status: 404 });
      }
    }
    response.headers.set('Cache-Control', url.pathname === '/sw.js' ? 'no-cache' : 'no-store');
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing);
    else outgoing.end();
  } catch (error) {
    if (outgoing.destroyed) return;
    if (outgoing.headersSent) {
      outgoing.destroy();
      return;
    }
    if (error.code === 'ENOENT') {
      outgoing.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      outgoing.end(incoming.url === '/' || incoming.url?.startsWith('/index.html')
        ? '缺少 site/index.html，请先运行 node scripts/build.mjs。' : '路径不存在。');
      return;
    }
    outgoing.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    outgoing.end('本地服务暂时无法响应。');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`dev server on http://127.0.0.1:${server.address().port}/`);
});

function close() {
  server.close(() => void database.close());
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
