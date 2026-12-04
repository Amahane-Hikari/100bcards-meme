import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { neon } from '@neondatabase/serverless';

let ready;

async function initialize() {
  if (!process.env.DATABASE_URL) throw new Error('请设置 DATABASE_URL。');
  const client = neon(process.env.DATABASE_URL);
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  const statements = schema.split(';').map(statement => statement.trim()).filter(Boolean);
  // Serialize first-time DDL across independent function instances.
  await client.transaction([
    client.query('SELECT pg_advisory_xact_lock(6429957610479152551::bigint)'),
    ...statements.map(statement => client.query(statement)),
  ]);
  return client;
}

export function database() {
  ready ??= initialize().catch(error => {
    ready = undefined;
    throw error;
  });
  return ready;
}

export const productionDeps = {
  async sql(text, params) {
    const client = await database();
    return client.query(text, params);
  },
  now: Date.now,
  random: randomBytes,
};
