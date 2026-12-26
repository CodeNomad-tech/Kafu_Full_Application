import { useQuery } from '@tanstack/react-query'
import { BookOpenCheck, ClipboardPen, History, LayoutDashboard, LogOut, Menu, School, UserRound, UsersRound, GraduationCap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createBrowserRouter, Link, Navigate, NavLink, Outlet, RouterProvider, useLocation } from 'react-router'
import { api, meQuery, startSession, type Role, type User } from './api'
import { Account, ChangePassword } from './pages/Account'
import { Activity } from './pages/Activity'
import { Dashboard } from './pages/Dashboard'
import { Marks } from './pages/Marks'
import { MyResults, StudentReport } from './pages/Report'
import { Setup } from './pages/Setup'
import { SignIn } from './pages/SignIn'
import { Staff } from './pages/Staff'
import { Students } from './pages/Students'
import { Empty, Loaded, PageHeader, useToast } from './ui'

const nav: { to: string; label: string; icon: typeof School; roles: Role[] }[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, roles: ['admin', 'teacher'] },
  { to: '/marks', label: 'Enter marks', icon: ClipboardPen, roles: ['admin', 'teacher'] },
  { to: '/students', label: 'Students', icon: GraduationCap, roles: ['admin', 'teacher'] },
  { to: '/staff', label: 'Staff', icon: UsersRound, roles: ['admin'] },
  { to: '/setup', label: 'School setup', icon: School, roles: ['admin'] },
  { to: '/activity', label: 'Activity log', icon: History, roles: ['admin'] },
  { to: '/', label: 'My results', icon: BookOpenCheck, roles: ['student'] },
  { to: '/account', label: 'Account', icon: UserRound, roles: ['admin', 'teacher', 'student'] },
]
const roleName: Record<Role, string> = { admin: 'Administrator', teacher: 'Teacher', student: 'Student' }

export const useUser = () => useQuery(meQuery).data as User

export const Brand = () => (
  <span className="brand"><img src="/favicon.svg" alt="" width="34" height="34" /><span>Kafumbwe<small>Grade Book</small></span></span>
)

const wide = () => matchMedia('(min-width: 861px)').matches

/**
 * One menu, always on the left. On a wide screen it sits beside the page and the button folds it
 * away; on a narrow screen the same button slides it in from the left, over the page.
 */
function Shell() {
  const user = useUser()
  const toast = useToast()
  const [open, setOpen] = useState(() => wide() && localStorage.getItem('menu') !== 'closed')
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLElement>(null)
  const { pathname } = useLocation()
  useEffect(() => { scrollTo(0, 0) }, [pathname])

  const toggle = () => {
    if (wide()) localStorage.setItem('menu', open ? 'closed' : 'open')
    setOpen(!open)
  }
  useEffect(() => {
    // Opened over the page: take keyboard users straight into the menu.
    if (open && !wide()) menu.current?.querySelector('a')?.focus()
  }, [open])
  const closeOverlay = () => { if (!wide()) setOpen(false) }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !open || wide() || document.querySelector('dialog[open]')) return
      setOpen(false)
      button.current?.focus()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [open])

  const signOut = async () => {
    try {
      await api('/auth/logout', 'POST')
      startSession(null)
    } catch (err) {
      toast((err as Error).message)
    }
  }
  return (
    <div className={`shell ${open ? 'menu-open' : ''}`}>
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar no-print">
        <button ref={button} type="button" className="menu-btn" aria-expanded={open} aria-controls="menu" onClick={toggle}>
          <Menu size={22} aria-hidden /> Menu
        </button>
        <Link to="/" onClick={closeOverlay}><Brand /></Link>
      </header>
      <div className="backdrop no-print" onClick={closeOverlay} />
      <aside ref={menu} id="menu" className="sidebar no-print">
        <nav aria-label="Main">
          {nav.filter((n) => n.roles.includes(user.role)).map(({ to, label, icon: Icon }) => (
            <NavLink key={label} to={to} end={to === '/'} onClick={closeOverlay}><Icon size={19} aria-hidden />{label}</NavLink>
          ))}
        </nav>
        <div className="who">
          <p>{user.fullName}<small>{roleName[user.role]}</small></p>
          <button type="button" onClick={signOut}><LogOut size={18} aria-hidden /> Sign out</button>
        </div>
      </aside>
      <main id="main" tabIndex={-1}><Outlet /></main>
    </div>
  )
}

const NotFound = () => (
  <>
    <PageHeader title="Page not found" />
    <Empty><p>There is nothing at this address.</p><Link className="btn btn-primary" to="/">Go to the start page</Link></Empty>
  </>
)

/** Only the pages for this role are registered. The server enforces the same rules on the data. */
function routerFor(role: Role) {
  const pages = role === 'student' ? [{ index: true, element: <MyResults /> }] : [
    { index: true, element: <Dashboard /> },
    { path: 'marks', element: <Marks /> },
    { path: 'students', element: <Students /> },
    { path: 'students/:id', element: <StudentReport /> },
    ...(role === 'admin' ? [
      { path: 'staff', element: <Staff /> },
      { path: 'setup', element: <Setup /> },
      { path: 'activity', element: <Activity /> },
    ] : []),
  ]
  return createBrowserRouter([{
    element: <Shell />,
    children: [...pages, { path: 'account', element: <Account /> }, { path: 'sign-in', element: <Navigate to="/" replace /> }, { path: '*', element: <NotFound /> }],
  }])
}

function SignedIn({ role }: { role: Role }) {
  const [router] = useState(() => routerFor(role))
  useEffect(() => () => router.dispose(), [router])
  return <RouterProvider router={router} />
}

export function App() {
  const me = useQuery(meQuery)
  return (
    <Loaded query={me}>
      {(user) => !user ? <SignIn /> : user.mustChangePassword ? <ChangePassword first /> : <SignedIn key={user.id} role={user.role} />}
    </Loaded>
  )
}
