import { z } from 'zod';
import type { Queries } from './db.ts';
import { name, optionalEmail, optionalPhone, optionalText } from './http.ts';

export const staffDetails = z.object({
  title: optionalText('Title', 20),
  firstName: name('First name', 60),
  lastName: name('Last name', 60),
  employeeNumber: optionalText('Employee number', 30),
  phone: optionalPhone,
  email: optionalEmail,
  role: z.enum(['admin', 'teacher']),
});
export const username = name('Username', 40).min(3, 'Usernames need at least 3 characters.')
  .regex(/^[\w.-]+$/, 'Usernames can use letters, digits, and . - _ only.');

/** Creates the sign-in and the staff record together. Used by the website and the command line. */
export async function createStaff(t: Queries, s: z.infer<typeof staffDetails> & { username: string }, passwordHash: string) {
  const user = await t.get<{ id: number }>('INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3) RETURNING id', [s.username, passwordHash, s.role]);
  const staff = await t.get<{ id: number }>(`
    INSERT INTO staff (user_id, title, first_name, last_name, employee_number, phone, email) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [user!.id, s.title, s.firstName, s.lastName, s.employeeNumber, s.phone, s.email]);
  return staff!.id;
}
