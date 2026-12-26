import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { authenticate, csrfGuard } from './auth.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError, errorHandler } from './http.ts';
import { authRoutes } from './routes/auth.ts';
import { marksRoutes } from './routes/marks.ts';
import { overviewRoutes } from './routes/overview.ts';
import { setupRoutes } from './routes/setup.ts';
import { staffRoutes } from './routes/staff.ts';
import { studentRoutes } from './routes/students.ts';

export function createApp(db: Db) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        frameAncestors: ["'none'"],
        // Only force HTTPS when the deployment actually uses it.
        upgradeInsecureRequests: config.cookieSecure ? [] : null,
      },
    },
    strictTransportSecurity: config.cookieSecure,
  }));

  const api = express.Router();
  // Generous, because a whole school often shares one public IP address.
  api.use(rateLimit({
    windowMs: 60_000, limit: 1200, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, _res, next) => next(new HttpError(429, 'too_many_requests', 'Too many requests. Wait a minute and try again.')),
  }));
  api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(express.json({ limit: '500kb' }), csrfGuard, authenticate(db));
  api.get('/health', async (_req, res) => { await db.get('SELECT 1'); res.json({ ok: true }); });
  api.use(authRoutes(db), overviewRoutes(db), marksRoutes(db), studentRoutes(db), staffRoutes(db), setupRoutes(db));
  api.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'There is nothing at this address.')));
  app.use('/api/v1', api);

  // In production the same server delivers the built website.
  if (existsSync(join(config.webDist, 'index.html'))) {
    app.use('/assets', express.static(join(config.webDist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(config.webDist));
    app.get('/{*path}', (_req, res) => { res.sendFile(join(config.webDist, 'index.html')); });
  }
  app.use(errorHandler);
  return app;
}
