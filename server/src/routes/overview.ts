import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth.ts';
import type { Db } from '../db.ts';
import { BAND_NAMES, PASS_MARK, average, bandFor } from '../grading.ts';
import { id, notFound } from '../http.ts';
import { type Term, termSql } from './setup.ts';

interface Mark { studentId: number; fullName: string; className: string; subject: string; score: number }

export function overviewRoutes(db: Db) {
  const r = Router();

  /** Administrators see the whole school; teachers see only the classes and subjects they teach. */
  r.get('/dashboard', requireRole('admin', 'teacher'), async (req, res) => {
    const { termId } = z.object({ termId: id.optional() }).parse(req.query);
    const teacher = req.user!.role === 'teacher' ? req.user!.staffId : null;
    const term = await db.get<Term>(termId ? `${termSql} WHERE t.id = $1` : `${termSql} ORDER BY t.is_current DESC, y.year DESC, t.number LIMIT 1`,
      termId ? [termId] : []);
    if (termId && !term) throw notFound('That term');
    const base = { term: term ?? null, passMark: PASS_MARK };
    if (!term) {
      return void res.json({ ...base, students: 0, average: null, marksEntered: 0, marksExpected: 0, bands: [], subjects: [], topStudents: [], needSupport: [], sheets: [] });
    }

    const [count, marks, sheets] = await Promise.all([
      db.get<{ students: number }>(`
        SELECT count(*)::int AS students FROM enrolments e JOIN students s ON s.id = e.student_id AND s.status = 'active'
        WHERE e.academic_year_id = $1 AND ($2::int IS NULL OR EXISTS (
          SELECT 1 FROM teaching_assignments a WHERE a.staff_id = $2 AND a.academic_year_id = e.academic_year_id AND a.class_id = e.class_id))`,
        [term.yearId, teacher]),
      db.all<Mark>(`
        SELECT s.id AS "studentId", s.first_name || ' ' || s.last_name AS "fullName", c.name AS "className", sub.name AS subject, r.score
        FROM results r JOIN enrolments e ON e.id = r.enrolment_id JOIN students s ON s.id = e.student_id
        JOIN classes c ON c.id = e.class_id JOIN subjects sub ON sub.id = r.subject_id
        WHERE r.term_id = $1 AND ($2::int IS NULL OR EXISTS (
          SELECT 1 FROM teaching_assignments a WHERE a.staff_id = $2 AND a.academic_year_id = e.academic_year_id
            AND a.class_id = e.class_id AND a.subject_id = r.subject_id))`, [term.id, teacher]),
      // One row per class and subject that somebody teaches, with how far mark entry has got.
      db.all<{ classId: number; subjectId: number; className: string; subjectName: string; teachers: string; entered: number; total: number }>(`
        WITH taught AS (
          SELECT a.class_id, a.subject_id, string_agg(n.full_name, ', ' ORDER BY n.full_name) AS teachers
          FROM teaching_assignments a JOIN staff_names n ON n.id = a.staff_id
          WHERE a.academic_year_id = $1 AND ($3::int IS NULL OR a.staff_id = $3)
          GROUP BY a.class_id, a.subject_id)
        SELECT c.id AS "classId", sub.id AS "subjectId", c.name AS "className", sub.name AS "subjectName", taught.teachers, n.entered, n.total
        FROM taught JOIN classes c ON c.id = taught.class_id JOIN subjects sub ON sub.id = taught.subject_id
        CROSS JOIN LATERAL (
          SELECT count(r.id)::int AS entered, count(*)::int AS total
          FROM enrolments e JOIN students s ON s.id = e.student_id
          LEFT JOIN results r ON r.enrolment_id = e.id AND r.subject_id = taught.subject_id AND r.term_id = $2
          WHERE e.academic_year_id = $1 AND e.class_id = taught.class_id AND (s.status = 'active' OR r.id IS NOT NULL)) n
        ORDER BY c.level, c.name, sub.name`, [term.yearId, term.id, teacher]),
    ]);

    const summarise = (list: Mark[]) => average(list.map((m) => m.score))!;
    const subjects = [...Map.groupBy(marks, (m) => m.subject)]
      .map(([subject, list]) => ({ subject, average: summarise(list), count: list.length }))
      .sort((a, b) => b.average - a.average);
    const byStudent = [...Map.groupBy(marks, (m) => m.studentId).values()]
      .map((list) => ({ studentId: list[0]!.studentId, fullName: list[0]!.fullName, className: list[0]!.className, average: summarise(list), subjects: list.length }))
      .sort((a, b) => b.average - a.average || a.fullName.localeCompare(b.fullName));

    res.json({
      ...base,
      students: count!.students,
      average: average(marks.map((m) => m.score)),
      marksEntered: sheets.reduce((n, s) => n + s.entered, 0),
      marksExpected: sheets.reduce((n, s) => n + s.total, 0),
      bands: BAND_NAMES.map((name) => ({ name, count: marks.filter((m) => bandFor(m.score) === name).length })),
      subjects,
      topStudents: byStudent.filter((s) => s.average >= PASS_MARK).slice(0, 5),
      needSupport: byStudent.filter((s) => s.average < PASS_MARK).reverse().slice(0, 8),
      sheets,
    });
  });

  return r;
}
