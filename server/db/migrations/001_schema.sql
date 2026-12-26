-- Kafumbwe Grade Book: complete schema.
-- Never edit this file once it has run anywhere. Add 002_..., 003_... instead.

CREATE TYPE user_role      AS ENUM ('admin', 'teacher', 'student');
CREATE TYPE sex            AS ENUM ('female', 'male');
CREATE TYPE student_status AS ENUM ('active', 'completed', 'transferred', 'withdrawn');

-- ============================== People ==============================

-- Sign-in details only. Who the person is lives in staff or students.
CREATE TABLE users (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username             text NOT NULL CHECK (btrim(username) <> ''),
  password_hash        text NOT NULL,
  role                 user_role NOT NULL,
  must_change_password boolean NOT NULL DEFAULT true,
  is_active            boolean NOT NULL DEFAULT true,
  last_login_at        timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_key ON users (lower(username));

CREATE TABLE staff (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         integer NOT NULL CONSTRAINT staff_user_key UNIQUE REFERENCES users (id),
  employee_number text CONSTRAINT staff_employee_number_key UNIQUE,
  title           text,
  first_name      text NOT NULL CHECK (btrim(first_name) <> ''),
  last_name       text NOT NULL CHECK (btrim(last_name) <> ''),
  phone           text,
  email           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE students (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       integer CONSTRAINT students_user_key UNIQUE REFERENCES users (id),
  exam_number   text NOT NULL CHECK (btrim(exam_number) <> ''),
  first_name    text NOT NULL CHECK (btrim(first_name) <> ''),
  last_name     text NOT NULL CHECK (btrim(last_name) <> ''),
  sex           sex NOT NULL,
  date_of_birth date CHECK (date_of_birth >= DATE '1950-01-01'),
  address       text,
  status        student_status NOT NULL DEFAULT 'active',
  admitted_on   date NOT NULL DEFAULT CURRENT_DATE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX students_exam_number_key ON students (lower(exam_number));
CREATE INDEX students_name_idx ON students (lower(last_name), lower(first_name));

CREATE TABLE guardians (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id   integer NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  full_name    text NOT NULL CHECK (btrim(full_name) <> ''),
  relationship text NOT NULL,
  phone        text,
  email        text
);
CREATE INDEX guardians_student_idx ON guardians (student_id);

-- ========================= School structure =========================

CREATE TABLE academic_years (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  year smallint NOT NULL CONSTRAINT academic_years_year_key UNIQUE CHECK (year BETWEEN 2000 AND 2100)
);

CREATE TABLE terms (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  academic_year_id integer NOT NULL REFERENCES academic_years (id) ON DELETE CASCADE,
  number           smallint NOT NULL CHECK (number BETWEEN 1 AND 4),
  starts_on        date,
  ends_on          date,
  is_current       boolean NOT NULL DEFAULT false,
  published_at     timestamptz,
  CONSTRAINT terms_year_number_key UNIQUE (academic_year_id, number),
  CONSTRAINT terms_dates_check CHECK (ends_on > starts_on),
  UNIQUE (id, academic_year_id)                       -- target for results
);
CREATE UNIQUE INDEX terms_one_current ON terms (is_current) WHERE is_current;

CREATE TABLE classes (
  id    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name  text NOT NULL CHECK (btrim(name) <> ''),
  level smallint NOT NULL CHECK (level BETWEEN 1 AND 15)   -- year of schooling, used to sort
);
CREATE UNIQUE INDEX classes_name_key ON classes (lower(name));

CREATE TABLE subjects (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL CHECK (btrim(code) <> ''),
  name text NOT NULL CHECK (btrim(name) <> '')
);
CREATE UNIQUE INDEX subjects_code_key ON subjects (lower(code));
CREATE UNIQUE INDEX subjects_name_key ON subjects (lower(name));

-- ======================== How they connect ==========================

-- One class per student per year. Moving up a class adds a row, so history is kept.
CREATE TABLE enrolments (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id       integer NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  academic_year_id integer NOT NULL REFERENCES academic_years (id),
  class_id         integer NOT NULL REFERENCES classes (id),
  CONSTRAINT enrolments_student_year_key UNIQUE (student_id, academic_year_id),
  UNIQUE (id, academic_year_id)                       -- target for results
);
CREATE INDEX enrolments_class_idx ON enrolments (academic_year_id, class_id);

CREATE TABLE teaching_assignments (
  staff_id         integer NOT NULL REFERENCES staff (id),
  academic_year_id integer NOT NULL REFERENCES academic_years (id) ON DELETE CASCADE,
  class_id         integer NOT NULL REFERENCES classes (id),
  subject_id       integer NOT NULL REFERENCES subjects (id),
  PRIMARY KEY (staff_id, academic_year_id, class_id, subject_id)
);
CREATE INDEX teaching_assignments_class_idx ON teaching_assignments (academic_year_id, class_id, subject_id);

-- One mark per student, subject and term. The two composite keys make it impossible to
-- record a mark in a term that belongs to a different year from the enrolment.
CREATE TABLE results (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  enrolment_id     integer NOT NULL,
  term_id          integer NOT NULL,
  academic_year_id integer NOT NULL,
  subject_id       integer NOT NULL REFERENCES subjects (id),
  score            smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  entered_by       integer NOT NULL REFERENCES staff (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT results_one_mark_key UNIQUE (enrolment_id, subject_id, term_id),
  CONSTRAINT results_enrolment_fkey FOREIGN KEY (enrolment_id, academic_year_id) REFERENCES enrolments (id, academic_year_id),
  CONSTRAINT results_term_fkey      FOREIGN KEY (term_id, academic_year_id)      REFERENCES terms (id, academic_year_id)
);
CREATE INDEX results_term_idx ON results (term_id, subject_id);

-- ======================== Security and history ======================

-- Only a hash of each session token is kept, so a leaked database cannot be used to sign in.
CREATE TABLE sessions (
  token_hash   text PRIMARY KEY,
  user_id      integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

-- Keyed by whatever was typed, so a lockout never reveals which accounts exist.
CREATE TABLE login_attempts (
  username       text PRIMARY KEY,
  failures       integer NOT NULL,
  window_ends_at timestamptz NOT NULL
);

CREATE TABLE audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    integer REFERENCES users (id) ON DELETE SET NULL,
  actor      text NOT NULL,
  action     text NOT NULL,
  summary    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ======================== Views and triggers ========================

CREATE VIEW staff_names AS
  SELECT id, user_id, concat_ws(' ', title, first_name, last_name) AS full_name FROM staff;

CREATE VIEW accounts AS
  SELECT u.id, u.username, u.password_hash, u.role, u.must_change_password, u.is_active,
         sn.id AS staff_id, st.id AS student_id,
         COALESCE(sn.full_name, st.first_name || ' ' || st.last_name, u.username) AS full_name
  FROM users u
  LEFT JOIN staff_names sn ON sn.user_id = u.id
  LEFT JOIN students st ON st.user_id = u.id;

CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER staff_touch    BEFORE UPDATE ON staff    FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER students_touch BEFORE UPDATE ON students FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER results_touch  BEFORE UPDATE ON results  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- History is append-only. The one change allowed is unlinking an account that was deleted.
CREATE FUNCTION protect_audit_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.user_id IS NULL
     AND (NEW.id, NEW.actor, NEW.action, NEW.summary, NEW.created_at)
       = (OLD.id, OLD.actor, OLD.action, OLD.summary, OLD.created_at) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'The activity log cannot be changed';
END $$;
CREATE TRIGGER audit_log_protect BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION protect_audit_log();
