import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, CalendarDays, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api, queryClient, schoolQuery, termLabel, type School, type SchoolClass, type Subject, type Term } from '../api'
import { Button, Field, FormModal, Loaded, PageHeader, Select, useToast } from '../ui'

type Item = SchoolClass | Subject
type ListKind = 'classes' | 'subjects'
type Dialog = { kind: 'save' | 'delete'; list: ListKind; item?: Item }
  | { kind: 'add-year' | 'promote' } | { kind: 'delete-year'; year: School['years'][number] }
  | { kind: 'publish' | 'current' | 'dates'; term: Term } | null
const noun = { classes: 'class', subjects: 'subject' }
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })
const dates = (t: Term) => [t.startsOn, t.endsOn].map((d) => d && day.format(new Date(d))).filter(Boolean).join(' to ')

export function Setup() {
  const toast = useToast()
  const school = useQuery(schoolQuery)
  const [dialog, setDialog] = useState<Dialog>(null)
  const onClose = () => setDialog(null)
  const done = (message: string) => {
    setDialog(null)
    queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
    toast(message)
  }

  return (
    <>
      <PageHeader title="School setup" intro="Years, terms, classes and subjects. Publishing a term lets students see their results and locks its marks." />
      <Loaded query={school}>
        {(s) => (
          <>
            <section>
              <div className="section-head">
                <h2>Academic years</h2>
                <div className="actions">
                  {s.years.length > 0 && s.classes.length > 0 && <Button variant="secondary" onClick={() => setDialog({ kind: 'promote' })}><ArrowUpRight size={18} /> Move a class up</Button>}
                  <Button variant={s.years.length ? 'secondary' : 'primary'} onClick={() => setDialog({ kind: 'add-year' })}><Plus size={18} /> Add year</Button>
                </div>
              </div>
              <div className="table-wrap">
                <table className="register stack">
                  <thead><tr><th>Term</th><th>Results</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>
                    {s.terms.map((t) => (
                      <tr key={t.id}>
                        <td>{termLabel(t)}{t.isCurrent && <small>Current term</small>}{dates(t) && <small>{dates(t)}</small>}</td>
                        <td>{t.published ? 'Published' : 'Not published'}</td>
                        <td className="end">
                          <div className="actions">
                            {!t.isCurrent && <Button variant="quiet" onClick={() => setDialog({ kind: 'current', term: t })} aria-label={`Make ${termLabel(t)} the current term`}>Make current</Button>}
                            <Button variant={t.published ? 'quiet' : 'secondary'} onClick={() => setDialog({ kind: 'publish', term: t })} aria-label={`${t.published ? 'Unpublish' : 'Publish'} ${termLabel(t)}`}>{t.published ? 'Unpublish' : 'Publish results'}</Button>
                            <button type="button" className="icon-btn" aria-label={`Set dates for ${termLabel(t)}`} title="Set dates" onClick={() => setDialog({ kind: 'dates', term: t })}><CalendarDays size={18} /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {!s.terms.length && <tr><td colSpan={3}>Nothing here yet. Add the current academic year to begin.</td></tr>}
                  </tbody>
                </table>
              </div>
              {s.years.length > 0 && (
                <div className="danger-links">
                  {s.years.map((y) => <Button key={y.id} variant="quiet" onClick={() => setDialog({ kind: 'delete-year', year: y })}>Delete {y.year}</Button>)}
                </div>
              )}
            </section>
            <div className="columns">
              {(['classes', 'subjects'] as const).map((list) => (
                <section key={list}>
                  <div className="section-head">
                    <h2>{list === 'classes' ? 'Classes' : 'Subjects'}</h2>
                    <Button variant="secondary" onClick={() => setDialog({ kind: 'save', list })}><Plus size={18} /> Add {noun[list]}</Button>
                  </div>
                  <ul className="rows">
                    {s[list].map((item) => (
                      <li key={item.id}>
                        <span>{item.name}<small>{'code' in item ? item.code : `Level ${item.level}, ${item.students} ${item.students === 1 ? 'student' : 'students'}`}</small></span>
                        <button type="button" className="icon-btn" aria-label={`Edit ${item.name}`} title="Edit" onClick={() => setDialog({ kind: 'save', list, item })}><Pencil size={18} /></button>
                        <button type="button" className="icon-btn" aria-label={`Delete ${item.name}`} title="Delete" onClick={() => setDialog({ kind: 'delete', list, item })}><Trash2 size={18} /></button>
                      </li>
                    ))}
                    {!s[list].length && <li className="muted">No {list} yet.</li>}
                  </ul>
                </section>
              ))}
            </div>
            {dialog?.kind === 'promote' && <Promote school={s} onClose={onClose} done={done} />}
          </>
        )}
      </Loaded>

      {dialog?.kind === 'add-year' && (
        <FormModal title="Add academic year" submitLabel="Add year" onClose={onClose}
          submit={(f) => api<{ year: number }>('/years', 'POST', Object.fromEntries(f))} onDone={(y) => done(`Added ${y.year}.`)}>
          <div className="pair">
            <Field label="Year" name="year" type="number" min={2000} max={2100}
              defaultValue={school.data?.years.length ? school.data.years[0]!.year + 1 : new Date().getFullYear()} required />
            <Field label="Number of terms" name="terms" type="number" min={1} max={4} defaultValue={3} required />
          </div>
          <p className="hint">What each teacher teaches is copied from the year before. Students are moved separately with Move a class up.</p>
        </FormModal>
      )}
      {dialog?.kind === 'delete-year' && (
        <FormModal title={`Delete ${dialog.year.year}?`} submitLabel="Delete year" danger onClose={onClose}
          submit={() => api(`/years/${dialog.year.id}`, 'DELETE')} onDone={() => done(`Deleted ${dialog.year.year}.`)}>
          <p>This only works for a year added by mistake, before any students are enrolled in it.</p>
        </FormModal>
      )}
      {dialog?.kind === 'dates' && (
        <FormModal title={`Dates for ${termLabel(dialog.term)}`} submitLabel="Save dates" onClose={onClose}
          submit={(f) => api(`/terms/${dialog.term.id}`, 'PATCH', { dates: Object.fromEntries(f) })} onDone={() => done(`Saved the dates of ${termLabel(dialog.term)}.`)}>
          <div className="pair">
            <Field label="First day" name="startsOn" type="date" defaultValue={dialog.term.startsOn ?? ''} />
            <Field label="Last day" name="endsOn" type="date" defaultValue={dialog.term.endsOn ?? ''} />
          </div>
        </FormModal>
      )}
      {dialog?.kind === 'publish' && (
        <FormModal title={`${dialog.term.published ? 'Unpublish' : 'Publish'} ${termLabel(dialog.term)} results?`} onClose={onClose}
          submitLabel={dialog.term.published ? 'Unpublish' : 'Publish results'}
          submit={() => api(`/terms/${dialog.term.id}`, 'PATCH', { published: !dialog.term.published })}
          onDone={() => done(`${dialog.term.published ? 'Unpublished' : 'Published'} ${termLabel(dialog.term)}.`)}>
          <p>{dialog.term.published ? 'Students will stop seeing these results and teachers will be able to correct marks.' : 'Every student with a sign-in will see their results for this term, and its marks will be locked.'}</p>
        </FormModal>
      )}
      {dialog?.kind === 'current' && (
        <FormModal title={`Make ${termLabel(dialog.term)} the current term?`} submitLabel="Make current" onClose={onClose}
          submit={() => api(`/terms/${dialog.term.id}`, 'PATCH', { isCurrent: true })} onDone={() => done(`${termLabel(dialog.term)} is now the current term.`)}>
          <p>Mark entry, class lists and the overview will open on this term.</p>
        </FormModal>
      )}
      {dialog?.kind === 'save' && (
        <FormModal title={dialog.item ? `Edit ${dialog.item.name}` : `Add ${noun[dialog.list]}`} onClose={onClose}
          submitLabel={dialog.item ? 'Save changes' : `Add ${noun[dialog.list]}`}
          submit={(f) => api<Item>(`/${dialog.list}${dialog.item ? `/${dialog.item.id}` : ''}`, dialog.item ? 'PUT' : 'POST', Object.fromEntries(f))}
          onDone={(r) => done(`Saved ${r.name}.`)}>
          <Field label="Name" name="name" defaultValue={dialog.item?.name} placeholder={dialog.list === 'classes' ? 'Form 1' : 'Mathematics'} required />
          {dialog.list === 'classes'
            ? <Field label="Level" name="level" type="number" min={1} max={15} defaultValue={dialog.item && 'level' in dialog.item ? dialog.item.level : ''} required hint="A number that puts classes in order: Form 1 is 1, Form 2 is 2. Form 1A and Form 1B share a level." />
            : <Field label="Code" name="code" defaultValue={dialog.item && 'code' in dialog.item ? dialog.item.code : ''} placeholder="MAT" maxLength={10} required />}
        </FormModal>
      )}
      {dialog?.kind === 'delete' && (
        <FormModal title={`Delete ${dialog.item!.name}?`} submitLabel={`Delete ${noun[dialog.list]}`} danger onClose={onClose}
          submit={() => api(`/${dialog.list}/${dialog.item!.id}`, 'DELETE')} onDone={() => done(`Deleted ${dialog.item!.name}.`)}>
          <p>This only works if no students, teachers or marks are linked to it.</p>
        </FormModal>
      )}
    </>
  )
}

function Promote({ school, onClose, done }: { school: School; onClose: () => void; done: (message: string) => void }) {
  const [fromYear, setFromYear] = useState(school.terms.find((t) => t.isCurrent)?.yearId ?? school.years[0]!.id)
  const later = school.years.filter((y) => y.year > school.years.find((x) => x.id === fromYear)!.year)
  return (
    <FormModal title="Move a class up" submitLabel="Move class" onClose={onClose}
      submit={(f) => {
        const to = String(f.get('to'))
        const [toYearId, toClassId] = to === 'completed' ? [null, null] : to.split('-').map(Number)
        return api<{ moved: number }>('/promotions', 'POST', { fromYearId: fromYear, fromClassId: Number(f.get('fromClassId')), toYearId, toClassId })
      }}
      onDone={(r) => done(`Moved ${r.moved} ${r.moved === 1 ? 'student' : 'students'}.`)}>
      <p>For the end of the year. Marks stay with the class they were earned in, and students already placed in the later year are left alone.</p>
      <div className="pair">
        <Select label="From year" value={fromYear} onChange={(e) => setFromYear(Number(e.target.value))}>{school.years.map((y) => <option key={y.id} value={y.id}>{y.year}</option>)}</Select>
        <Select label="From class" name="fromClassId">{school.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
      </div>
      <Select label="To" name="to" required defaultValue="">
        <option value="" disabled>Choose where they go</option>
        {later.flatMap((y) => school.classes.map((c) => <option key={`${y.id}-${c.id}`} value={`${y.id}-${c.id}`}>{c.name}, {y.year}</option>))}
        <option value="completed">Completed school (closes their sign-ins)</option>
      </Select>
      {!later.length && <p className="hint">To move students into another class, add the next academic year first.</p>}
    </FormModal>
  )
}
