import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.ts';
import type { Db, Queries } from './db.ts';
import { HttpError, forbidden } from './http.ts';

export type Role = 'admin' | 'teacher' | 'student';
export interface User {
  id: number;
  username: string;
  fullName: string;
  role: Role;
  staffId: number | null;
  studentId: number | null;
  mustChangePassword: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: User;
      sessionToken?: string;
    }
  }
}

// ---------- Passwords ----------

const COST = { N: 2 ** 16, r: 8, p: 2 };

function derive(password: string, salt: Buffer, { N, r, p } = COST): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 256 * N * r }, (err, key) =>
      err ? reject(err) : resolve(key)));
}

/** Stored as scrypt$N$r$p$salt$key so the cost can be raised later without breaking old hashes. */
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string) {
  const [, N, r, p, salt, key] = stored.split('$');
  const actual = await derive(password, Buffer.from(salt!, 'base64'), { N: Number(N), r: Number(r), p: Number(p) });
  return timingSafeEqual(actual, Buffer.from(key!, 'base64'));
}

const decoyHash = hashPassword(randomBytes(16).toString('hex'));
/** Costs the same time as a real check, so response time does not reveal whether an account exists. */
export const verifyAgainstNothing = async (password: string) => {
  await verifyPassword(password, await decoyHash);
  return false;
};

/** One-time password that is easy to copy by hand: no 0/o, 1/l/i. */
export function temporaryPassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const group = () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('');
  return `${group()}-${group()}-${group()}`;
}

const COMMON = ['password', 'qwerty', '12345', 'abcdef', 'admin', 'kafumbwe', 'letmein', 'zambia', 'pass123'];

export function passwordProblem(password: string, username: string): string | null {
  const lower = password.toLowerCase();
  if (password.length < 10) return 'Use at least 10 characters.';
  if (password.length > 128) return 'Use 128 characters or fewer.';
  if (username.length >= 3 && lower.includes(username.toLowerCase())) return 'Do not include your username in the password.';
  if (new Set(lower).size < 5) return 'Use a wider mix of characters.';
  // A common word is fine as part of something long, not as most of the password.
  if (COMMON.some((w) => lower.includes(w) && password.length - w.length < 8)) return 'That password is too easy to guess.';
  return null;
}

// ---------- Sessions ----------

const MAX_HOURS = 12;
const IDLE_HOURS = 2;
const COOKIE = config.cookieSecure ? '__Host-session' : 'session';
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(t: Queries, userId: number) {
  const token = randomBytes(32).toString('base64url');
  await t.run('DELETE FROM sessions WHERE expires_at < now()');
  await t.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3))',
    [digest(token), userId, MAX_HOURS]);
  return token;
}
export const endSession = (t: Queries, token: string) => t.run('DELETE FROM sessions WHERE token_hash = $1', [digest(token)]);
export const endAllSessions = (t: Queries, userId: number) => t.run('DELETE FROM sessions WHERE user_id = $1', [userId]);

const cookieOptions = { httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', path: '/' } as const;
export const setSessionCookie = (res: Response, token: string) =>
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: MAX_HOURS * 3_600_000 });
export const clearSessionCookie = (res: Response) => res.clearCookie(COOKIE, cookieOptions);

function readCookie(req: Request) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === COOKIE) return part.slice(eq + 1).trim();
  }
}

// ---------- Middleware ----------

export const userColumns = `a.id, a.username, a.full_name AS "fullName", a.role, a.staff_id AS "staffId",
  a.student_id AS "studentId", a.must_change_password AS "mustChangePassword"`;

/** Identifies the caller from the session cookie. */
export const authenticate = (db: Db) => async (req: Request, _res: Response, next: NextFunction) => {
  const token = readCookie(req);
  if (token) {
    const row = await db.get<User & { stale: boolean }>(`
      SELECT ${userColumns}, s.last_seen_at < now() - interval '1 minute' AS stale
      FROM sessions s JOIN accounts a ON a.id = s.user_id
      WHERE s.token_hash = $1 AND a.is_active AND s.expires_at > now()
        AND s.last_seen_at > now() - make_interval(hours => $2)`, [digest(token), IDLE_HOURS]);
    if (row) {
      const { stale, ...user } = row;
      if (stale) await db.run('UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1', [digest(token)]);
      req.sessionToken = token;
      req.user = user;
    }
  }
  next();
};

/**
 * CSRF guard. Browsers will not attach a custom header to a cross-site request without a CORS
 * preflight, and this server never approves one. Works alongside the SameSite=Strict cookie.
 */
export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  const safe = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (safe || req.headers['x-requested-with'] === 'kafumbwe') return next();
  next(new HttpError(403, 'csrf', 'This request did not come from the grade book.'));
}

/** Requires sign-in, a password the user has chosen themselves, and optionally one of the roles. */
export const requireRole = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new HttpError(401, 'signed_out', 'Sign in to continue.'));
  if (req.user.mustChangePassword) {
    return next(new HttpError(403, 'password_change_required', 'Choose a new password to continue.'));
  }
  if (roles.length && !roles.includes(req.user.role)) return next(forbidden());
  next();
};
