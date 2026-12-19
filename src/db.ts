import { config } from './config.ts';
import type { Queryable } from './types.ts';

let pool: any;

export async function initDb(): Promise<void> {
  if (pool) return;
  const { Pool } = await import('pg');
  pool = new Pool({ connectionString: config.DATABASE_URL, max: 10, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
  await pool.query('SELECT 1');
}

export function setDatabaseForTests(testPool: any): void {
  if (process.env.NODE_ENV !== 'test') throw new Error('The test database hook is disabled outside NODE_ENV=test.');
  pool=testPool;
}

export function db(): Queryable & { connect(): Promise<any>; end(): Promise<void> } {
  if (!pool) throw new Error('Database has not been initialized.');
  return pool;
}

export async function withTransaction<T>(work: (client: Queryable) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const value = await work(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function closeDb(): Promise<void> {
  if (pool) await pool.end();
  pool = undefined;
}

export async function databaseReady(): Promise<boolean> {
  try {
    await db().query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
