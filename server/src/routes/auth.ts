import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import {
  type User, clearSessionCookie, createSession, endAllSessions, endSession, hashPassword,
  passwordProblem, setSessionCookie, userColumns, verifyAgainstNothing, verifyPassword,
} from '../auth.ts';
import type { Db } from '../db.ts';
import { HttpError, audit } from '../http.ts';

const MAX_FAILURES = 8;
const WINDOW_MINUTES = 15;

const publicUser = ({ staffId: _s, studentId: _t, ...user }: User) => user;

export function authRoutes(db: Db) {
  const r = Router();

  const perAddress = rateLimit({
    windowMs: WINDOW_MINUTES * 60_000, limit: 100, skipSuccessfulRequests: true, standardHeaders: false, legacyHeaders: false,
    handler: (_req, _res, next) => next(new HttpError(429, 'too_many_attempts', 'Too many failed sign-ins from this network. Wait 15 minutes, then try again.')),
  });

  /** Counts the attempt before checking it, so parallel guesses cannot slip past the limit. */
  async function countAttempt(username: string) {
    await db.run('DELETE FROM login_attempts WHERE window_ends_at < now()');
    const row = await db.get<{ failures: number }>(`
      INSERT INTO login_attempts (username, failures, window_ends_at) VALUES (lower($1), 1, now() + make_interval(mins => $2))
      ON CONFLICT (username) DO UPDATE SET failures = login_attempts.failures + 1
      RETURNING failures`, [username, WINDOW_MINUTES]);
    if (row!.failures > MAX_FAILURES) {
      throw new HttpError(429, 'too_many_attempts', 'Too many attempts for this username. Wait 15 minutes, then try again.');
    }
  }
  const clearAttempts = (username: string) => db.run('DELETE FROM login_attempts WHERE username = lower($1)', [username]);

  r.post('/auth/login', perAddress, async (req, res) => {
    const { username, password } = z.object({
      username: z.string().trim().min(1, 'Enter your username.').max(100),
      password: z.string().min(1, 'Enter your password.').max(128),
    }).parse(req.body);

    await countAttempt(username);
    const row = await db.get<User & { passwordHash: string }>(`
      SELECT ${userColumns}, a.password_hash AS "passwordHash" FROM accounts a WHERE lower(a.username) = lower($1) AND a.is_active`, [username]);
    const ok = row ? await verifyPassword(password, row.passwordHash) : await verifyAgainstNothing(password);
    if (!row || !ok) throw new HttpError(401, 'bad_credentials', 'That username and password do not match.');

    await clearAttempts(username);
    const { passwordHash: _, ...user } = row;
    await db.run('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    setSessionCookie(res, await createSession(db, user.id));
    res.json({ user: publicUser(user) });
  });

  r.post('/auth/logout', async (req, res) => {
    if (req.sessionToken) await endSession(db, req.sessionToken);
    clearSessionCookie(res);
    res.status(204).end();
  });

  r.get('/auth/me', (req, res) => {
    res.json({ user: req.user ? publicUser(req.user) : null });
  });

  // Not behind requireRole: this is the one thing an account with a temporary password may do.
  r.post('/auth/change-password', perAddress, async (req, res) => {
    if (!req.user) throw new HttpError(401, 'signed_out', 'Sign in to continue.');
    const user = req.user;
    const { currentPassword, newPassword } = z.object({
      currentPassword: z.string().min(1, 'Enter your current password.').max(128),
      newPassword: z.string().min(1, 'Enter a new password.').max(200),
    }).parse(req.body);

    await countAttempt(user.username);
    const row = await db.get<{ hash: string }>('SELECT password_hash AS hash FROM users WHERE id = $1', [user.id]);
    if (!(await verifyPassword(currentPassword, row!.hash))) {
      throw new HttpError(400, 'bad_credentials', 'Your current password is not correct.');
    }
    await clearAttempts(user.username);
    const problem = newPassword === currentPassword
      ? 'Choose a password you have not just used.' : passwordProblem(newPassword, user.username);
    if (problem) throw new HttpError(400, 'weak_password', problem);

    const hash = await hashPassword(newPassword);
    // Every other device is signed out; this one continues on a fresh session.
    const token = await db.tx(async (t) => {
      await t.run('UPDATE users SET password_hash = $1, must_change_password = false WHERE id = $2', [hash, user.id]);
      await endAllSessions(t, user.id);
      await audit(t, user, 'password.change', 'Changed their own password');
      return createSession(t, user.id);
    });
    setSessionCookie(res, token);
    res.json({ user: publicUser({ ...user, mustChangePassword: false }) });
  });

  return r;
}
