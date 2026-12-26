import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api, queryClient, meQuery, startSession, type User } from '../api'
import { useUser } from '../App'
import { Button, ErrorNote, Field, PageHeader, useToast } from '../ui'
import { Cover } from './SignIn'

function PasswordForm({ first }: { first?: boolean }) {
  const toast = useToast()
  const user = useUser()
  const form = useRef<HTMLFormElement>(null)
  const [mismatch, setMismatch] = useState(false)
  const save = useMutation({
    mutationFn: (body: object) => api<{ user: User }>('/auth/change-password', 'POST', body),
    onSuccess: (res) => {
      form.current?.reset()
      queryClient.setQueryData(meQuery.queryKey, res.user)
      toast('Password changed. Any other devices have been signed out.')
    },
  })
  return (
    <form ref={form} onSubmit={(e) => {
      e.preventDefault()
      const { confirm, ...body } = Object.fromEntries(new FormData(e.currentTarget))
      setMismatch(confirm !== body.newPassword)
      if (confirm === body.newPassword) save.mutate(body)
    }}>
      <input type="text" name="username" autoComplete="username" value={user.username} readOnly hidden />
      <Field label={first ? 'Temporary password' : 'Current password'} name="currentPassword" type="password" autoComplete="current-password" required />
      <Field label="New password" name="newPassword" type="password" autoComplete="new-password" minLength={10} required
        hint="At least 10 characters. Three or four unrelated words are strong and easy to remember." />
      <Field label="New password again" name="confirm" type="password" autoComplete="new-password" required />
      <ErrorNote error={mismatch ? new Error('The two new passwords do not match.') : save.error} />
      <Button type="submit" busy={save.isPending}>Change password</Button>
    </form>
  )
}

/** Shown instead of the app until a temporary password has been replaced. */
export function ChangePassword({ first }: { first?: boolean }) {
  const user = useUser()
  useEffect(() => { document.title = 'Choose a password | Kafumbwe Grade Book' }, [])
  return (
    <Cover>
      <h2>Choose your own password</h2>
      <p className="muted">Welcome, {user.fullName}. Replace the temporary password you were given so that only you can open your account.</p>
      <PasswordForm first={first} />
      <Button variant="quiet" onClick={async () => { await api('/auth/logout', 'POST').catch(() => {}); startSession(null) }}>Sign out</Button>
    </Cover>
  )
}

export function Account() {
  const user = useUser()
  return (
    <>
      <PageHeader title="Account" intro={`${user.fullName}, signed in as ${user.username}`} />
      <section className="narrow">
        <h2>Change password</h2>
        <PasswordForm />
      </section>
    </>
  )
}
