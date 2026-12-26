import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth.ts';
import type { Db, Queries } from '../db.ts';
import { HttpError, audit, id, name, notFound, optionalDate } from '../http.ts';

export interface Term {
  id: number; yearId: number; year: number; name: string; startsOn: string | null; endsOn: string | null; isCurrent: boolean; published: boolean;
}
export const termSql = `
  SELECT t.id, t.academic_year_id AS "yearId", y.year, 'Term ' || t.number AS name, t.starts_on AS "startsOn", t.ends_on AS "endsOn",
         t.is_current AS "isCurrent", t.published_at IS NOT NULL AS published
  FROM terms t JOIN academic_years y ON y.id = t.academic_year_id`;

export function setupRoutes(db: Db) {
  const r = Router();
  const admin = requireRole('admin');

  /** Everything the menus need. Teachers also get the pairs they are allowed to mark. */
  r.get('/school', requireRole('admin', 'teacher'), async (req, res) => {
    const [classes, subjects, years, terms, mine] = await Promise.all([
      db.all(`
        SELECT c.id, c.name, c.level, (SELECT count(*)::int FROM enrolments e JOIN students s ON s.id = e.student_id AND s.status = 'active'
          WHERE e.class_id = c.id AND e.academic_year_id = (SELECT academic_year_id FROM terms WHERE is_current)) AS students
        FROM classes c ORDER BY c.level, c.name`),
      db.all('SELECT id, code, name FROM subjects ORDER BY name'),
      db.all('SELECT id, year FROM academic_years ORDER BY year DESC'),
      db.all<Term>(`${termSql} ORDER BY y.year DESC, t.number`),
      req.user!.role === 'admin' ? null : db.all(`
        SELECT academic_year_id AS "yearId", class_id AS "classId", subject_id AS "subjectId" FROM teaching_assignments WHERE staff_id = $1`, [req.user!.staffId]),
    ]);
    res.json({ classes, subjects, years, terms, myAssignments: mine });
  });

  // ---------- Classes and subjects ----------

  const lists = [
    { path: '/classes', table: 'classes', label: 'class', extra: 'level',
      input: z.object({ name: name('Class name', 50), level: z.coerce.number({ error: 'Enter a level from 1 to 15.' }).int().min(1, 'Enter a level from 1 to 15.').max(15, 'Enter a level from 1 to 15.') }) },
    { path: '/subjects', table: 'subjects', label: 'subject', extra: 'code',
      input: z.object({ name: name('Subject name', 80), code: name('Subject code', 10) }) },
  ] as const;
  for (const { path, table, label, extra, input } of lists) {
    const find = async (t: Queries, itemId: number) => {
      const row = await t.get<{ id: number; name: string }>(`SELECT id, name, ${extra} FROM ${table} WHERE id = $1`, [itemId]);
      if (!row) throw notFound(`That ${label}`);
      return row;
    };
    const values = (body: unknown) => {
      const item = input.parse(body) as { name: string } & Record<string, unknown>;
      return [item.name, item[extra]] as [string, unknown];
    };
    r.post(path, admin, async (req, res) => {
      const item = values(req.body);
      const created = await db.tx(async (t) => {
        await audit(t, req.user!, 'setup.add', `Added ${label} ${item[0]}`);
        return t.get(`INSERT INTO ${table} (name, ${extra}) VALUES ($1, $2) RETURNING id, name, ${extra}`, item);
      });
      res.status(201).json(created);
    });
    r.put(`${path}/:id`, admin, async (req, res) => {
      const item = values(req.body);
      const saved = await db.tx(async (t) => {
        const before = await find(t, id.parse(req.params.id));
        await t.run(`UPDATE ${table} SET name = $1, ${extra} = $2 WHERE id = $3`, [...item, before.id]);
        await audit(t, req.user!, 'setup.update', `Changed ${label} ${before.name}${before.name === item[0] ? '' : ` to ${item[0]}`}`);
        return find(t, before.id);
      });
      res.json(saved);
    });
    r.delete(`${path}/:id`, admin, async (req, res) => {
      await db.tx(async (t) => {
        const item = await find(t, id.parse(req.params.id));
        await t.run(`DELETE FROM ${table} WHERE id = $1`, [item.id]);
        await audit(t, req.user!, 'setup.delete', `Deleted ${label} ${item.name}`);
      });
      res.status(204).end();
    });
  }

  // ---------- Years and terms ----------

  /** Creates the year with its terms, and carries teaching over from the year before. */
  r.post('/years', admin, async (req, res) => {
    const { year, terms } = z.object({
      year: z.coerce.number({ error: 'Enter a year.' }).int().min(2000, 'Enter a year from 2000 on.').max(2100, 'Enter a year up to 2100.'),
      terms: z.coerce.number().int().min(1).max(4, 'A year can have up to four terms.').default(3),
    }).parse(req.body);
    const created = await db.tx(async (t) => {
      const row = await t.get<{ id: number }>('INSERT INTO academic_years (year) VALUES ($1) RETURNING id', [year]);
      await t.run('INSERT INTO terms (academic_year_id, number) SELECT $1, generate_series(1, $2::int)', [row!.id, terms]);
      await t.run(`UPDATE terms SET is_current = true WHERE academic_year_id = $1 AND number = 1 AND NOT EXISTS (SELECT 1 FROM terms WHERE is_current)`, [row!.id]);
      await t.run(`
        INSERT INTO teaching_assignments (staff_id, academic_year_id, class_id, subject_id)
        SELECT a.staff_id, $1, a.class_id, a.subject_id FROM teaching_assignments a
        JOIN staff s ON s.id = a.staff_id JOIN users u ON u.id = s.user_id AND u.is_active
        WHERE a.academic_year_id = (SELECT id FROM academic_years WHERE year < $2 ORDER BY year DESC LIMIT 1)`, [row!.id, year]);
      await audit(t, req.user!, 'setup.add', `Added academic year ${year} with ${terms} terms`);
      return { id: row!.id, year };
    });
    res.status(201).json(created);
  });

  r.delete('/years/:id', admin, async (req, res) => {
    await db.tx(async (t) => {
      const row = await t.get<{ year: number }>('DELETE FROM academic_years WHERE id = $1 RETURNING year', [id.parse(req.params.id)]);
      if (!row) throw notFound('That year');
      await audit(t, req.user!, 'setup.delete', `Deleted academic year ${row.year}`);
    });
    res.status(204).end();
  });

  r.patch('/terms/:id', admin, async (req, res) => {
    const termId = id.parse(req.params.id);
    const change = z.object({
      isCurrent: z.literal(true).optional(),
      published: z.boolean().optional(),
      dates: z.object({ startsOn: optionalDate('Start date'), endsOn: optionalDate('End date') }).optional(),
    }).parse(req.body);
    const saved = await db.tx(async (t) => {
      const term = await t.get<Term>(`${termSql} WHERE t.id = $1 FOR UPDATE OF t`, [termId]);
      if (!term) throw notFound('That term');
      const label = `${term.name} ${term.year}`;
      if (change.isCurrent) {
        await t.run('UPDATE terms SET is_current = false WHERE is_current');
        await t.run('UPDATE terms SET is_current = true WHERE id = $1', [termId]);
        await audit(t, req.user!, 'term.current', `Made ${label} the current term`);
      }
      if (change.published !== undefined && change.published !== term.published) {
        await t.run('UPDATE terms SET published_at = CASE WHEN $1::boolean THEN now() END WHERE id = $2', [change.published, termId]);
        await audit(t, req.user!, 'term.publish', `${change.published ? 'Published' : 'Unpublished'} results for ${label}`);
      }
      if (change.dates) {
        await t.run('UPDATE terms SET starts_on = $1, ends_on = $2 WHERE id = $3', [change.dates.startsOn, change.dates.endsOn, termId]);
        await audit(t, req.user!, 'setup.update', `Set the dates of ${label}`);
      }
      return t.get<Term>(`${termSql} WHERE t.id = $1`, [termId]);
    });
    res.json(saved);
  });

  /**
   * End of year. Moves a whole class into a class in a later year, or, with no toClassId,
   * marks them as having completed school. Anyone already placed in the later year is skipped.
   */
  r.post('/promotions', admin, async (req, res) => {
    const p = z.object({
      fromYearId: id, fromClassId: id,
      toYearId: id.nullable().default(null), toClassId: id.nullable().default(null),
    }).parse(req.body);
    const moved = await db.tx(async (t) => {
      const cls = await t.get<{ name: string }>('SELECT name FROM classes WHERE id = $1', [p.fromClassId]);
      const yearOf = async (yearId: number) => (await t.get<{ year: number }>('SELECT year FROM academic_years WHERE id = $1', [yearId]))?.year;
      const fromYear = await yearOf(p.fromYearId);
      if (!cls || !fromYear) throw notFound('That class');

      if (p.toClassId === null) {
        const left = await t.all<{ userId: number | null }>(`
          UPDATE students s SET status = 'completed' FROM enrolments e
          WHERE e.student_id = s.id AND e.academic_year_id = $1 AND e.class_id = $2 AND s.status = 'active'
            AND NOT EXISTS (SELECT 1 FROM enrolments l JOIN academic_years y ON y.id = l.academic_year_id WHERE l.student_id = s.id AND y.year > $3)
          RETURNING s.user_id AS "userId"`, [p.fromYearId, p.fromClassId, fromYear]);
        const accounts = left.map((s) => s.userId).filter((u) => u !== null);
        await t.run('UPDATE users SET is_active = false WHERE id = ANY($1)', [accounts]);
        await t.run('DELETE FROM sessions WHERE user_id = ANY($1)', [accounts]);
        await audit(t, req.user!, 'student.promote', `Marked ${left.length} students of ${cls.name} ${fromYear} as completed`);
        return left.length;
      }

      const toYear = p.toYearId && await yearOf(p.toYearId);
      if (!toYear || toYear <= fromYear) throw new HttpError(400, 'invalid_input', 'Choose a later year to move the class into.');
      const count = await t.run(`
        INSERT INTO enrolments (student_id, academic_year_id, class_id)
        SELECT e.student_id, $3, $4 FROM enrolments e JOIN students s ON s.id = e.student_id AND s.status = 'active'
        WHERE e.academic_year_id = $1 AND e.class_id = $2
        ON CONFLICT ON CONSTRAINT enrolments_student_year_key DO NOTHING`, [p.fromYearId, p.fromClassId, p.toYearId, p.toClassId]);
      const to = await t.get<{ name: string }>('SELECT name FROM classes WHERE id = $1', [p.toClassId]);
      await audit(t, req.user!, 'student.promote', `Moved ${count} students from ${cls.name} ${fromYear} to ${to!.name} ${toYear}`);
      return count;
    });
    res.json({ moved });
  });

  return r;
}
