import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { api, queryClient, schoolQuery, type Login, type School, type Staff as Member } from '../api'
import { useUser } from '../App'
import { Button, Field, FormModal, Loaded, LoginsModal, PageHeader, Select, useToast } from '../ui'

type Dialog = { kind: 'add' } | { kind: 'edit' | 'teach' | 'reset' | 'active'; member: Member } | null

export function Staff() {
  const me = useUser()
  const toast = useToast()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [login, setLogin] = useState<Login | null>(null)
  const school = useQuery(schoolQuery)
  const staff = useQuery({ queryKey: ['staff'], queryFn: () => api<{ staff: Member[] }>('/staff') })
  const onClose = () => setDialog(null)
  const done = (message: string, newLogin?: Login) => {
    setDialog(null)
    for (const key of ['staff', 'dashboard']) queryClient.invalidateQueries({ queryKey: [key] })
    if (newLogin) setLogin(newLogin)
    else toast(message)
  }
  const fields = (m?: Member) => (
    <div className="pair">
        <Field label="Title" name="title" defaultValue={m?.title ?? ''} placeholder="Mr, Mrs, Ms, Dr" maxLength={20} />
        <Field label="Employee number" name="employeeNumber" defaultValue={m?.employeeNumber ?? ''} maxLength={30} />
        <Field label="First name" name="firstName" defaultValue={m?.firstName} required maxLength={60} />
        <Field label="Last name" name="lastName" defaultValue={m?.lastName} required maxLength={60} />
        <Field label="Phone" name="phone" type="tel" defaultValue={m?.phone ?? ''} />
        <Field label="Email" name="email" type="email" defaultValue={m?.email ?? ''} />
    </div>
  )
  const roleSelect = (value?: string) => (
    <Select label="Role" name="role" defaultValue={value}>
      <option value="teacher">Teacher: marks the classes they are given</option>
      <option value="admin">Administrator: manages everything</option>
    </Select>
  )

  return (
    <>
      <PageHeader title="Staff" intro="Teachers can only see and mark the classes and subjects you give them.">
        <Button onClick={() => setDialog({ kind: 'add' })}><Plus size={18} /> Add staff</Button>
      </PageHeader>
      <Loaded query={staff}>
        {(data) => (
          <ul className="people">
            {data.staff.map((m) => (
              <li key={m.id} className={m.active ? '' : 'inactive'}>
                <div>
                  <h2>{m.fullName}</h2>
                  <p className="muted">
                    {m.role === 'admin' ? 'Administrator' : 'Teacher'}, username {m.username}{m.phone && `, ${m.phone}`}
                    {!m.active ? ' (deactivated)' : m.pendingFirstSignIn ? ' (still on a temporary password)' : ''}
                  </p>
                  {m.role === 'teacher' && (
                    <ul className="chips">
                      {m.assignments.length === 0 && <li className="none">No classes yet</li>}
                      {m.assignments.map((a) => <li key={`${a.classId}-${a.subjectId}`}>{a.className} {a.subjectName}</li>)}
                    </ul>
                  )}
                </div>
                <div className="actions">
                  {m.active && m.role === 'teacher' && <Button variant="secondary" onClick={() => setDialog({ kind: 'teach', member: m })} aria-label={`Assign teaching to ${m.fullName}`}>Assign teaching</Button>}
                  <Button variant="quiet" onClick={() => setDialog({ kind: 'edit', member: m })} aria-label={`Edit ${m.fullName}`}>Edit</Button>
                  {m.id !== me.id && <>
                    {m.active && <Button variant="quiet" onClick={() => setDialog({ kind: 'reset', member: m })} aria-label={`Reset password for ${m.fullName}`}>Reset password</Button>}
                    <Button variant="quiet" onClick={() => setDialog({ kind: 'active', member: m })} aria-label={`${m.active ? 'Deactivate' : 'Reactivate'} ${m.fullName}`}>{m.active ? 'Deactivate' : 'Reactivate'}</Button>
                  </>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Loaded>

      {dialog?.kind === 'add' && (
        <FormModal wide title="Add staff" submitLabel="Add staff" onClose={onClose}
          submit={(f) => api<{ login: Login }>('/staff', 'POST', Object.fromEntries(f))} onDone={(r) => done('', r.login)}>
          {fields()}
          <Field label="Username" name="username" required minLength={3} autoCapitalize="none" hint="Letters, digits, dots and dashes, such as m.banda" />
          {roleSelect()}
        </FormModal>
      )}
      {dialog?.kind === 'edit' && (
        <FormModal wide title={`Edit ${dialog.member.fullName}`} submitLabel="Save changes" onClose={onClose}
          submit={(f) => api(`/staff/${dialog.member.id}`, 'PUT', { role: dialog.member.role, active: dialog.member.active, ...Object.fromEntries(f) })} onDone={() => { done('Saved.'); queryClient.invalidateQueries({ queryKey: ['me'] }) }}>
          {fields(dialog.member)}
          {dialog.member.id !== me.id && roleSelect(dialog.member.role)}
        </FormModal>
      )}
      {dialog?.kind === 'reset' && (
        <FormModal title={`Reset password for ${dialog.member.fullName}?`} submitLabel="Reset password" onClose={onClose}
          submit={() => api<{ login: Login }>(`/staff/${dialog.member.id}/reset-password`, 'POST')} onDone={(r) => done('', r.login)}>
          <p>Their current password will stop working and they will be signed out everywhere. You will get a temporary password to pass on.</p>
        </FormModal>
      )}
      {dialog?.kind === 'active' && (
        <FormModal title={`${dialog.member.active ? 'Deactivate' : 'Reactivate'} ${dialog.member.fullName}?`} onClose={onClose}
          submitLabel={dialog.member.active ? 'Deactivate' : 'Reactivate'} danger={dialog.member.active}
          submit={() => api(`/staff/${dialog.member.id}`, 'PUT', { ...dialog.member, active: !dialog.member.active })}
          onDone={() => done(`${dialog.member.active ? 'Deactivated' : 'Reactivated'} ${dialog.member.fullName}.`)}>
          <p>{dialog.member.active ? 'They will be signed out and unable to sign in. Marks they entered are kept.' : 'They will be able to sign in again with their old password.'}</p>
        </FormModal>
      )}
      {dialog?.kind === 'teach' && school.data && <TeachingModal member={dialog.member} school={school.data} onClose={onClose} onDone={done} />}
      {login && <LoginsModal logins={[login]} onClose={() => setLogin(null)} />}
    </>
  )
}

function TeachingModal({ member, school, onClose, onDone }: { member: Member; school: School; onClose: () => void; onDone: (message: string) => void }) {
  return (
    <FormModal title={`What does ${member.fullName} teach?`} submitLabel="Save teaching" onClose={onClose}
      submit={(f) => api(`/staff/${member.id}/assignments`, 'PUT', {
        assignments: f.getAll('pair').map((p) => { const [classId, subjectId] = String(p).split('-').map(Number); return { classId, subjectId } }),
      })}
      onDone={() => onDone(`Saved teaching for ${member.fullName}.`)}>
      <div className="teaching">
        {school.classes.map((c) => (
          <fieldset key={c.id}>
            <legend>{c.name}</legend>
            {school.subjects.map((s) => (
              <label key={s.id}>
                <input type="checkbox" name="pair" value={`${c.id}-${s.id}`} defaultChecked={member.assignments.some((a) => a.classId === c.id && a.subjectId === s.id)} />
                {s.name}
              </label>
            ))}
          </fieldset>
        ))}
        {(!school.terms.length || !school.classes.length || !school.subjects.length) && <p>Add the academic year, classes and subjects in School setup first.</p>}
      </div>
    </FormModal>
  )
}
