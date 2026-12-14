import { lazy, Suspense, useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth'
import { Spinner } from './ui'
import Login from './pages/Login'
import ChangePassword from './pages/ChangePassword'
import { AdminLayout, TeacherLayout } from './components/Layout'

const A = {
  Dashboard: lazy(() => import('./pages/admin/Dashboard')), Teachers: lazy(() => import('./pages/admin/Teachers')), TeacherProfile: lazy(() => import('./pages/admin/TeacherProfile')),
  Groups: lazy(() => import('./pages/admin/Groups')), Students: lazy(() => import('./pages/admin/Students')), Payments: lazy(() => import('./pages/admin/Payments')),
  Cash: lazy(() => import('./pages/admin/Cash')), Reports: lazy(() => import('./pages/admin/Reports')), Settings: lazy(() => import('./pages/admin/Settings')), Attendance: lazy(() => import('./pages/admin/AdminAttendance')), Import: lazy(() => import('./pages/admin/Import'))
}
const T = { Home: lazy(() => import('./pages/teacher/Home')), Groups: lazy(() => import('./pages/teacher/Groups')), Attendance: lazy(() => import('./pages/teacher/Attendance')), History: lazy(() => import('./pages/teacher/History')), Profile: lazy(() => import('./pages/teacher/Profile')) }
const GroupDetail = lazy(() => import('./pages/GroupDetail'))
const StudentProfile = lazy(() => import('./pages/StudentProfile'))
const Notifications = lazy(() => import('./pages/Notifications'))

const idle = (f: () => void) => ('requestIdleCallback' in window ? (window as any).requestIdleCallback(f, { timeout: 3000 }) : setTimeout(f, 1200))
function preload(role: string) { // sahifa fayllarini oldindan yuklaymiz — sahifalar orasida kutish bo‘lmaydi
  const common = [() => import('./pages/GroupDetail'), () => import('./pages/StudentProfile'), () => import('./pages/Notifications'), () => import('./components/Forms'), () => import('./components/AttendanceSheet')]
  const admin = [() => import('./pages/admin/Dashboard'), () => import('./pages/admin/Teachers'), () => import('./pages/admin/Groups'), () => import('./pages/admin/Students'), () => import('./pages/admin/Payments'), () => import('./pages/admin/Cash'), () => import('./pages/admin/Reports'), () => import('./pages/admin/Settings'), () => import('./pages/admin/Import'), () => import('./pages/admin/AdminAttendance'), () => import('./pages/admin/TeacherProfile')]
  const teacher = [() => import('./pages/teacher/Home'), () => import('./pages/teacher/Groups'), () => import('./pages/teacher/Attendance'), () => import('./pages/teacher/History'), () => import('./pages/teacher/Profile')]
  const list = [...(role === 'ADMIN' ? admin : teacher), ...common]
  let i = 0; const next = () => { if (i < list.length) { list[i++]().catch(() => {}); idle(next) } }; idle(next)
}

export default function App() {
  const { me, loading } = useAuth()
  const role = me?.role
  useEffect(() => { if (role) preload(role) }, [role])
  if (loading) return <Spinner />
  if (!me) return <Login />
  if (me.must_change_password) return <ChangePassword forced />
  const home = me.role === 'ADMIN' ? '/admin' : '/teacher'
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        {me.role === 'ADMIN' ? (
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<A.Dashboard />} />
            <Route path="teachers" element={<A.Teachers />} /><Route path="teachers/:id" element={<A.TeacherProfile />} />
            <Route path="groups" element={<A.Groups />} /><Route path="groups/:id" element={<GroupDetail />} />
            <Route path="students" element={<A.Students />} /><Route path="students/:id" element={<StudentProfile />} />
            <Route path="attendance" element={<A.Attendance />} />
            <Route path="payments" element={<A.Payments />} /><Route path="cash" element={<A.Cash />} />
            <Route path="reports" element={<A.Reports />} /><Route path="notifications" element={<Notifications />} />
            <Route path="settings" element={<A.Settings />} /><Route path="import" element={<A.Import />} />
          </Route>
        ) : (
          <Route path="/teacher" element={<TeacherLayout />}>
            <Route index element={<T.Home />} />
            <Route path="groups" element={<T.Groups />} /><Route path="groups/:id" element={<GroupDetail />} />
            <Route path="students/:id" element={<StudentProfile />} />
            <Route path="attendance" element={<T.Attendance />} /><Route path="history" element={<T.History />} />
            <Route path="notifications" element={<Notifications />} /><Route path="profile" element={<T.Profile />} />
          </Route>
        )}
        <Route path="*" element={<Navigate to={home} replace />} />
      </Routes>
    </Suspense>
  )
}
