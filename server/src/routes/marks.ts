import { Router } from 'express';
import { z } from 'zod';
import { assertTeaches } from '../access.ts';
import { requireRole } from '../auth.ts';
import type { Db, Queries } from '../db.ts';
import { PASS_MARK, bandFor } from '../grading.ts';
import { HttpError, audit, id, notFound } from '../http.ts';

const sheetKey = z.object({ classId: id, subjectId: id, termId: id });
type SheetKey = z.infer<typeof sheetKey>;
const score = z.number({ error: 'Scores must be whole numbers from 0 to 100.' })
  .int('Scores must be whole numbers from 0 to 100.').min(0, 'Scores must be whole numbers from 0 to 100.').max(100, 'Scores must be whole numbers from 0 to 100.');

async function sheetHeader(t: Queries, key: SheetKey, lock = '') {
  const term = await t.get<{ yearId: number; termName: string; locked: boolean }>(`
    SELECT t.academic_year_id AS "yearId", 'Term ' || t.number || ' ' || y.year AS "termName", t.published_at IS NOT NULL AS locked
    FROM terms t JOIN academic_years y ON y.id = t.academic_year_id WHERE t.id = $1 ${lock}`, [key.termId]);
  const names = await t.get<{ className: string; subjectName: string }>(`
    SELECT c.name AS "className", s.name AS "subjectName" FROM classes c, subjects s WHERE c.id = $1 AND s.id = $2`, [key.classId, key.subjectId]);
  if (!term || !names) throw notFound('That mark sheet');
  return { ...term, ...names };
}

/** Active members of the class that year, plus anyone who left but already has a mark. */
const sheetRows = (t: Queries, key: SheetKey, yearId: number) => t.all<{
  enrolmentId: number; studentId: number; examNumber: string; fullName: string; score: number | null;
}>(`
  SELECT e.id AS "enrolmentId", s.id AS "studentId", s.exam_number AS "examNumber",
         s.first_name || ' ' || s.last_name AS "fullName", r.score
  FROM enrolments e JOIN students s ON s.id = e.student_id
  LEFT JOIN results r ON r.enrolment_id = e.id AND r.subject_id = $3 AND r.term_id = $4
  WHERE e.academic_year_id = $1 AND e.class_id = $2 AND (s.status = 'active' OR r.id IS NOT NULL)
  ORDER BY lower(s.last_name), lower(s.first_name), s.id`, [yearId, key.classId, key.subjectId, key.termId]);

export function marksRoutes(db: Db) {
  const r = Router();
  const staff = requireRole('admin', 'teacher');

  async function load(t: Queries, key: SheetKey) {
    const head = await sheetHeader(t, key);
    const rows = await sheetRows(t, key, head.yearId);
    return {
      ...key, ...head, passMark: PASS_MARK,
      rows: rows.map(({ enrolmentId: _, ...row }) => ({ ...row, band: row.score === null ? null : bandFor(row.score) })),
    };
  }

  r.get('/marksheet', staff, async (req, res) => {
    const key = sheetKey.parse(req.query);
    const sheet = await load(db, key);
    await assertTeaches(db, req.user!, sheet.yearId, key.classId, key.subjectId);
    res.json(sheet);
  });

  /** Saves only the entries sent. A null score clears the mark. All or nothing. */
  r.put('/marksheet', staff, async (req, res) => {
    const { entries, ...key } = sheetKey.extend({
      entries: z.array(z.object({ studentId: id, score: score.nullable() })).min(1, 'There are no changes to save.').max(500),
    }).parse(req.body);
    const user = req.user!;

    const saved = await db.tx(async (t) => {
      // Holding the term stops it being published halfway through a save.
      const head = await sheetHeader(t, key, 'FOR SHARE OF t');
      await assertTeaches(t, user, head.yearId, key.classId, key.subjectId);
      if (head.locked) {
        throw new HttpError(409, 'term_published', `${head.termName} results are published, so marks are locked. An administrator can unpublish the term to allow corrections.`);
      }
      // Two people saving the same class take turns, so the log always records the true old value.
      await t.run('SELECT 1 FROM enrolments WHERE academic_year_id = $1 AND class_id = $2 ORDER BY id FOR UPDATE', [head.yearId, key.classId]);
      const rows = new Map((await sheetRows(t, key, head.yearId)).map((row) => [row.studentId, row]));

      for (const entry of entries) {
        const row = rows.get(entry.studentId);
        if (!row) throw new HttpError(409, 'not_on_sheet', 'One of these students is no longer in this class. Reload and try again.');
        if (row.score === entry.score) continue;
        if (entry.score === null) {
          await t.run('DELETE FROM results WHERE enrolment_id = $1 AND subject_id = $2 AND term_id = $3', [row.enrolmentId, key.subjectId, key.termId]);
        } else {
          await t.run(`
            INSERT INTO results (enrolment_id, academic_year_id, subject_id, term_id, score, entered_by) VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT ON CONSTRAINT results_one_mark_key DO UPDATE SET score = excluded.score, entered_by = excluded.entered_by`,
            [row.enrolmentId, head.yearId, key.subjectId, key.termId, entry.score, user.staffId]);
        }
        await audit(t, user, 'mark.change',
          `${row.fullName} (${row.examNumber}), ${head.subjectName}, ${head.termName}: ${row.score ?? 'blank'} → ${entry.score ?? 'blank'}`);
        row.score = entry.score; // keeps the log right if a student appears twice
      }
      return load(t, key);
    });
    res.json(saved);
  });

  return r;
}
