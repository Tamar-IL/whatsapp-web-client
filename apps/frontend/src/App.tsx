import { Routes, Route, Navigate } from 'react-router-dom';
import { LoginPage } from './auth/LoginPage';
import { AppShell } from './app/AppShell';
import { useAuth } from './auth/AuthContext';
import { NotesTool } from './notes/NotesTool';

export function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-muted">
        Loading…
      </div>
    );
  }

  return (
    <>
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/app" replace /> : <LoginPage />} />
      <Route path="/app/*" element={user ? <AppShell /> : <Navigate to="/login" replace />} />
      <Route path="*" element={<Navigate to={user ? '/app' : '/login'} replace />} />
    </Routes>
    {/* Owner-only in-page notes, on every page — not rendered for anyone else. */}
    {user && <NotesTool />}
    </>
  );
}
