import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { config } from './config.ts';

// Keep calendar dates as plain YYYY-MM-DD text; turning them into a Date shifts them by time zone.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

/** What a query needs. Both the pool and an open transaction provide it. */
export interface Queries {
  all<T>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T>(sql: string, params?: unknown[]): Promise<T | undefined>;
  /** Returns the number of rows changed. */
  run(sql: string, params?: unknown[]): Promise<number>;
}
export interface Db extends Queries {
  tx<T>(work: (t: Queries) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const queries = (client: pg.Pool | pg.PoolClient): Queries => ({
  all: async (sql, params) => (await client.query(sql, params)).rows,
  get: async (sql, params) => (await client.query(sql, params)).rows[0],
  run: async (sql, params) => (await client.query(sql, params)).rowCount ?? 0,
});

export function connect(url = config.databaseUrl): Db {
  if (!url) throw new Error('DATABASE_URL is not set. Run "npm run db:setup" first.');
  const pool = new pg.Pool({
    connectionString: url, max: 10, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30_000, statement_timeout: 15_000,
  });
  // A dropped idle connection is replaced automatically; without a listener it would stop the server.
  pool.on('error', (err) => console.error('Database connection lost:', err.message));

  return {
    ...queries(pool),
    async tx(work) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query('BEGIN');
        const result = await work(queries(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch((e: Error) => { broken = e; });
        throw err;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

/** Runs any migration files that have not run yet, each in its own transaction. Existing data is never reset. */
export async function migrate(db: Db) {
  const files = readdirSync(config.migrations).filter((f) => f.endsWith('.sql')).sort();
  await db.run('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  for (const file of files) {
    await db.tx(async (t) => {
      await t.run('LOCK TABLE schema_migrations'); // two servers starting together take turns
      if (await t.get('SELECT 1 FROM schema_migrations WHERE name = $1', [file])) return;
      await t.run(readFileSync(join(config.migrations, file), 'utf8'));
      await t.run('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    });
  }
}
