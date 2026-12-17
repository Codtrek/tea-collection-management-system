import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { ToastProvider } from '@/components/ui/Toast'
import { AdminAuthProvider, useAdminAuth } from './context/AdminAuthContext'
import { AdminStoreProvider } from './data/AdminStore'
import { AdminLayout } from './layout/AdminLayout'
import AdminLoginPage from './pages/AdminLoginPage'
import AdminChangePasswordPage from './pages/AdminChangePasswordPage'
import DashboardPage from './pages/DashboardPage'
import FactoriesPage from './pages/FactoriesPage'
import FactoryDetailPage from './pages/FactoryDetailPage'
import PlatformAdminsPage from './pages/PlatformAdminsPage'
import RegisterFactoryPage from './pages/RegisterFactoryPage'
import RegistrationRequestsPage from './pages/RegistrationRequestsPage'
import RequestReviewPage from './pages/RequestReviewPage'

function RequireAdminAuth() {
  const { isAuthenticated, isLoading, mustChangePassword } = useAdminAuth()
  const location = useLocation()

  if (isLoading) return null
  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
  }
  if (mustChangePassword) return <Navigate to="/change-password" replace />

  return <Outlet />
}

function RedirectIfAuthenticated() {
  const { isAuthenticated, isLoading, mustChangePassword } = useAdminAuth()

  if (isLoading) return null
  if (mustChangePassword) return <Navigate to="/change-password" replace />
  if (isAuthenticated) {
    return <Navigate to="/" replace />
  }

  return <AdminLoginPage />
}

function RequirePasswordSession() {
  const { isAuthenticated, isLoading } = useAdminAuth()
  if (isLoading) return null
  if (!isAuthenticated) return <Navigate to="/login" replace />
  return <AdminChangePasswordPage />
}

export default function AdminApp() {
  return (
    <ToastProvider>
      <AdminAuthProvider>
        <AdminStoreProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<RedirectIfAuthenticated />} />
              <Route path="/change-password" element={<RequirePasswordSession />} />
              <Route element={<RequireAdminAuth />}>
                <Route element={<AdminLayout />}>
                  <Route index element={<DashboardPage />} />
                  <Route path="requests" element={<RegistrationRequestsPage />} />
                  <Route path="requests/:id" element={<RequestReviewPage />} />
                  <Route path="factories" element={<FactoriesPage />} />
                  <Route path="factories/new" element={<RegisterFactoryPage />} />
                  <Route path="factories/:id" element={<FactoryDetailPage />} />
                  <Route path="platform-admins" element={<PlatformAdminsPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Route>
            </Routes>
          </BrowserRouter>
        </AdminStoreProvider>
      </AdminAuthProvider>
    </ToastProvider>
  )
}
