import { useMutation } from '@tanstack/react-query'
import { useEffect, type ReactNode } from 'react'
import { api, startSession, type User } from '../api'
import { Brand } from '../App'
import { Button, ErrorNote, Field } from '../ui'

/** The exercise-book page used before sign-in. */
export const Cover = ({ children }: { children: ReactNode }) => (
  <div className="cover">
    <div className="cover-panel">
      <Brand />
      <div className="cover-title">
        <p>Kafumbwe Secondary School</p>
        <h1>Every mark, every term, in one book.</h1>
      </div>
    </div>
    <main className="cover-form">{children}</main>
  </div>
)

export function SignIn() {
  useEffect(() => { document.title = 'Sign in | Kafumbwe Grade Book' }, [])
  const signIn = useMutation({
    mutationFn: (form: FormData) => api<{ user: User }>('/auth/login', 'POST', Object.fromEntries(form)),
    onSuccess: ({ user }) => startSession(user),
  })
  return (
    <Cover>
      <form onSubmit={(e) => { e.preventDefault(); signIn.mutate(new FormData(e.currentTarget)) }}>
        <h2>Sign in</h2>
        <p className="muted">Staff use the username the school gave them. Students use their exam number.</p>
        <Field label="Username or exam number" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <ErrorNote error={signIn.error} />
        <Button type="submit" busy={signIn.isPending}>Sign in</Button>
        <p className="muted small">Forgotten your password, or never had one? Ask the school office for a new temporary password.</p>
      </form>
    </Cover>
  )
}
