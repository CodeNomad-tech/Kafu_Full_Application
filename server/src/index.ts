import { createApp } from './app.ts';
import { config } from './config.ts';
import { connect, migrate } from './db.ts';

if (!config.databaseUrl) {
  console.error('The database has not been set up yet. Run "npm run db:setup" first.');
  process.exit(1);
}
const db = connect();
try {
  await migrate(db);
} catch (err) {
  const { message, code } = err as Error & { code?: string };
  console.error(`Could not prepare the database: ${message || code}\nCheck that PostgreSQL is running and that DATABASE_URL in server/.env is right.`);
  process.exit(1);
}

const server = createApp(db).listen(config.port, config.host, async (err?: Error) => {
  if (err) throw err;
  console.log(`Kafumbwe Grade Book API listening on http://localhost:${config.port}`);
  if (!(await db.get("SELECT 1 FROM users WHERE role = 'admin' AND is_active"))) {
    console.log('There is no administrator yet. Run "npm run create-admin".');
  }
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(async () => { await db.close(); process.exit(0); });
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
