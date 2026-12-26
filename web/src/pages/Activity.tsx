import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../api'
import { Loaded, PageHeader, Pager } from '../ui'

interface Entry { id: number; actor: string; summary: string; createdAt: string }
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function Activity() {
  const [page, setPage] = useState(1)
  const query = useQuery({
    queryKey: ['audit', page], staleTime: 0, placeholderData: (previous) => previous,
    queryFn: () => api<{ entries: Entry[]; page: number; pages: number }>(`/audit?page=${page}`),
  })
  return (
    <>
      <PageHeader title="Activity log" intro="Every mark change and administrative action, newest first. Entries cannot be edited." />
      <Loaded query={query}>
        {(d) => (
          <>
            <div className="table-wrap">
              <table className="register">
                <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
                <tbody>
                  {d.entries.map((e) => <tr key={e.id}><td className="nowrap">{when.format(new Date(e.createdAt))}</td><td>{e.actor}</td><td>{e.summary}</td></tr>)}
                  {!d.entries.length && <tr><td colSpan={3}>Nothing has happened yet.</td></tr>}
                </tbody>
              </table>
            </div>
            <Pager page={d.page} pages={d.pages} onPage={setPage} />
          </>
        )}
      </Loaded>
    </>
  )
}
