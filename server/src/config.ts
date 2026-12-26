import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
export const envFile = resolve(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;
const production = env.NODE_ENV === 'production';

export const config = {
  production,
  port: Number(env.PORT ?? 3004),
  host: env.HOST ?? '0.0.0.0',
  databaseUrl: env.DATABASE_URL,
  migrations: resolve(root, 'db/migrations'),
  webDist: resolve(root, '../web/dist'),
  trustProxy: Number(env.TRUST_PROXY ?? 0),
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : production,
};
