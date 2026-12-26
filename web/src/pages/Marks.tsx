import { useMutation, useQuery } from '@tanstack/react-query'
import { Lock } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { useBlocker, useSearchParams } from 'react-router'
import { api, queryClient, schoolQuery, termLabel, type MarkSheet, type School } from '../api'
import { BandTag, Button, Empty, ErrorNote, Loaded, Modal, PageHeader, Select, useToast } from '../ui'

export function Marks() {
  const school = useQuery(schoolQuery)
  return (
    <>
      <PageHeader title="Enter marks" intro="Choose a class, subject and term. Press Enter to move down the list." />
      <Loaded query={school}>{(s) => <Picker school={s} />}</Loaded>
    </>
  )
}

function Picker({ school }: { school: School }) {
  const [params, setParams] = useSearchParams()
  const term = school.terms.find((t) => t.id === Number(params.get('term'))) ?? school.terms.find((t) => t.isCurrent) ?? school.terms[0]
  // Teachers choose from what they teach in the year that term belongs to.
  const mine = school.myAssignments?.filter((a) => a.yearId === term?.yearId)
  const classes = school.classes.filter((c) => !mine || mine.some((a) => a.classId === c.id))
  const pick = <T extends { id: number }>(list: T[], key: string) => list.find((x) => x.id === Number(params.get(key))) ?? list[0]
  const cls = pick(classes, 'class')
  const subjects = school.subjects.filter((s) => !mine || mine.some((a) => a.classId === cls?.id && a.subjectId === s.id))
  const subject = pick(subjects, 'subject')
  const change = (key: string) => (e: { target: { value: string } }) =>
    setParams((p) => { p.set(key, e.target.value); return p })

  if (!cls || !subject || !term) {
    return (
      <Empty>
        <p>{mine ? 'You have not been given any classes yet. Ask an administrator to assign them.' : 'Add the academic year, a class and a subject in School setup first.'}</p>
      </Empty>
    )
  }
  return (
    <>
      <div className="filters">
        <Select label="Class" value={cls.id} onChange={change('class')}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <Select label="Subject" value={subject.id} onChange={change('subject')}>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
        <Select label="Term" value={term.id} onChange={change('term')}>{school.terms.map((t) => <option key={t.id} value={t.id}>{termLabel(t)}</option>)}</Select>
      </div>
      <SheetLoader key={`${cls.id}-${subject.id}-${term.id}`} classId={cls.id} subjectId={subject.id} termId={term.id} />
    </>
  )
}

type SheetKey = { classId: number; subjectId: number; termId: number }

function SheetLoader(key: SheetKey) {
  const query = useQuery({
    queryKey: ['marksheet', key.classId, key.subjectId, key.termId],
    queryFn: () => api<MarkSheet>(`/marksheet?classId=${key.classId}&subjectId=${key.subjectId}&termId=${key.termId}`),
  })
  return <Loaded query={query}>{(sheet) => <Sheet sheet={sheet} />}</Loaded>
}

const parse = (text: string) => (text.trim() === '' ? null : /^\d{1,3}$/.test(text.trim()) && Number(text) <= 100 ? Number(text) : undefined)

function Sheet({ sheet }: { sheet: MarkSheet }) {
  const toast = useToast()
  // Only what the teacher has typed; anything untouched keeps following the server.
  const [typed, setTyped] = useState<Record<number, string>>({})
  const rows = sheet.rows.map((r) => {
    const text = typed[r.studentId] ?? (r.score === null ? '' : String(r.score))
    const value = parse(text)
    return { ...r, text, value, invalid: value === undefined, dirty: value !== r.score }
  })
  const changes = rows.filter((r) => r.dirty)
  const invalid = rows.filter((r) => r.invalid).length
  const entered = rows.filter((r) => r.value !== null && !r.invalid).length

  const save = useMutation({
    mutationFn: () => api<MarkSheet>('/marksheet', 'PUT', {
      classId: sheet.classId, subjectId: sheet.subjectId, termId: sheet.termId,
      entries: changes.map((r) => ({ studentId: r.studentId, score: r.value })),
    }),
    onSuccess: (saved) => {
      const count = changes.length
      queryClient.setQueryData(['marksheet', sheet.classId, sheet.subjectId, sheet.termId], saved)
      setTyped({})
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['report'] })
      toast(`Saved ${count} ${count === 1 ? 'mark' : 'marks'} for ${sheet.className} ${sheet.subjectName}.`)
    },
  })

  const dirty = changes.length > 0
  const blocker = useBlocker(({ currentLocation: a, nextLocation: b }) => dirty && a.pathname + a.search !== b.pathname + b.search)
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [dirty])

  const move = (e: KeyboardEvent<HTMLInputElement>, index: number) => {
    const step = e.key === 'Enter' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = document.getElementById(`mark-${index + step}`) as HTMLInputElement | null
    next?.focus()
    next?.select()
  }

  if (rows.length === 0) return <Empty><p>{sheet.className} has no students for this year. An administrator can enrol them on the Students page.</p></Empty>
  return (
    <>
      {sheet.locked && (
        <p className="note"><Lock size={18} aria-hidden /> {sheet.termName} results are published, so these marks are locked. An administrator can unpublish the term to allow corrections.</p>
      )}
      <div className="table-wrap">
        <table className="register marks">
          <thead><tr><th>Exam no.</th><th>Student</th><th>Mark<span className="wide-only"> (0 to 100)</span></th><th>Grade</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.studentId} className={r.dirty ? 'dirty' : ''}>
                <td>{r.examNumber}</td>
                <td>{r.fullName}</td>
                <td>
                  {sheet.locked ? (r.score ?? 'Blank') : (
                    <input id={`mark-${i}`} className="mark" inputMode="numeric" maxLength={3} autoComplete="off" value={r.text}
                      aria-label={`Mark for ${r.fullName}`} aria-invalid={r.invalid}
                      onChange={(e) => setTyped({ ...typed, [r.studentId]: e.target.value })} onKeyDown={(e) => move(e, i)} />
                  )}
                </td>
                <td>{r.invalid ? <span className="bad">Use 0 to 100</span> : r.dirty ? <span className="muted">Not saved</span> : r.band && <BandTag band={r.band} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!sheet.locked && (
        <div className="save-bar">
          <ErrorNote error={save.error} />
          <span>{entered} of {rows.length} marks entered{dirty && `, ${changes.length} not saved`}</span>
          {dirty && <Button variant="quiet" onClick={() => setTyped({})}>Discard changes</Button>}
          <Button disabled={!dirty || invalid > 0} busy={save.isPending} onClick={() => save.mutate()}>Save marks</Button>
        </div>
      )}
      {blocker.state === 'blocked' && (
        <Modal title="Leave without saving?" onClose={() => blocker.reset()}>
          <p>{changes.length} {changes.length === 1 ? 'mark has' : 'marks have'} not been saved and will be lost.</p>
          <div className="modal-actions">
            <Button variant="danger" onClick={() => blocker.proceed()}>Leave without saving</Button>
            <Button onClick={() => blocker.reset()}>Keep editing</Button>
          </div>
        </Modal>
      )}
    </>
  )
}
