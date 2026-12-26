import { useQuery } from '@tanstack/react-query'
import { KeyRound, Pencil, Plus, Trash2, Upload } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, queryClient, schoolQuery, type Guardian, type Login, type School, type Student, type StudentDetail } from '../api'
import { useUser } from '../App'
import { Button, Empty, Field, FormModal, Loaded, LoginsModal, Modal, PageHeader, Pager, Select, useToast } from '../ui'

type Dialog = { kind: 'add' | 'import' | 'class-logins' } | { kind: 'edit' | 'login' | 'delete'; student: Student } | null
const statuses = { active: 'Active', completed: 'Completed school', transferred: 'Transferred', withdrawn: 'Withdrawn' }

export function Students() {
  const admin = useUser().role === 'admin'
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [logins, setLogins] = useState<Login[] | null>(null)
  const search = params.get('q') ?? ''
  const classId = params.get('class') ?? ''
  const status = params.get('status') ?? 'active'
  const page = Number(params.get('page') ?? 1)
  const set = (key: string, value: string) => setParams((p) => {
    if (value) p.set(key, value); else p.delete(key)
    if (key !== 'page') p.delete('page')
    return p
  }, { replace: true })

  const school = useQuery(schoolQuery)
  const filter = useDeferredValue(new URLSearchParams({ search, page: String(page), status, ...(classId && { classId }) }).toString())
  const list = useQuery({
    queryKey: ['students', filter],
    queryFn: () => api<{ students: Student[]; total: number; page: number; pages: number }>(`/students?${filter}`),
    placeholderData: (previous) => previous,
  })

  const done = (message: string) => {
    setDialog(null)
    for (const key of ['students', 'student', 'school', 'dashboard', 'marksheet', 'report']) queryClient.invalidateQueries({ queryKey: [key] })
    if (message) toast(message)
  }
  const showLogins = (result: { logins: Login[] }) => {
    done(result.logins.length ? '' : 'Everyone in that class already has a sign-in.')
    if (result.logins.length) setLogins(result.logins)
  }

  return (
    <>
      <PageHeader title="Students" intro={admin ? 'Enrol students, give them sign-ins and open their report cards.' : 'Students in the classes you teach this year.'}>
        {admin && <>
          <Button variant="secondary" onClick={() => setDialog({ kind: 'class-logins' })}><KeyRound size={18} /> Class sign-ins</Button>
          <Button variant="secondary" onClick={() => setDialog({ kind: 'import' })}><Upload size={18} /> Import list</Button>
          <Button onClick={() => setDialog({ kind: 'add' })}><Plus size={18} /> Enrol student</Button>
        </>}
      </PageHeader>

      <div className="filters">
        <Field label="Search" type="search" placeholder="Name or exam number" value={search} onChange={(e) => set('q', e.target.value)} />
        <Select label="Class" value={classId} onChange={(e) => set('class', e.target.value)}>
          <option value="">All classes</option>
          {school.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          {admin && <option value="none">Not in a class this year</option>}
        </Select>
        {admin && (
          <Select label="Status" value={status} onChange={(e) => set('status', e.target.value)}>
            {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        )}
      </div>

      <Loaded query={list}>
        {(data) => data.students.length === 0 ? (
          <Empty><p>{search || classId || status !== 'active' ? 'No students match these filters.' : admin ? 'No students yet. Enrol one, or import a class list.' : 'There are no students in your classes yet.'}</p></Empty>
        ) : (
          <>
            <p className="muted small">{data.total} {data.total === 1 ? 'student' : 'students'}</p>
            <div className="table-wrap">
              <table className="register">
                <thead><tr><th>Exam no.</th><th>Name</th><th>Class</th>{admin && <><th className="wide-only">Sign-in</th><th><span className="sr">Actions</span></th></>}</tr></thead>
                <tbody>
                  {data.students.map((s) => (
                    <tr key={s.id}>
                      <td>{s.examNumber}</td>
                      <td><Link to={`/students/${s.id}`}>{s.fullName}</Link></td>
                      <td>{s.className ?? <span className="muted">None</span>}</td>
                      {admin && <>
                        <td className="wide-only">{s.hasLogin ? 'Yes' : <span className="muted">Not yet</span>}</td>
                        <td className="end row-actions">
                          {s.status === 'active' && <button type="button" className="icon-btn" title="Give a new sign-in" aria-label={`Give ${s.fullName} a new sign-in`} onClick={() => setDialog({ kind: 'login', student: s })}><KeyRound size={18} /></button>}
                          <button type="button" className="icon-btn" title="Edit" aria-label={`Edit ${s.fullName}`} onClick={() => setDialog({ kind: 'edit', student: s })}><Pencil size={18} /></button>
                        </td>
                      </>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={data.page} pages={data.pages} onPage={(p) => set('page', String(p))} />
          </>
        )}
      </Loaded>

      {dialog && school.data && <Dialogs dialog={dialog} school={school.data} setDialog={setDialog} done={done} showLogins={showLogins} />}
      {logins && <LoginsModal logins={logins} onClose={() => setLogins(null)} />}
    </>
  )
}

/**
 * Rows pasted from Excel (tab-separated) or typed with commas:
 * exam number, first name, last name, sex, date of birth, guardian, guardian phone.
 */
function parseList(text: string) {
  const lines = text.split(/\r?\n/).map((line, i) => ({ line, n: i + 1 })).filter(({ line }) => line.trim())
  if (lines[0] && /exam/i.test(lines[0].line)) lines.shift() // a heading row
  return lines.map(({ line, n }) => {
    const [examNumber, firstName, lastName, sexText = '', dateOfBirth = '', guardian = '', phone = ''] =
      line.split(line.includes('\t') ? '\t' : ',').map((v) => v.trim().replace(/^"(.*)"$/, '$1'))
    const sex = { f: 'female', m: 'male' }[sexText[0]?.toLowerCase() ?? '']
    if (!examNumber || !firstName || !lastName || !sex) throw new Error(`Line ${n} needs an exam number, first name, last name, and F or M.`)
    return { examNumber, firstName, lastName, sex, dateOfBirth, guardians: guardian ? [{ fullName: guardian, relationship: 'Guardian', phone }] : [] }
  })
}

function Dialogs({ dialog, school, setDialog, done, showLogins }: {
  dialog: NonNullable<Dialog>; school: School; setDialog: (d: Dialog) => void
  done: (message: string) => void; showLogins: (r: { logins: Login[] }) => void
}) {
  const onClose = () => setDialog(null)
  if (!school.classes.length || !school.terms.length) {
    return (
      <Modal title="Set up the school first" onClose={onClose}>
        <p>Students are enrolled in a class for an academic year. Add the year and your classes, then come back.</p>
        <div className="modal-actions"><Link className="btn btn-primary" to="/setup">Go to School setup</Link></div>
      </Modal>
    )
  }
  const classSelect = (
    <Select label="Class" name="classId" required>
      {school.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </Select>
  )
  switch (dialog.kind) {
    case 'add':
      return <StudentForm school={school} onClose={onClose} done={done} />
    case 'edit':
      return <EditStudent id={dialog.student.id} school={school} onClose={onClose} done={done} onDelete={() => setDialog({ kind: 'delete', student: dialog.student })} />
    case 'import':
      return (
        <FormModal wide title="Import class list" submitLabel="Import students" onClose={onClose}
          submit={async (f) => api<{ added: number }>('/students/import', 'POST', { classId: f.get('classId'), students: parseList(String(f.get('list'))) })}
          onDone={(r) => done(`Enrolled ${r.added} ${r.added === 1 ? 'student' : 'students'}.`)}>
          {classSelect}
          <div className="field">
            <label htmlFor="import-list">Students, one per line</label>
            <textarea id="import-list" name="list" rows={9} required placeholder={'1710, Mary, Banda, F, 2011-04-16, Ruth Banda, 0977 000 000\n1711, Peter, Mwale, M'} />
            <p className="hint">
              In this order: exam number, first name, last name, F or M, date of birth (YYYY-MM-DD), guardian, guardian phone. The last three can be left out.
              You can paste the columns straight from Excel. If any line has a problem, nothing is imported.
            </p>
          </div>
        </FormModal>
      )
    case 'class-logins':
      return (
        <FormModal title="Create class sign-ins" submitLabel="Create sign-ins" onClose={onClose}
          submit={(f) => api<{ logins: Login[] }>('/students/logins', 'POST', { classId: Number(f.get('classId')) })} onDone={showLogins}>
          <p>Creates a sign-in for every student in the class who does not have one, then shows a list to print. Existing passwords are not changed.</p>
          {classSelect}
        </FormModal>
      )
    case 'login':
      return (
        <FormModal title={`${dialog.student.hasLogin ? 'Reset' : 'Create'} sign-in for ${dialog.student.fullName}`} onClose={onClose}
          submitLabel={dialog.student.hasLogin ? 'Reset password' : 'Create sign-in'}
          submit={() => api<{ logins: Login[] }>('/students/logins', 'POST', { studentId: dialog.student.id })} onDone={showLogins}>
          <p>{dialog.student.hasLogin ? 'Their current password will stop working and they will be signed out everywhere.' : 'You will get a temporary password to pass on.'}</p>
        </FormModal>
      )
    case 'delete':
      return (
        <FormModal title={`Delete ${dialog.student.fullName}?`} submitLabel="Delete student" danger onClose={onClose}
          submit={() => api(`/students/${dialog.student.id}`, 'DELETE')} onDone={() => done(`Deleted ${dialog.student.fullName}.`)}>
          <p>Use this only for students enrolled by mistake. It cannot be undone. For a student who has left, change their status instead.</p>
        </FormModal>
      )
  }
}

type FormProps = { school: School; onClose: () => void; done: (message: string) => void; onDelete?: () => void }

function EditStudent({ id, ...props }: FormProps & { id: number }) {
  // Always load the latest record, so an edit never starts from an old copy.
  const query = useQuery({ queryKey: ['student', id], queryFn: () => api<StudentDetail>(`/students/${id}`), gcTime: 0, staleTime: Infinity })
  if (query.data) return <StudentForm {...props} student={query.data} />
  return <Modal title="Edit student" onClose={props.onClose}><Loaded query={query}>{() => null}</Loaded></Modal>
}

function StudentForm({ student: s, school, onClose, done, onDelete }: FormProps & { student?: StudentDetail }) {
  const [guardians, setGuardians] = useState<(Partial<Guardian> & { key: number })[]>(
    () => s ? s.guardians.map((g, key) => ({ ...g, key })) : [{ key: 0 }])
  const submit = (f: FormData) => {
    const { firstName, lastName, examNumber, sex, dateOfBirth, address, classId, status } = Object.fromEntries(f)
    return api<StudentDetail>(s ? `/students/${s.id}` : '/students', s ? 'PUT' : 'POST', {
      firstName, lastName, examNumber, sex, dateOfBirth, address, classId, status,
      guardians: guardians.map(({ key }) => ({
        fullName: f.get(`g${key}-name`), relationship: f.get(`g${key}-relationship`), phone: f.get(`g${key}-phone`), email: f.get(`g${key}-email`),
      })).filter((g) => Object.values(g).some((v) => String(v).trim())),
    })
  }
  return (
    <FormModal wide title={s ? `Edit ${s.fullName}` : 'Enrol student'} submitLabel={s ? 'Save changes' : 'Enrol student'} onClose={onClose}
      submit={submit} onDone={(r) => done(s ? `Saved ${r.fullName}.` : `Enrolled ${r.fullName} in ${r.className}.`)}>
      <div className="pair">
        <Field label="First name" name="firstName" defaultValue={s?.firstName} required maxLength={60} />
        <Field label="Last name" name="lastName" defaultValue={s?.lastName} required maxLength={60} />
        <Field label="Exam number" name="examNumber" defaultValue={s?.examNumber} required maxLength={30} hint="Also their username." />
        <Select label="Class this year" name="classId" defaultValue={s?.classId ?? ''} required={!s || s.classId !== null}>
          <option value="">{s && s.classId === null ? 'Not in a class' : 'Choose a class'}</option>
          {school.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select label="Sex" name="sex" defaultValue={s?.sex ?? ''} required>
          <option value="" disabled>Choose</option><option value="female">Female</option><option value="male">Male</option>
        </Select>
        <Field label="Date of birth" name="dateOfBirth" type="date" defaultValue={s?.dateOfBirth ?? ''} min="1950-01-01" />
      </div>
      <Field label="Address" name="address" defaultValue={s?.address ?? ''} maxLength={200} />
      {s && (
        <Select label="Status" name="status" defaultValue={s.status}>
          {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      )}
      {guardians.map((g, i) => (
        <fieldset className="group" key={g.key}>
          <legend>Guardian{guardians.length > 1 ? ` ${i + 1}` : ''}</legend>
          <div className="pair">
            <Field label="Full name" name={`g${g.key}-name`} defaultValue={g.fullName} maxLength={100} />
            <Field label="Relationship" name={`g${g.key}-relationship`} defaultValue={g.relationship} placeholder="Mother, uncle" maxLength={40} />
            <Field label="Phone" name={`g${g.key}-phone`} type="tel" defaultValue={g.phone ?? ''} />
            <Field label="Email" name={`g${g.key}-email`} type="email" defaultValue={g.email ?? ''} />
          </div>
          <div><Button variant="quiet" onClick={() => setGuardians(guardians.filter((x) => x.key !== g.key))}><Trash2 size={17} /> Remove guardian</Button></div>
        </fieldset>
      ))}
      <div className="danger-links">
        {guardians.length < 4 && <Button variant="quiet" onClick={() => setGuardians([...guardians, { key: Math.max(-1, ...guardians.map((g) => g.key)) + 1 }])}><Plus size={17} /> Add guardian</Button>}
        {onDelete && <Button variant="quiet" onClick={onDelete}>Delete student</Button>}
      </div>
    </FormModal>
  )
}
