# Kafumbwe Grade Book

A website for marks, students and report cards at Kafumbwe Secondary School.

| Folder | What it is | Built with |
|---|---|---|
| `web/` | The website | React, Vite |
| `server/` | The API and all access rules | Node.js, Express, TypeScript |
| `server/db/migrations/` | The database design | PostgreSQL |

## Get started

You need [Node.js](https://nodejs.org) 24 or newer and [PostgreSQL](https://www.postgresql.org/download/) 14 or newer, running.

```bash
npm install
npm run setup      # installs the server and the website
npm run db:setup   # creates the database; asks for your PostgreSQL password
npm run dev        # then open http://localhost:5173
```

`db:setup` creates an empty database, saves the connection to `server/.env`, and prints a username and temporary password for the first administrator. It never deletes anything, so it is safe to run again. If your PostgreSQL is elsewhere or uses another user, set `PGHOST`, `PGPORT` or `PGUSER` first.

Locked out? `npm run create-admin -- admin` gives that administrator a new temporary password. `npm run create-admin -- j.banda Jane Banda` adds another one.

## Fill in the school, in this order

1. **School setup:** add the academic year (its terms are created for you), then classes and subjects.
2. **Staff:** add teachers and choose what each one teaches.
3. **Students:** enrol them one at a time or import a class list, then use *Class sign-ins* to print usernames and temporary passwords.
4. **Enter marks:** teachers fill in their classes. The overview shows how far each has got.
5. **School setup > Publish results:** students can now see their marks, and the marks are locked. Unpublish the term to correct a mistake.
6. **At the end of the year:** add the next year, use *Move a class up* for each class, then make its first term current.

## Who can do what

| | Administrator | Teacher | Student |
|---|---|---|---|
| Enter marks | Every class | Only classes and subjects assigned to them | No |
| See student records and report cards | Every student | Students in classes they teach | Their own, once published |
| Manage students, staff, classes and years | Yes | No | No |
| Activity log | Yes | No | No |

## The database

```
users ──< sessions            academic_years ──< terms
  │                                 │              │
  ├── staff ──< teaching_assignments (year, class, subject)
  │                                 │              │
  └── students ──< enrolments (year, class) ──< results (term, subject, score, entered by)
         └──< guardians

audit_log   every change, append-only
```

- `users` holds sign-in details only. Personal details live in `staff` and `students`.
- A student has one enrolment per year, so moving up a class never rewrites history.
- The database itself refuses a second mark for the same student, subject and term, a score outside 0 to 100, a mark in a term from the wrong year, two current terms, and any edit to the activity log.

To change the design, add a file such as `server/db/migrations/002_add_houses.sql`. It runs once at the next start and existing records are kept. Never edit a migration that has already run.

Grades: Distinction 75 and above, Merit 60 to 74, Credit 50 to 59, Below pass under 50. To change the scale, edit `server/src/grading.ts`.

## Security

- Passwords are stored as salted scrypt hashes. There are no default passwords.
- Sessions use an HttpOnly, SameSite=Strict cookie and end after 2 idle hours or 12 hours in total.
- Eight failed sign-ins lock a username for 15 minutes.
- The server checks every request against the table above and validates all input.
- The application connects to PostgreSQL with its own limited login, not as `postgres`.

## Run it for real

1. Run `npm run db:setup` on the server, then add `NODE_ENV=production` to `server/.env`. See `server/.env.example` for the other settings.
2. Run `npm run build`, then `npm start`. One server delivers the website and the API on port 3004.
3. Put it behind HTTPS, for example with Caddy or nginx, and set `TRUST_PROXY=1`. In production, sign-in only works over HTTPS (or on `localhost`).
4. Back up daily and keep copies on another machine: `pg_dump -Fc -U postgres kafumbwe > kafumbwe.dump`

## Develop

```bash
npm test           # erases and rebuilds the kafumbwe_test database, never the real one
npm run typecheck  # the website is checked by npm run build
```
