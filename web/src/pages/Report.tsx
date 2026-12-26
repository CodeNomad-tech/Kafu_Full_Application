import { useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { api, type Report, type StudentDetail } from '../api'
import { useUser } from '../App'
import { BandTag, Button, Empty, Loaded, PageHeader, Select } from '../ui'

export function StudentReport() {
  const { id } = useParams()
  const query = useQuery({ queryKey: ['report', id], queryFn: () => api<Report>(`/students/${id}/report`) })
  return (
    <>
      <Link className="back no-print" to="/students">All students</Link>
      <Loaded query={query}>{(r) => <><ReportCard report={r} title={r.student.fullName} /><Details student={r.student} /></>}</Loaded>
    </>
  )
}

export function MyResults() {
  const query = useQuery({ queryKey: ['report', 'me'], queryFn: () => api<Report>('/me/report') })
  return <Loaded query={query}>{(r) => <ReportCard report={r} title="My results" />}</Loaded>
}

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeZone: 'UTC' })

const Details = ({ student: s }: { student: StudentDetail }) => (
  <section className="no-print">
    <h2>Student record</h2>
    <dl className="details">
      <div><dt>Sex</dt><dd>{s.sex === 'female' ? 'Female' : 'Male'}</dd></div>
      <div><dt>Date of birth</dt><dd>{s.dateOfBirth ? day.format(new Date(s.dateOfBirth)) : 'Not recorded'}</dd></div>
      <div><dt>Address</dt><dd>{s.address ?? 'Not recorded'}</dd></div>
      {s.guardians.map((g, i) => (
        <div key={i}>
          <dt>{g.relationship}</dt>
          <dd>{g.fullName}{g.phone && <small><a href={`tel:${g.phone}`}>{g.phone}</a></small>}{g.email && <small><a href={`mailto:${g.email}`}>{g.email}</a></small>}</dd>
        </div>
      ))}
      {!s.guardians.length && <div><dt>Guardian</dt><dd>Not recorded</dd></div>}
    </dl>
  </section>
)

function ReportCard({ report, title }: { report: Report; title: string }) {
  const { student, terms, passMark } = report
  const isStudent = useUser().role === 'student'
  const [chosen, setChosen] = useState<number>()
  const term = terms.find((t) => t.termId === chosen) ?? terms[0]
  return (
    <>
      <PageHeader title={title} intro={`Exam number ${student.examNumber}, ${student.className ?? 'not in a class this year'}${student.status === 'active' ? '' : ` (${student.status})`}`}>
        {term && <>
          <Select label="Term" value={term.termId} onChange={(e) => setChosen(Number(e.target.value))}>
            {terms.map((t) => <option key={t.termId} value={t.termId}>{t.term} {t.year}</option>)}
          </Select>
          <Button variant="secondary" onClick={() => print()}><Printer size={18} /> Print report card</Button>
        </>}
      </PageHeader>
      {!term ? (
        <Empty><p>{isStudent ? 'Your results will appear here once the school publishes them.' : 'No marks have been recorded for this student yet.'}</p></Empty>
      ) : (
        <article className="report">
          <div className="print-only">
            <h1>Kafumbwe Secondary School</h1>
            <p>Report card: {student.fullName}, exam number {student.examNumber}</p>
          </div>
          <h2>{term.term} {term.year}, {term.className}</h2>
          {!term.published && <p className="note no-print">These results are not published yet, so {student.fullName} cannot see them.</p>}
          <div className="table-wrap">
            <table className="register report-table">
              <thead><tr><th>Subject</th><th className="num">Mark</th><th>Grade</th><th className="wide-only">Entered by</th></tr></thead>
              <tbody>
                {term.results.map((r) => (
                  <tr key={r.subject}>
                    <td>{r.subject}</td><td className="num">{r.score}%</td><td><BandTag band={r.band} /></td><td className="wide-only">{r.teacher}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><th scope="row">Average</th><td className="num">{term.average}%</td><td><BandTag band={term.band} /></td><td className="wide-only" /></tr></tfoot>
            </table>
          </div>
          <p className="muted small">Pass mark {passMark}%.</p>
          <div className="signatures print-only"><span>Class teacher</span><span>Head teacher</span><span>Date</span></div>
        </article>
      )}
    </>
  )
}
