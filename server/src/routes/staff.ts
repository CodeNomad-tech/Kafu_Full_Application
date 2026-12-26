import { Router } from 'express';
import { z } from 'zod';
import { createStaff, staffDetails, username } from '../accounts.ts';
import { endAllSessions, hashPassword, requireRole, temporaryPassword } from '../auth.ts';
import type { Db, Queries } from '../db.ts';
import { HttpError, audit, id, notFound, page } from '../http.ts';
import { currentYearId } from './students.ts';

interface Staff { id: number; userId: number; username: string; fullName: string; role: 'admin' | 'teacher'; active: boolean }
// Teaching shown is for the current academic year.
const staffSql = `
  SELECT s.id, s.user_id AS "userId", u.username, n.full_name AS "fullName", s.title, s.first_name AS "firstName", s.last_name AS "lastName",
    s.employee_number AS "employeeNumber", s.phone, s.email, u.role, u.is_active AS active, u.must_change_password AS "pendingFirstSignIn",
    COALESCE((SELECT json_agg(json_build_object('classId', c.id, 'subjectId', sub.id, 'className', c.name, 'subjectName', sub.name) ORDER BY c.level, c.name, sub.name)
      FROM teaching_assignments a JOIN classes c ON c.id = a.class_id JOIN subjects sub ON sub.id = a.subject_id
      WHERE a.staff_id = s.id AND a.academic_year_id = (SELECT academic_year_id FROM terms WHERE is_current)), '[]') AS assignments
  FROM staff s JOIN users u ON u.id = s.user_id JOIN staff_names n ON n.id = s.id`;

export function staffRoutes(db: Db) {
  const r = Router();
  const admin = requireRole('admin');
  const find = async (t: Queries, staffId: number) => {
    const s = await t.get<Staff>(`${staffSql} WHERE s.id = $1`, [staffId]);
    if (!s) throw notFound('That staff member');
    return s;
  };

  r.get('/staff', admin, async (_req, res) => {
    res.json({ staff: await db.all<Staff>(`${staffSql} ORDER BY u.is_active DESC, lower(s.last_name), lower(s.first_name)`) });
  });

  r.post('/staff', admin, async (req, res) => {
    const s = staffDetails.extend({ username }).parse(req.body);
    const password = temporaryPassword();
    const hash = await hashPassword(password);
    const created = await db.tx(async (t) => {
      const member = await find(t, await createStaff(t, s, hash));
      await audit(t, req.user!, 'staff.add', `Added ${member.fullName} as ${s.role}`);
      return member;
    });
    res.status(201).json({ staff: created, login: { fullName: created.fullName, username: s.username, password } });
  });

  r.put('/staff/:id', admin, async (req, res) => {
    const staffId = id.parse(req.params.id);
    const s = staffDetails.extend({ active: z.boolean() }).parse(req.body);
    const saved = await db.tx(async (t) => {
      const before = await find(t, staffId);
      // Also guarantees the school can never lose its last administrator.
      if (staffId === req.user!.staffId && (s.role !== 'admin' || !s.active)) {
        throw new HttpError(409, 'own_account', 'You cannot remove your own administrator access. Ask another administrator.');
      }
      await t.run('UPDATE staff SET title = $1, first_name = $2, last_name = $3, employee_number = $4, phone = $5, email = $6 WHERE id = $7',
        [s.title, s.firstName, s.lastName, s.employeeNumber, s.phone, s.email, staffId]);
      await t.run('UPDATE users SET role = $1, is_active = $2 WHERE id = $3', [s.role, s.active, before.userId]);
      if (!s.active) await endAllSessions(t, before.userId);
      const after = await find(t, staffId);
      const verb = before.active === s.active ? 'Updated' : s.active ? 'Reactivated' : 'Deactivated';
      await audit(t, req.user!, 'staff.update', `${verb} ${after.fullName} (${s.role})`);
      return after;
    });
    res.json({ staff: saved });
  });

  r.post('/staff/:id/reset-password', admin, async (req, res) => {
    const s = await find(db, id.parse(req.params.id));
    if (s.id === req.user!.staffId) throw new HttpError(409, 'own_account', 'Change your own password from the Account page.');
    const password = temporaryPassword();
    const hash = await hashPassword(password);
    await db.tx(async (t) => {
      await t.run('UPDATE users SET password_hash = $1, must_change_password = true WHERE id = $2', [hash, s.userId]);
      await endAllSessions(t, s.userId);
      await t.run('DELETE FROM login_attempts WHERE username = lower($1)', [s.username]);
      await audit(t, req.user!, 'staff.reset', `Reset the password of ${s.fullName}`);
    });
    res.json({ login: { fullName: s.fullName, username: s.username, password } });
  });

  /** Replaces what someone teaches in the current academic year. Earlier years are left alone. */
  r.put('/staff/:id/assignments', admin, async (req, res) => {
    const staffId = id.parse(req.params.id);
    const { assignments } = z.object({ assignments: z.array(z.object({ classId: id, subjectId: id })).max(500) }).parse(req.body);
    const saved = await db.tx(async (t) => {
      const s = await find(t, staffId);
      const yearId = await currentYearId(t);
      await t.run('DELETE FROM teaching_assignments WHERE staff_id = $1 AND academic_year_id = $2', [staffId, yearId]);
      for (const a of assignments) {
        await t.run('INSERT INTO teaching_assignments (staff_id, academic_year_id, class_id, subject_id) VALUES ($1, $2, $3, $4)', [staffId, yearId, a.classId, a.subjectId]);
      }
      await audit(t, req.user!, 'staff.assign', `Set teaching for ${s.fullName}: ${assignments.length} class subjects`);
      return find(t, staffId);
    });
    res.json({ staff: saved });
  });

  r.get('/audit', admin, async (req, res) => {
    const q = z.object({ page }).parse(req.query);
    const pageSize = 50;
    const [count, entries] = await Promise.all([
      db.get<{ total: number }>('SELECT count(*)::int AS total FROM audit_log'),
      db.all('SELECT id, actor, action, summary, created_at AS "createdAt" FROM audit_log ORDER BY id DESC LIMIT $1 OFFSET $2', [pageSize, (q.page - 1) * pageSize]),
    ]);
    res.json({ entries, page: q.page, pages: Math.max(1, Math.ceil(count!.total / pageSize)) });
  });

  return r;
}
