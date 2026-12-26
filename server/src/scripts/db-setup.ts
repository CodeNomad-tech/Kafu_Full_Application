// Creates the PostgreSQL user, database and tables, writes server/.env, and makes the first administrator.
// Safe to run again: it never drops or empties anything.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import pg from 'pg';
import { config, envFile } from '../config.ts';
import { connect, migrate } from '../db.ts';
import { createAdmin } from './create-admin.ts';

const ROLE = 'kafumbwe_app';
const DATABASES = ['kafumbwe', 'kafumbwe_test'];

/** Reads a password without showing it on screen. */
function askHidden(question: string) {
  return new Promise<string>((resolve) => {
    process.stdout.write(question);
    const rl = createInterface({ input: process.stdin, terminal: process.stdin.isTTY, historySize: 0 });
    rl.once('line', (line) => { rl.close(); process.stdout.write('\n'); resolve(line); });
  });
}

async function createDatabases() {
  const { PGHOST: host = 'localhost', PGPORT: port = '5432', PGUSER: user = 'postgres' } = process.env;
  console.log(`Connecting to PostgreSQL on ${host}:${port} as "${user}".`);
  const password = process.env.PGPASSWORD ?? await askHidden(`Password for "${user}" (chosen when PostgreSQL was installed; typing stays hidden): `);
  const admin = new pg.Client({ host, port: Number(port), user, password, database: 'postgres', connectionTimeoutMillis: 5000 });
  await admin.connect();
  try {
    // The application gets its own login that can reach only its own databases.
    const secret = randomBytes(24).toString('hex');
    const { rowCount: roleExists } = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [ROLE]);
    await admin.query(`${roleExists ? 'ALTER' : 'CREATE'} ROLE ${ROLE} LOGIN PASSWORD '${secret}' NOSUPERUSER NOCREATEDB NOCREATEROLE`);
    for (const name of DATABASES) {
      const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
      if (!rowCount) await admin.query(`CREATE DATABASE ${name} OWNER ${ROLE} ENCODING 'UTF8' TEMPLATE template0`);
      await admin.query(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC`);
      console.log(`Database "${name}" ${rowCount ? 'already exists; its data is untouched' : 'created'}.`);
    }
    const url = (name: string) => `postgres://${ROLE}:${secret}@${host}:${port}/${name}`;
    const kept = existsSync(envFile) ? readFileSync(envFile, 'utf8').split(/\r?\n/).filter((l) => l && !/^(TEST_)?DATABASE_URL=/.test(l)) : [];
    writeFileSync(envFile, [`DATABASE_URL=${url('kafumbwe')}`, `TEST_DATABASE_URL=${url('kafumbwe_test')}`, ...kept, ''].join('\n'), { mode: 0o600 });
    console.log('Connection details saved to server/.env.');
    return url('kafumbwe');
  } finally {
    await admin.end();
  }
}

try {
  let url = config.databaseUrl;
  const works = url && await (async () => { const db = connect(url); try { await db.get('SELECT 1'); return true; } catch { return false; } finally { await db.close(); } })();
  if (works) console.log('server/.env already connects to the database.');
  else url = await createDatabases();

  const db = connect(url);
  await migrate(db);
  console.log('Tables are up to date.');
  if (await db.get("SELECT 1 FROM users WHERE role = 'admin' AND is_active")) console.log('An administrator already exists.');
  else await createAdmin(db);
  await db.close();
} catch (err) {
  const e = err as Error & { code?: string };
  if (e.code === '28P01') console.error('PostgreSQL did not accept that password. Nothing was changed. Run "npm run db:setup" to try again.');
  else if (e.code === 'ECONNREFUSED') console.error('PostgreSQL is not running, or not at that address. Start it and try again.');
  else console.error(e.message || e);
  process.exit(1);
}
process.exit(0);
