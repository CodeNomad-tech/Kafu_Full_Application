import { Router } from 'express';
import { z } from 'zod';
import { assertSeesStudent } from '../access.ts';
import { type User, endAllSessions, hashPassword, requireRole, temporaryPassword } from '../auth.ts';
import type { Db, Queries } from '../db.ts';
import { PASS_MARK, average, bandFor } from '../grading.ts';
import { HttpError, audit, id, name, notFound, optionalDate, optionalEmail, optionalPhone, optionalText, page } from '../http.ts';

interface Student {
  id: number; examNumber: string; firstName: string; lastName: string; fullName: string; sex: 'female' | 'male';
  dateOfBirth: string | null; address: string | null; status: string; userId: number | null;
  classId: number | null; className: string | null;
}
// The class shown is the one for the current academic year.
const from = `
  FROM students s
  LEFT JOIN enrolments e ON e.student_id = s.id AND e.academic_year_id = (SELECT academic_year_id FROM terms WHERE is_current)
  LEFT JOIN classes c ON c.id = e.class_id`;
const columns = `
  SELECT s.id, s.exam_number AS "examNumber", s.first_name AS "firstName", s.last_name AS "lastName",
         s.first_name || ' ' || s.last_name AS "fullName", s.sex, s.date_of_birth AS "dateOfBirth", s.address, s.status,
         s.user_id AS "userId", e.class_id AS "classId", c.name AS "className"`;
const present = ({ userId, ...s }: Student) => ({ ...s, hasLogin: userId !== null });

const dateOfBirth = optionalDate('Date of birth').refine((d) => !d || (d >= '1950-01-01' && d < new Date().toISOString().slice(0, 10)),
  'Date of birth must be in the past.');
const guardian = z.object({
  fullName: name('Guardian name'),
  relationship: name('Relationship to the student', 40),
  phone: optionalPhone,
  email: optionalEmail,
});
const studentInput = z.object({
  examNumber: name('Exam number', 30).regex(/^[\w/.-]+$/, 'Exam numbers can use letters, digits, and / . - _ only.'),
  firstName: name('First name', 60),
  lastName: name('Last name', 60),
  sex: z.enum(['female', 'male'], 'Choose female or male.'),
  dateOfBirth,
  address: optionalText('Address'),
  classId: z.preprocess((v) => (v === '' || v === undefined ? null : v), id.nullable()),
  status: z.enum(['active', 'completed', 'transferred', 'withdrawn']).default('active'),
  guardians: z.array(guardian).max(4, 'Record up to four guardians.').default([]),
});
type StudentInput = z.infer<typeof studentInput>;

export async function currentYearId(t: Queries) {
  const row = await t.get<{ id: number }>('SELECT academic_year_id AS id FROM terms WHERE is_current');
  if (!row) throw new HttpError(409, 'no_year', 'Add the current academic year in School setup first.');
  return row.id;
}

