import type { User } from './auth.ts';
import type { Queries } from './db.ts';
import { forbidden } from './http.ts';

/** Teachers may only touch the class and subject pairs assigned to them for that year. */
export async function assertTeaches(t: Queries, user: User, yearId: number, classId: number, subjectId: number) {
  if (user.role === 'admin') return;
  const ok = user.role === 'teacher' && await t.get(`
    SELECT 1 FROM teaching_assignments WHERE staff_id = $1 AND academic_year_id = $2 AND class_id = $3 AND subject_id = $4`,
    [user.staffId, yearId, classId, subjectId]);
  if (!ok) throw forbidden('You are not assigned to this class and subject. An administrator can assign you.');
}

/** Teachers may open the records of students in any class they teach, in the year they teach it. */
export async function assertSeesStudent(t: Queries, user: User, studentId: number) {
  if (user.role === 'admin' || (user.role === 'student' && user.studentId === studentId)) return;
  const ok = user.role === 'teacher' && await t.get(`
    SELECT 1 FROM enrolments e
    JOIN teaching_assignments a ON a.academic_year_id = e.academic_year_id AND a.class_id = e.class_id
    WHERE e.student_id = $1 AND a.staff_id = $2`, [studentId, user.staffId]);
  if (!ok) throw forbidden('This student is not in a class you teach.');
}
