import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { DeliveriesPage } from './pages/DeliveriesPage';
import { HospitalPage } from './pages/HospitalPage';
import { InventoryPage } from './pages/InventoryPage';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { PatientPortalPage } from './pages/PatientPortalPage';
import { PatientsPage } from './pages/PatientsPage';
import { PosPage } from './pages/PosPage';
import { PrescriptionsPage } from './pages/PrescriptionsPage';
import { PurchasesPage } from './pages/PurchasesPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';

function Protected({
  children,
  perms,
}: {
  children: React.ReactNode;
  perms?: string[];
}) {
  const { user, loading, can } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
        Loading workspace...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (perms && perms.length > 0 && !can(...perms)) {
    return <Navigate to={user.defaultRoute || '/overview'} replace />;
  }
  return <AppShell>{children}</AppShell>;
}

function DefaultRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={user.defaultRoute || '/overview'} replace />;
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/" element={<DefaultRedirect />} />
            <Route
              path="/overview"
              element={
                <Protected perms={['dashboard:view']}>
                  <OverviewPage />
                </Protected>
              }
            />
            <Route
              path="/pos"
              element={
                <Protected perms={['pos:bill']}>
                  <PosPage />
                </Protected>
              }
            />
            <Route
              path="/inventory"
              element={
                <Protected perms={['inventory:read']}>
                  <InventoryPage />
                </Protected>
              }
            />
            <Route
              path="/purchases"
              element={
                <Protected perms={['purchases:read']}>
                  <PurchasesPage />
                </Protected>
              }
            />
            <Route
              path="/prescriptions"
              element={
                <Protected perms={['rx:read', 'rx:upload']}>
                  <PrescriptionsPage />
                </Protected>
              }
            />
            <Route
              path="/patients"
              element={
                <Protected perms={['patients:read']}>
                  <PatientsPage />
                </Protected>
              }
            />
            <Route
              path="/hospital"
              element={
                <Protected perms={['hospital:read']}>
                  <HospitalPage />
                </Protected>
              }
            />
            <Route
              path="/reports"
              element={
                <Protected perms={['compliance:read', 'insurance:read', 'reports:financial']}>
                  <ReportsPage />
                </Protected>
              }
            />
            <Route
              path="/deliveries"
              element={
                <Protected perms={['delivery:read']}>
                  <DeliveriesPage />
                </Protected>
              }
            />
            <Route
              path="/patient-portal"
              element={
                <Protected perms={['patient:portal']}>
                  <PatientPortalPage />
                </Protected>
              }
            />
            <Route
              path="/settings"
              element={
                <Protected perms={['admin:users', 'admin:stores', 'sync:use']}>
                  <SettingsPage />
                </Protected>
              }
            />
            <Route path="*" element={<DefaultRedirect />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
