import { useMutation } from '@tanstack/react-query'
import { Eye, EyeOff, Printer, X } from 'lucide-react'
import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type ButtonHTMLAttributes, type FormEvent, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes,
} from 'react'
import type { Band, Login } from './api'

export function Button({ variant = 'primary', busy, children, ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'quiet' | 'danger'; busy?: boolean }) {
  return (
    <button type="button" {...props} disabled={props.disabled || busy} className={`btn btn-${variant} ${props.className ?? ''}`}>
      {busy ? 'Working…' : children}
    </button>
  )
}

export function Field({ label, hint, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode }) {
  const id = useId()
  const [shown, setShown] = useState(false)
  const secret = props.type === 'password'
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="input-wrap">
        <input id={id} {...props} type={secret && shown ? 'text' : props.type} aria-describedby={hint ? `${id}-hint` : undefined} />
        {secret && (
          <button type="button" className="reveal" onClick={() => setShown(!shown)} aria-label={shown ? 'Hide password' : 'Show password'}>
            {shown ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        )}
      </div>
      {hint && <p className="hint" id={`${id}-hint`}>{hint}</p>}
    </div>
  )
}

export function Select({ label, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} {...props}>{children}</select>
    </div>
  )
}

export const ErrorNote = ({ error }: { error: Error | null }) =>
  error && <p className="note note-error" role="alert">{error.message}</p>

export function PageHeader({ title, intro, children }: { title: string; intro?: ReactNode; children?: ReactNode }) {
  useEffect(() => { document.title = `${title} | Kafumbwe Grade Book` }, [title])
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {intro && <p>{intro}</p>}
      </div>
      {children && <div className="actions no-print">{children}</div>}
    </header>
  )
}

/** Loading and failure states for a query; renders children once there is data. */
export function Loaded<T>({ query, children }: {
  query: { data: T | undefined; error: Error | null; refetch: () => unknown }
  children: (data: T) => ReactNode
}) {
  if (query.data !== undefined) return children(query.data)
  if (query.error) {
    return (
      <div className="empty">
        <p role="alert">{query.error.message}</p>
        <Button variant="secondary" onClick={() => query.refetch()}>Try again</Button>
      </div>
    )
  }
  return <p className="loading" role="status">Loading…</p>
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>

export const BandTag = ({ band }: { band: Band }) => (
  <span className={`band band-${band.toLowerCase().replace(' ', '-')}`}>{band}</span>
)

export function Modal({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current!
    if (!dialog.open) dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose() }}>
      <div className="modal-head">
        <h2 id={id}>{title}</h2>
        <button type="button" className="icon-btn no-print" onClick={onClose} aria-label="Close"><X size={20} /></button>
      </div>
      {children}
    </dialog>
  )
}

/** A dialog around one form: submits, shows the server's message on failure, closes on success. */
export function FormModal<T>({ title, submit, submitLabel, danger, wide, onDone, onClose, children }: {
  title: string; submit: (form: FormData) => Promise<T>; submitLabel: string; danger?: boolean; wide?: boolean
  onDone: (result: T) => void; onClose: () => void; children: ReactNode
}) {
  const save = useMutation({ mutationFn: submit, onSuccess: onDone })
  return (
    <Modal title={title} onClose={onClose} wide={wide}>
      <form onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); save.mutate(new FormData(e.currentTarget)) }}>
        {children}
        <ErrorNote error={save.error} />
        <div className="modal-actions">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={save.isPending}>{submitLabel}</Button>
        </div>
      </form>
    </Modal>
  )
}

export function LoginsModal({ logins, onClose }: { logins: Login[]; onClose: () => void }) {
  return (
    <Modal title={logins.length === 1 ? 'Sign-in details' : `Sign-in details for ${logins.length} students`} onClose={onClose} wide>
      <p className="note no-print">
        Print or copy these now. The temporary passwords cannot be shown again. Each person chooses their own password the first time they sign in.
      </p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Username</th><th>Temporary password</th></tr></thead>
          <tbody>
            {logins.map((l) => (
              <tr key={l.username}>
                <td>{l.fullName}{l.className && <small>{l.className}</small>}</td>
                <td>{l.username}</td><td><code>{l.password}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="modal-actions no-print">
        <Button variant="secondary" onClick={() => print()}><Printer size={18} /> Print</Button>
        <Button onClick={onClose}>Done</Button>
      </div>
    </Modal>
  )
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null
  return (
    <nav className="pager" aria-label="Pages">
      <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
      <span>Page {page} of {pages}</span>
      <Button variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
    </nav>
  )
}

const ToastContext = createContext<(message: string) => void>(() => {})
export const useToast = () => useContext(ToastContext)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const show = useCallback((text: string) => {
    clearTimeout(timer.current)
    setMessage(text)
    timer.current = setTimeout(() => setMessage(''), 5000)
  }, [])
  return (
    <ToastContext value={show}>
      {children}
      <div className="toast-region no-print" role="status">{message && <div className="toast">{message}</div>}</div>
    </ToastContext>
  )
}
