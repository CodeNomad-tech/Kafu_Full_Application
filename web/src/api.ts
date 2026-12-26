import { QueryClient, queryOptions } from '@tanstack/react-query'

export type Role = 'admin' | 'teacher' | 'student'
export type Band = 'Distinction' | 'Merit' | 'Credit' | 'Below pass'
export interface User { id: number; username: string; fullName: string; role: Role; mustChangePassword: boolean }
export interface Term {
  id: number; yearId: number; year: number; name: string; startsOn: string | null; endsOn: string | null
  isCurrent: boolean; published: boolean
}
export interface Named { id: number; name: string }
export interface SchoolClass extends Named { level: number; students: number }
export interface Subject extends Named { code: string }
export interface School {
  classes: SchoolClass[]
  subjects: Subject[]
  years: { id: number; year: number }[]
  terms: Term[]
  /** null for administrators, who may mark anything */
  myAssignments: { yearId: number; classId: number; subjectId: number }[] | null
}
export type StudentStatus = 'active' | 'completed' | 'transferred' | 'withdrawn'
export interface Student {
  id: number; examNumber: string; firstName: string; lastName: string; fullName: string; sex: 'female' | 'male'
  dateOfBirth: string | null; address: string | null; status: StudentStatus; hasLogin: boolean
  /** null when not placed in a class for the current year */
  classId: number | null; className: string | null
}
export interface Guardian { fullName: string; relationship: string; phone: string | null; email: string | null }
export interface StudentDetail extends Student { guardians: Guardian[] }
export interface Login { fullName: string; username: string; password: string; className?: string | null }
export interface Staff {
  id: number; username: string; fullName: string; title: string | null; firstName: string; lastName: string
  employeeNumber: string | null; phone: string | null; email: string | null
  role: 'admin' | 'teacher'; active: boolean; pendingFirstSignIn: boolean
  assignments: { classId: number; subjectId: number; className: string; subjectName: string }[]
}
export interface Report {
  student: StudentDetail
  passMark: number
  terms: {
    termId: number; term: string; year: number; className: string; published: boolean; average: number; band: Band
    results: { subject: string; score: number; band: Band; teacher: string }[]
  }[]
}
export interface MarkSheet {
  classId: number; subjectId: number; termId: number
  className: string; subjectName: string; termName: string; locked: boolean; passMark: number
  rows: { studentId: number; examNumber: string; fullName: string; score: number | null; band: Band | null }[]
}
export interface Dashboard {
  term: Term | null; passMark: number; students: number; average: number | null
  marksEntered: number; marksExpected: number
  bands: { name: Band; count: number }[]
  subjects: { subject: string; average: number; count: number }[]
  topStudents: RankedStudent[]; needSupport: RankedStudent[]
  sheets: { classId: number; subjectId: number; className: string; subjectName: string; teachers: string; entered: number; total: number }[]
}
export interface RankedStudent { studentId: number; fullName: string; className: string; average: number; subjects: number }

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, err) => count < 2 && (!(err instanceof ApiError) || err.status >= 500),
    },
  },
})

export async function api<T = void>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: {
        'X-Requested-With': 'kafumbwe',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'offline', 'Could not reach the grade book. Check your connection and try again.')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const error = data?.error ?? { code: 'server_error', message: 'The grade book is not responding. Try again shortly.' }
    // The session ended: drop to the sign-in screen.
    if (error.code === 'signed_out') queryClient.setQueryData(meQuery.queryKey, null)
    throw new ApiError(res.status, error.code, error.message)
  }
  return data as T
}

export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: async () => (await api<{ user: User | null }>('/auth/me')).user,
  staleTime: Infinity,
})
export const schoolQuery = queryOptions({ queryKey: ['school'], queryFn: () => api<School>('/school') })

/** Starts from an empty cache so one person never sees data loaded for another. */
export function startSession(user: User | null) {
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
  queryClient.setQueryData(meQuery.queryKey, user)
}

export const termLabel = (t: { name: string; year: number }) => `${t.name} ${t.year}`
