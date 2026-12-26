import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type { Queries } from './db.ts';

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const notFound = (what: string) => new HttpError(404, 'not_found', `${what} was not found.`);
export const forbidden = (message = 'Your account does not have access to this.') => new HttpError(403, 'forbidden', message);

// ---------- Shared input rules ----------

export const id = z.coerce.number().int().positive().max(2_147_483_647);
export const page = z.coerce.number().int().min(1).max(100_000).default(1);
export const name = (label: string, max = 100) =>
  z.string({ error: `${label} is required.` }).trim().min(1, `${label} is required.`).max(max, `${label} must be ${max} characters or fewer.`);

/** A field that may be left out or blank; either way it is stored as NULL. */
const orNull = <T extends z.ZodType>(rule: T) => z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v ?? null), rule.nullable());
export const optionalText = (label: string, max = 200) =>
  orNull(z.string().trim().max(max, `${label} must be ${max} characters or fewer.`));
export const optionalPhone = orNull(z.string().trim().regex(/^\+?[\d\s()-]{6,20}$/, 'Phone numbers can use digits, spaces and a leading +.'));
export const optionalEmail = orNull(z.string().trim().max(200).pipe(z.email('That email address does not look right.')));
export const optionalDate = (label: string) => orNull(z.iso.date(`${label} must be a real date, written YYYY-MM-DD.`));

export function audit(t: Queries, user: { id: number; fullName: string } | null, action: string, summary: string) {
  return t.run('INSERT INTO audit_log (user_id, actor, action, summary) VALUES ($1, $2, $3, $4)',
    [user?.id ?? null, user?.fullName ?? 'System', action, summary]);
}

// ---------- Errors ----------

const duplicates: Record<string, string> = {
  users_username_key: 'That username or exam number is already in use.',
  students_exam_number_key: 'That exam number is already in use.',
  staff_employee_number_key: 'That employee number is already in use.',
  academic_years_year_key: 'That year has already been added.',
  classes_name_key: 'There is already a class with that name.',
  subjects_code_key: 'That subject code is already in use.',
  subjects_name_key: 'There is already a subject with that name.',
};

export function errorHandler(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  const send = (status: number, code: string, message: string) => { res.status(status).json({ error: { code, message } }); };
  if (err instanceof HttpError) return send(err.status, err.code, err.message);
  if (err instanceof z.ZodError) return send(400, 'invalid_input', err.issues[0]?.message ?? 'Check the details you entered.');

  const e = err as { code?: string; constraint?: string; status?: number; expose?: boolean };
  if (e.code === '23505') return send(409, 'duplicate', duplicates[e.constraint ?? ''] ?? 'That is already recorded.');
  if (e.code === '23503') return send(409, 'in_use', 'This is linked to other records, or refers to one that no longer exists.');
  if (e.constraint === 'terms_dates_check') return send(400, 'invalid_input', 'The term must end after it starts.');
  if (e.code === '23514') return send(400, 'invalid_input', 'One of the values is outside the allowed range.');
  if (e.expose && e.status) return send(e.status, 'bad_request', 'The request could not be read.');

  console.error(err);
  send(500, 'server_error', 'Something went wrong on the server. Try again.');
}