async function placeInClass(t: Queries, studentId: number, classId: number) {
  await t.run(`
    INSERT INTO enrolments (student_id, academic_year_id, class_id) VALUES ($1, $2, $3)
    ON CONFLICT ON CONSTRAINT enrolments_student_year_key DO UPDATE SET class_id = excluded.class_id`,
    [studentId, await currentYearId(t), classId]);
}
async function saveGuardians(t: Queries, studentId: number, guardians: StudentInput['guardians']) {
  await t.run('DELETE FROM guardians WHERE student_id = $1', [studentId]);
  for (const g of guardians) {
    await t.run('INSERT INTO guardians (student_id, full_name, relationship, phone, email) VALUES ($1, $2, $3, $4, $5)',
      [studentId, g.fullName, g.relationship, g.phone, g.email]);
  }
}
async function insertStudent(t: Queries, s: StudentInput) {
  const row = await t.get<{ id: number }>(`
    INSERT INTO students (exam_number, first_name, last_name, sex, date_of_birth, address) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [s.examNumber, s.firstName, s.lastName, s.sex, s.dateOfBirth, s.address]);
  if (s.classId) await placeInClass(t, row!.id, s.classId);
  await saveGuardians(t, row!.id, s.guardians);
  return row!.id;
}

export function studentRoutes(db: Db) {
  const r = Router();
  const admin = requireRole('admin');
  const staff = requireRole('admin', 'teacher');

  const find = async (t: Queries, studentId: number) => {
    const s = await t.get<Student>(`${columns} ${from} WHERE s.id = $1`, [studentId]);
    if (!s) throw notFound('That student');
    return s;
  };
  const detail = async (t: Queries, studentId: number) => ({
    ...present(await find(t, studentId)),
    guardians: await t.all(`SELECT full_name AS "fullName", relationship, phone, email FROM guardians WHERE student_id = $1 ORDER BY id`, [studentId]),
  });

  r.get('/students', staff, async (req, res) => {
    const q = z.object({
      search: z.string().trim().max(100).default(''),
      classId: z.union([id, z.literal('none')]).optional(),
      status: z.enum(['active', 'completed', 'transferred', 'withdrawn']).default('active'),
      page,
    }).parse(req.query);
    const pageSize = 50;
    const where = `
      WHERE s.status = $1
        AND ($2::int IS NULL OR e.class_id = $2) AND (NOT $3::boolean OR e.id IS NULL)
        AND (strpos(lower(s.first_name || ' ' || s.last_name), lower($4)) > 0 OR strpos(lower(s.exam_number), lower($4)) > 0)
        AND ($5::int IS NULL OR EXISTS (SELECT 1 FROM teaching_assignments a
          WHERE a.staff_id = $5 AND a.academic_year_id = e.academic_year_id AND a.class_id = e.class_id))`;
    const params = [q.status, typeof q.classId === 'number' ? q.classId : null, q.classId === 'none', q.search,
      req.user!.role === 'teacher' ? req.user!.staffId : null];
    const [count, students] = await Promise.all([
      db.get<{ total: number }>(`SELECT count(*)::int AS total ${from} ${where}`, params),
      db.all<Student>(`${columns} ${from} ${where} ORDER BY lower(s.last_name), lower(s.first_name), s.id LIMIT $6 OFFSET $7`,
        [...params, pageSize, (q.page - 1) * pageSize]),
    ]);
    res.json({ students: students.map(present), total: count!.total, page: q.page, pages: Math.max(1, Math.ceil(count!.total / pageSize)) });
  });

  r.post('/students', admin, async (req, res) => {
    const s = studentInput.parse(req.body);
    const created = await db.tx(async (t) => {
      const newId = await insertStudent(t, s);
      await audit(t, req.user!, 'student.add', `Enrolled ${s.firstName} ${s.lastName} (${s.examNumber})`);
      return detail(t, newId);
    });
    res.status(201).json(created);
  });

  /** Adds a whole class list at once. Nothing is saved if any row is wrong. */
  r.post('/students/import', admin, async (req, res) => {
    const { classId, students } = z.object({
      classId: id,
      students: z.array(z.record(z.string(), z.unknown())).min(1, 'Add at least one student.').max(500, 'Import up to 500 students at a time.'),
    }).parse(req.body);
    await db.tx(async (t) => {
      for (const [i, raw] of students.entries()) {
        const parsed = studentInput.safeParse({ ...raw, classId });
        if (!parsed.success) throw new HttpError(400, 'invalid_input', `Row ${i + 1}: ${parsed.error.issues[0]!.message}`);
        if (await t.get('SELECT 1 FROM students WHERE lower(exam_number) = lower($1)', [parsed.data.examNumber])) {
          throw new HttpError(409, 'duplicate', `Row ${i + 1}: exam number ${parsed.data.examNumber} is already in use.`);
        }
        await insertStudent(t, parsed.data);
      }
      await audit(t, req.user!, 'student.import', `Imported ${students.length} students`);
    });
    res.status(201).json({ added: students.length });
  });

  /**
   * Creates sign-ins and returns the temporary passwords, which cannot be read again.
   * With classId: everyone in the class who has no sign-in yet. With studentId: that student,
   * replacing their password if they already have one.
   */
  r.post('/students/logins', admin, async (req, res) => {
    const input = z.union([z.object({ classId: id }), z.object({ studentId: id })], { error: 'Choose a class or a student.' }).parse(req.body);
    const targets = 'studentId' in input
      ? [await find(db, input.studentId)]
      : await db.all<Student>(`${columns} ${from} WHERE e.class_id = $1 AND s.status = 'active' AND s.user_id IS NULL
          ORDER BY lower(s.last_name), lower(s.first_name) LIMIT 100`, [input.classId]);
    if (targets.some((s) => s.status !== 'active')) throw new HttpError(409, 'not_active', 'Only active students can have a sign-in.');

    const logins = await Promise.all(targets.map(async (student) => {
      const password = temporaryPassword();
      return { student, password, hash: await hashPassword(password) };
    }));
    await db.tx(async (t) => {
      for (const { student: s, hash } of logins) {
        if (s.userId) {
          await t.run('UPDATE users SET password_hash = $1, must_change_password = true WHERE id = $2', [hash, s.userId]);
          await endAllSessions(t, s.userId);
        } else {
          const user = await t.get<{ id: number }>("INSERT INTO users (username, password_hash, role) VALUES ($1, $2, 'student') RETURNING id", [s.examNumber, hash]);
          await t.run('UPDATE students SET user_id = $1 WHERE id = $2', [user!.id, s.id]);
        }
        await t.run('DELETE FROM login_attempts WHERE username = lower($1)', [s.examNumber]);
        await audit(t, req.user!, 'login.issue', `Issued a sign-in for ${s.fullName} (${s.examNumber})`);
      }
    });
    res.json({ logins: logins.map(({ student: s, password }) => ({ fullName: s.fullName, className: s.className, username: s.examNumber, password })) });
  });

  r.get('/students/:id', staff, async (req, res) => {
    const studentId = id.parse(req.params.id);
    await assertSeesStudent(db, req.user!, studentId);
    res.json(await detail(db, studentId));
  });

  r.put('/students/:id', admin, async (req, res) => {
    const studentId = id.parse(req.params.id);
    const s = studentInput.parse(req.body);
    const saved = await db.tx(async (t) => {
      const before = await find(t, studentId);
      if (before.classId && !s.classId) throw new HttpError(400, 'invalid_input', 'Choose a class. If the student has left, change their status instead.');
      await t.run(`UPDATE students SET exam_number = $1, first_name = $2, last_name = $3, sex = $4, date_of_birth = $5, address = $6, status = $7 WHERE id = $8`,
        [s.examNumber, s.firstName, s.lastName, s.sex, s.dateOfBirth, s.address, s.status, studentId]);
      if (s.classId && s.classId !== before.classId) await placeInClass(t, studentId, s.classId);
      await saveGuardians(t, studentId, s.guardians);
      if (before.userId) {
        // The sign-in follows the student: same exam number, and off once they have left.
        await t.run('UPDATE users SET username = $1, is_active = $2 WHERE id = $3', [s.examNumber, s.status === 'active', before.userId]);
        if (s.status !== 'active') await endAllSessions(t, before.userId);
      }
      await audit(t, req.user!, 'student.update', before.status === s.status
        ? `Updated ${s.firstName} ${s.lastName} (${s.examNumber})` : `Marked ${s.firstName} ${s.lastName} (${s.examNumber}) as ${s.status}`);
      return detail(t, studentId);
    });
    res.json(saved);
  });

  r.delete('/students/:id', admin, async (req, res) => {
    const studentId = id.parse(req.params.id);
    await db.tx(async (t) => {
      const s = await find(t, studentId);
      if (await t.get('SELECT 1 FROM results r JOIN enrolments e ON e.id = r.enrolment_id WHERE e.student_id = $1', [studentId])) {
        throw new HttpError(409, 'has_results', 'This student has marks on record. Change their status instead so their history is kept.');
      }
      await t.run('DELETE FROM students WHERE id = $1', [studentId]);
      if (s.userId) await t.run('DELETE FROM users WHERE id = $1', [s.userId]);
      await audit(t, req.user!, 'student.delete', `Deleted ${s.fullName} (${s.examNumber})`);
    });
    res.status(204).end();
  });

  // ---------- Report cards ----------

  /** Every term this person may see for the student, newest first, each with its results. */
  async function report(user: User, studentId: number) {
    await assertSeesStudent(db, user, studentId);
    const student = await detail(db, studentId);
    const rows = await db.all<{
      termId: number; term: string; year: number; published: boolean; className: string;
      subject: string; score: number; teacher: string;
    }>(`
      SELECT t.id AS "termId", 'Term ' || t.number AS term, y.year, t.published_at IS NOT NULL AS published,
             c.name AS "className", sub.name AS subject, r.score, n.full_name AS teacher
      FROM enrolments e JOIN results r ON r.enrolment_id = e.id JOIN terms t ON t.id = r.term_id
      JOIN academic_years y ON y.id = e.academic_year_id JOIN classes c ON c.id = e.class_id
      JOIN subjects sub ON sub.id = r.subject_id JOIN staff_names n ON n.id = r.entered_by
      WHERE e.student_id = $1 AND (t.published_at IS NOT NULL OR $2)
      ORDER BY y.year DESC, t.number DESC, sub.name`, [studentId, user.role !== 'student']);

    const terms = [...Map.groupBy(rows, (row) => row.termId).values()].map((list) => {
      const { termId, term, year, published, className } = list[0]!;
      const avg = average(list.map((x) => x.score))!;
      return {
        termId, term, year, className, published, average: avg, band: bandFor(avg),
        results: list.map((x) => ({ subject: x.subject, score: x.score, band: bandFor(x.score), teacher: x.teacher })),
      };
    });
    return { student, passMark: PASS_MARK, terms };
  }

  r.get('/students/:id/report', staff, async (req, res) => { res.json(await report(req.user!, id.parse(req.params.id))); });
  r.get('/me/report', requireRole('student'), async (req, res) => { res.json(await report(req.user!, req.user!.studentId!)); });

  return r;
}
