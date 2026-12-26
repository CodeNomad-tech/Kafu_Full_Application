// Runs against TEST_DATABASE_URL, which "npm run db:setup" creates. Everything in that database is erased first.
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { createStaff } from '../src/accounts.ts';
import { createApp } from '../src/app.ts';
import { hashPassword } from '../src/auth.ts';
import '../src/config.ts';
import { type Db, connect, migrate } from '../src/db.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) {
  throw new Error('Set TEST_DATABASE_URL to a database whose name ends in _test. "npm run db:setup" does this for you.');
}

let db: Db;
let server: Server;
let base: string;
const PASSWORD = 'correct horse battery';
type Call = (method: string, path: string, body?: unknown, headers?: Record<string, string>) => ReturnType<typeof call>;
let admin: Call, teacher: Call, pupil: Call;

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'kafumbwe', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}
async function ok(promise: ReturnType<typeof call>) {
  const res = await promise;
  assert.ok(res.status < 300, `${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}
async function signIn(username: string, password = PASSWORD): Promise<Call> {
  const res = await call('POST', '/auth/login', { username, password });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
  return (method, path, body, headers = {}) => call(method, path, body, { cookie, ...headers });
}

const student = (examNumber: string, firstName: string, lastName: string, classId: number | null, more = {}) =>
  ({ examNumber, firstName, lastName, sex: 'female', classId, ...more });
const sheet = { classId: 1, subjectId: 2, termId: 1 };
const sheetUrl = (s = sheet) => `/marksheet?classId=${s.classId}&subjectId=${s.subjectId}&termId=${s.termId}`;

before(async () => {
  db = connect(url);
  await db.run('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate(db);
  const hash = await hashPassword(PASSWORD);
  const details = { title: null, employeeNumber: null, phone: null, email: null };
  await db.tx(async (t) => {
    await createStaff(t, { ...details, username: 'admin', firstName: 'Ada', lastName: 'Min', role: 'admin' }, hash);
    await createStaff(t, { ...details, username: 'zulu', title: 'Mr.', firstName: 'Brighton', lastName: 'Zulu', role: 'teacher' }, hash);
    await createStaff(t, { ...details, username: 'lockme', firstName: 'Lock', lastName: 'Me', role: 'teacher' }, hash);
    await t.run('UPDATE users SET must_change_password = false');
  });
  await new Promise<void>((resolve) => { server = createApp(db).listen(0, '127.0.0.1', () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

  // The school is built through the API, starting from an empty database.
  [admin, teacher] = await Promise.all([signIn('admin'), signIn('zulu')]);
  assert.equal((await ok(admin('GET', '/dashboard'))).term, null);
  assert.equal((await admin('POST', '/classes', { name: 'Form 1', level: 8 })).status, 201);
  assert.equal((await admin('POST', '/students', student('001', 'Alice', 'Mumba', 1))).body.error.code, 'no_year');
  await ok(admin('POST', '/years', { year: 2026 }));
  await ok(admin('POST', '/classes', { name: 'Form 2', level: 9 }));
  await ok(admin('POST', '/subjects', { name: 'English', code: 'ENG' }));
  await ok(admin('POST', '/subjects', { name: 'Mathematics', code: 'MAT' }));
  const ids = [];
  for (const s of [student('001', 'Alice', 'Mumba', 1), student('002', 'Bob', 'Chisenga', 2), student('003', 'Jane', 'Phiri', 1)]) {
    ids.push((await ok(admin('POST', '/students', s))).id);
  }
  assert.equal(ids[2] - ids[0], 2);
  S = { alice: ids[0], bob: ids[1], jane: ids[2] };
  await ok(admin('PUT', '/staff/2/assignments', { assignments: [{ classId: 1, subjectId: 2 }] }));
  const { logins } = await ok(admin('POST', '/students/logins', { studentId: S.alice }));
  const first = await signIn('001', logins[0].password);
  assert.equal((await first('POST', '/auth/change-password', { currentPassword: logins[0].password, newPassword: PASSWORD })).status, 200);
  pupil = await signIn('001');
});
let S: { alice: number; bob: number; jane: number };
after(async () => { server.close(); server.closeAllConnections(); await db.close(); });

test('every data route refuses callers who are not signed in', async () => {
  const routes = [
    ['GET', '/dashboard'], ['GET', '/school'], ['GET', '/students'], ['GET', '/students/1'], ['GET', '/students/1/report'], ['GET', '/me/report'],
    ['GET', '/staff'], ['GET', '/audit'], ['GET', sheetUrl()], ['PUT', '/marksheet'], ['POST', '/students'],
    ['POST', '/students/import'], ['POST', '/students/logins'], ['PUT', '/students/1'], ['DELETE', '/students/1'],
    ['POST', '/staff'], ['PUT', '/staff/2'], ['POST', '/staff/2/reset-password'], ['PUT', '/staff/2/assignments'],
    ['POST', '/classes'], ['PUT', '/classes/1'], ['DELETE', '/classes/1'], ['POST', '/subjects'], ['DELETE', '/subjects/1'],
    ['POST', '/years'], ['DELETE', '/years/1'], ['PATCH', '/terms/1'], ['POST', '/promotions'], ['POST', '/auth/change-password'],
  ] as const;
  await Promise.all(routes.map(async ([method, path]) =>
    assert.equal((await call(method, path, method === 'GET' ? undefined : {})).status, 401, `${method} ${path}`)));
});

test('teachers and students cannot reach administrator routes', async () => {
  for (const who of [teacher, pupil]) {
    for (const [method, path] of [['GET', '/staff'], ['GET', '/audit'], ['POST', '/students'], ['PUT', '/students/1'], ['DELETE', '/students/1'],
      ['POST', '/students/logins'], ['POST', '/staff'], ['PATCH', '/terms/1'], ['POST', '/classes'], ['POST', '/promotions']] as const) {
      assert.equal((await who(method, path, method === 'GET' ? undefined : {})).status, 403, `${method} ${path}`);
    }
  }
  for (const path of ['/dashboard', '/students', `/students/${S.bob}/report`, sheetUrl()]) assert.equal((await pupil('GET', path)).status, 403, path);
});

test('the session cookie is protected and only a hash of it is stored', async () => {
  const res = await call('POST', '/auth/login', { username: 'ADMIN', password: PASSWORD });
  const cookie = res.headers.get('set-cookie')!;
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.deepEqual(Object.keys(res.body), ['user']);
  assert.equal(await db.get('SELECT 1 FROM sessions WHERE token_hash = $1', [cookie.match(/session=([^;]+)/)![1]]), undefined);
});

test('state-changing requests need the CSRF header', async () => {
  assert.equal((await admin('POST', '/classes', { name: 'X', level: 1 }, { 'X-Requested-With': '' })).status, 403);
});

test('sessions expire when idle', async () => {
  const s = await signIn('zulu');
  assert.ok((await s('GET', '/auth/me')).body.user);
  await db.run("UPDATE sessions SET last_seen_at = now() - interval '3 hours' WHERE created_at = (SELECT max(created_at) FROM sessions)");
  assert.equal((await s('GET', '/auth/me')).body.user, null);
});

test('unknown user and wrong password look the same, and repeated failures lock the username', async () => {
  const unknown = await call('POST', '/auth/login', { username: 'nobody', password: 'x' });
  const wrong = await call('POST', '/auth/login', { username: 'lockme', password: 'x' });
  assert.equal(unknown.status, 401);
  assert.deepEqual(unknown.body, wrong.body);
  const tries = await Promise.all(Array.from({ length: 10 }, () => call('POST', '/auth/login', { username: 'LockMe', password: 'x' })));
  assert.equal(tries.filter((t) => t.status === 401).length, 7);
  assert.equal((await call('POST', '/auth/login', { username: 'lockme', password: PASSWORD })).status, 429);
});

test('a temporary password only allows choosing a new one, and changing it ends other sessions', async () => {
  const { login } = await ok(admin('POST', '/staff', { username: 'new.teacher', firstName: 'New', lastName: 'Teacher', role: 'teacher', email: '' }));
  const other = await signIn('new.teacher', login.password);
  const s = await signIn('new.teacher', login.password);
  assert.equal((await s('GET', '/dashboard')).body.error.code, 'password_change_required');
  assert.equal((await s('POST', '/auth/change-password', { currentPassword: login.password, newPassword: 'pass123' })).status, 400);
  assert.equal((await s('POST', '/auth/change-password', { currentPassword: login.password, newPassword: 'blue river stone' })).status, 200);
  assert.equal((await other('GET', '/auth/me')).body.user, null);
});

test('student records keep personal details and guardians', async () => {
  const saved = await ok(admin('PUT', `/students/${S.bob}`, student('002', 'Bob', 'Chisenga', 2, {
    sex: 'male', dateOfBirth: '2010-02-28', address: 'Katete', guardians: [{ fullName: 'Mary Chisenga', relationship: 'Mother', phone: '+260 977 000 000', email: '' }],
  })));
  assert.equal(saved.dateOfBirth, '2010-02-28');
  assert.deepEqual(saved.guardians, [{ fullName: 'Mary Chisenga', relationship: 'Mother', phone: '+260 977 000 000', email: null }]);
  for (const bad of [{ dateOfBirth: '2010-02-30' }, { dateOfBirth: '2999-01-01' }, { sex: 'x' }, { firstName: ' ' }, { guardians: [{ fullName: 'A', relationship: 'Aunt', phone: 'call me' }] }]) {
    assert.equal((await admin('PUT', `/students/${S.bob}`, student('002', 'Bob', 'Chisenga', 2, bad))).status, 400, JSON.stringify(bad));
  }
});

test('teachers mark only their own class and subject', async () => {
  const saved = await ok(teacher('PUT', '/marksheet', { ...sheet, entries: [{ studentId: S.alice, score: 85 }, { studentId: S.jane, score: 41 }] }));
  assert.deepEqual(saved.rows.map((r: { score: number; band: string }) => [r.score, r.band]), [[85, 'Distinction'], [41, 'Below pass']]);
  assert.equal((await teacher('PUT', '/marksheet', { ...sheet, subjectId: 1, entries: [{ studentId: S.alice, score: 9 }] })).status, 403);
  assert.equal((await teacher('PUT', '/marksheet', { ...sheet, classId: 2, entries: [{ studentId: S.bob, score: 9 }] })).status, 403);
  assert.equal((await teacher('PUT', '/marksheet', { ...sheet, entries: [{ studentId: S.bob, score: 9 }] })).status, 409);
  assert.equal((await teacher('GET', `/students/${S.bob}/report`)).status, 403);
  assert.equal((await teacher('GET', `/students/${S.bob}`)).status, 403);
  assert.deepEqual((await teacher('GET', '/students')).body.students.map((s: { id: number }) => s.id), [S.alice, S.jane]);
  const dash = await ok(teacher('GET', '/dashboard'));
  assert.deepEqual([dash.students, dash.marksEntered, dash.marksExpected, dash.average], [2, 2, 2, 63]);
});

test('bad scores are rejected and nothing from that save is kept', async () => {
  for (const score of [101, -1, 50.5, '70']) {
    assert.equal((await teacher('PUT', '/marksheet', { ...sheet, entries: [{ studentId: S.alice, score: 12 }, { studentId: S.jane, score }] })).status, 400);
  }
  assert.equal((await teacher('PUT', '/marksheet', { ...sheet, entries: [{ studentId: S.alice, score: 12 }, { studentId: S.bob, score: 5 }] })).status, 409);
  assert.equal((await teacher('GET', sheetUrl())).body.rows[0].score, 85);
});

test('simultaneous saves leave a truthful history', async () => {
  await Promise.all([50, 60, 70].map((score) => ok(teacher('PUT', '/marksheet', { ...sheet, entries: [{ studentId: S.jane, score }] }))));
  const log = (await ok(admin('GET', '/audit'))).entries.slice(0, 3).reverse().map((e: { summary: string }) => e.summary.match(/(\w+) → (\w+)$/)!.slice(1));
  assert.equal(log[0][0], '41');
  assert.equal(log[1][0], log[0][1]);
  assert.equal(log[2][0], log[1][1]);
});

test('students see results only once the term is published, and publishing locks marks', async () => {
  assert.deepEqual((await pupil('GET', '/me/report')).body.terms, []);
  await ok(admin('PATCH', '/terms/1', { published: true }));
  const report = await ok(pupil('GET', '/me/report'));
  assert.equal(report.student.fullName, 'Alice Mumba');
  assert.deepEqual([report.terms[0].average, report.terms[0].results[0].teacher], [85, 'Mr. Brighton Zulu']);
  assert.equal((await teacher('PUT', '/marksheet', { ...sheet, entries: [{ studentId: S.alice, score: 99 }] })).body.error.code, 'term_published');
  await ok(admin('PATCH', '/terms/1', { published: false }));
  assert.deepEqual((await pupil('GET', '/me/report')).body.terms, []);
});

test('a new year keeps history: marks stay with the class they were earned in', async () => {
  const year = await ok(admin('POST', '/years', { year: 2027, terms: 2 }));
  assert.equal((await ok(admin('POST', '/promotions', { fromYearId: 1, fromClassId: 1, toYearId: year.id, toClassId: 2 }))).moved, 2);
  assert.equal((await ok(admin('POST', '/promotions', { fromYearId: 1, fromClassId: 1, toYearId: year.id, toClassId: 2 }))).moved, 0);
  const { terms } = await ok(admin('GET', '/school'));
  const term = terms.find((t: { year: number }) => t.year === 2027);
  await ok(admin('PATCH', `/terms/${term.id}`, { isCurrent: true }));

  assert.equal((await ok(admin('GET', `/students/${S.alice}`))).className, 'Form 2');
  assert.equal((await ok(admin('GET', `/students/${S.alice}/report`))).terms[0].className, 'Form 1');
  assert.deepEqual((await ok(admin('GET', '/students?classId=none'))).students.map((s: { id: number }) => s.id), [S.bob]);
  // Teaching was carried forward, so last year's sheet and this year's are both open to the same teacher.
  assert.equal((await teacher('GET', sheetUrl())).status, 200);
  assert.equal((await teacher('GET', sheetUrl({ ...sheet, termId: term.id }))).status, 200);

  assert.equal((await ok(admin('POST', '/promotions', { fromYearId: year.id, fromClassId: 2 }))).moved, 2);
  assert.equal((await ok(admin('GET', `/students/${S.alice}`))).status, 'completed');
  assert.equal((await pupil('GET', '/auth/me')).body.user, null);
  await ok(admin('PATCH', '/terms/1', { isCurrent: true }));
});

test('import is all-or-nothing', async () => {
  const count = async () => (await db.get<{ n: number }>('SELECT count(*)::int AS n FROM students'))!.n;
  const start = await count();
  const bad = await admin('POST', '/students/import', { classId: 1, students: [student('100', 'A', 'B', 1), student('001', 'Dup', 'Licate', 1)] });
  assert.equal(bad.status, 409);
  assert.match(bad.body.error.message, /Row 2/);
  assert.equal(await count(), start);
  await ok(admin('POST', '/students/import', { classId: 1, students: [student('100', 'A', 'B', 1)] }));
});

test('a student who leaves can no longer sign in', async () => {
  const { logins } = await ok(admin('POST', '/students/logins', { studentId: S.bob }));
  const s = await signIn('002', logins[0].password);
  await ok(admin('PUT', `/students/${S.bob}`, student('002', 'Bob', 'Chisenga', 2, { status: 'transferred' })));
  assert.equal((await s('GET', '/auth/me')).body.user, null);
  assert.equal((await call('POST', '/auth/login', { username: '002', password: logins[0].password })).status, 401);
  assert.equal((await admin('DELETE', `/students/${S.bob}`)).status, 204);
});

test('records in use are protected, and duplicates are explained', async () => {
  assert.equal((await admin('DELETE', `/students/${S.jane}`)).body.error.code, 'has_results');
  for (const path of ['/classes/1', '/subjects/2', '/years/1']) assert.equal((await admin('DELETE', path)).body.error.code, 'in_use', path);
  assert.equal((await admin('PUT', '/staff/1', { firstName: 'Ada', lastName: 'Min', role: 'admin', active: false })).body.error.code, 'own_account');
  assert.match((await admin('POST', '/classes', { name: 'form 1', level: 8 })).body.error.message, /already a class/);
  assert.match((await admin('POST', '/students', student('001', 'X', 'Y', 1))).body.error.message, /exam number is already/);
  assert.equal((await admin('PATCH', '/terms/1', { dates: { startsOn: '2026-05-01', endsOn: '2026-01-01' } })).status, 400);
});

test('the database itself refuses inconsistent data', async () => {
  const enrolment = await db.get<{ id: number }>('SELECT id FROM enrolments WHERE academic_year_id = 1 LIMIT 1');
  const later = await db.get<{ id: number; year: number }>('SELECT id, academic_year_id AS year FROM terms WHERE academic_year_id <> 1 LIMIT 1');
  const insert = (year: number, term: number, score: number) => db.run(
    'INSERT INTO results (enrolment_id, academic_year_id, subject_id, term_id, score, entered_by) VALUES ($1, $2, 1, $3, $4, 1)', [enrolment!.id, year, term, score]);
  await assert.rejects(insert(1, later!.id, 50), /results_term_fkey/);
  await assert.rejects(insert(later!.year, later!.id, 50), /results_enrolment_fkey/);
  await assert.rejects(insert(1, 1, 101), /check constraint/);
  await assert.rejects(db.run('UPDATE terms SET is_current = true'), /terms_one_current/);
  await assert.rejects(db.run("UPDATE audit_log SET summary = 'nothing happened'"), /cannot be changed/);
  await assert.rejects(db.run('DELETE FROM audit_log'), /cannot be changed/);
});

test('restarting keeps every record', async () => {
  const count = async () => (await db.get<{ n: number }>('SELECT count(*)::int AS n FROM students'))!.n;
  const start = await count();
  await Promise.all([migrate(db), migrate(db)]);
  assert.equal(await count(), start);
});
