import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { api, schoolQuery, termLabel, type Dashboard as Data, type RankedStudent } from '../api'
import { useUser } from '../App'
import { Empty, Loaded, PageHeader, Select } from '../ui'

export function Dashboard() {
  const user = useUser()
  const [params, setParams] = useSearchParams()
  const termId = params.get('term') ?? ''
  const school = useQuery(schoolQuery)
  const query = useQuery({
    queryKey: ['dashboard', termId],
    queryFn: () => api<Data>(`/dashboard${termId ? `?termId=${termId}` : ''}`),
    placeholderData: (previous) => previous,
  })
  return (
    <Loaded query={query}>
      {(d) => (
        <>
          <PageHeader title="Overview" intro={user.role === 'admin' ? 'The whole school' : 'The classes and subjects you teach'}>
            {d.term && school.data && (
              <Select label="Term" value={d.term.id} onChange={(e) => setParams({ term: e.target.value }, { replace: true })}>
                {school.data.terms.map((t) => <option key={t.id} value={t.id}>{termLabel(t)}{t.isCurrent ? ' (current)' : ''}</option>)}
              </Select>
            )}
          </PageHeader>
          {d.term ? <Overview d={d} admin={user.role === 'admin'} /> : (
            <Empty>
              <p>The grade book is empty. Start with the academic year, then add classes and subjects.</p>
              {user.role === 'admin' && <Link className="btn btn-primary" to="/setup">Set up the school</Link>}
            </Empty>
          )}
        </>
      )}
    </Loaded>
  )
}

function Overview({ d, admin }: { d: Data; admin: boolean }) {
  const marked = d.bands.reduce((n, b) => n + b.count, 0)
  const belowPass = d.bands.find((b) => b.name === 'Below pass')!.count
  const largest = Math.max(1, ...d.bands.map((b) => b.count))
  return (
    <>
      <dl className="figures">
        <div><dt>Students</dt><dd>{d.students.toLocaleString()}</dd></div>
        <div><dt>Marks entered</dt><dd>{d.marksEntered.toLocaleString()}<small> of {d.marksExpected.toLocaleString()}</small></dd></div>
        <div><dt>Average mark</dt><dd>{d.average === null ? 'None yet' : `${d.average}%`}</dd></div>
        <div><dt>Marks below {d.passMark}%</dt><dd>{belowPass.toLocaleString()}</dd></div>
      </dl>

      <section>
        <h2>Mark entry</h2>
        {d.sheets.length === 0 ? (
          <Empty>
            <p>{admin ? 'No teachers have been given classes yet.' : 'You have not been given any classes yet. Ask an administrator to assign them.'}</p>
            {admin && <Link className="btn btn-primary" to="/staff">Assign teaching</Link>}
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="register">
              <thead><tr><th>Class</th><th>Subject</th>{admin && <th className="wide-only">Teacher</th>}<th>Entered</th><th><span className="sr">Open</span></th></tr></thead>
              <tbody>
                {d.sheets.map((s) => (
                  <tr key={`${s.classId}-${s.subjectId}`}>
                    <td>{s.className}</td><td>{s.subjectName}</td>{admin && <td className="wide-only">{s.teachers}</td>}
                    <td>
                      <div className="progress">
                        <span className="track"><span style={{ width: `${s.total ? (s.entered / s.total) * 100 : 0}%` }} /></span>
                        {s.entered} of {s.total}
                      </div>
                    </td>
                    <td className="end">
                      <Link to={`/marks?class=${s.classId}&subject=${s.subjectId}&term=${d.term!.id}`} aria-label={`Open marks for ${s.className} ${s.subjectName}`}>
                        {s.entered < s.total && !d.term!.published ? 'Enter marks' : 'View marks'}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {marked === 0 ? <Empty><p>Averages and grades will appear here once marks have been entered for {termLabel(d.term!)}.</p></Empty> : (
        <>
          <div className="columns">
            <section>
              <h2>Average by subject</h2>
              <ul className="bars with-pass" style={{ '--pass': `${d.passMark}%` } as React.CSSProperties}>
                {d.subjects.map((s) => (
                  <li key={s.subject} title={`${s.subject}: ${s.average}% average from ${s.count} marks`}>
                    <span className="bar-label">{s.subject}</span>
                    <span className="plot"><span className="bar" style={{ width: `${s.average}%` }} /></span>
                    <span className="bar-value">{s.average}%</span>
                  </li>
                ))}
              </ul>
              <p className="muted small">The dashed line is the pass mark, {d.passMark}%.</p>
            </section>
            <section>
              <h2>Marks by grade</h2>
              <ul className="bars">
                {d.bands.map((b) => (
                  <li key={b.name} title={`${b.name}: ${b.count} of ${marked} marks (${Math.round((b.count / marked) * 100)}%)`}>
                    <span className="bar-label">{b.name}</span>
                    <span className="plot"><span className="bar" style={{ width: `${(b.count / largest) * 100}%` }} /></span>
                    <span className="bar-value">{b.count}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <div className="columns">
            <Ranking title="Highest averages" list={d.topStudents} empty="No student has reached the pass mark yet." />
            <Ranking title="May need support" list={d.needSupport} empty={`No student is averaging below ${d.passMark}%.`} />
          </div>
        </>
      )}
    </>
  )
}

const Ranking = ({ title, list, empty }: { title: string; list: RankedStudent[]; empty: string }) => (
  <section>
    <h2>{title}</h2>
    {list.length === 0 ? <p className="muted">{empty}</p> : (
      <div className="table-wrap">
        <table>
          <thead><tr><th>Student</th><th>Class</th><th className="num">Average</th></tr></thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.studentId}>
                <td><Link to={`/students/${s.studentId}`}>{s.fullName}</Link></td><td>{s.className}</td><td className="num">{s.average}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </section>
)
