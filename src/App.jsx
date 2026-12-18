import { useEffect } from 'react';
import { primeAudio } from '@/lib/alarmAudio';
import { installZoomLock } from '@/lib/zoomLock';
import { startAlarmSync } from '@/lib/alarmNotify';
import { Toaster } from "@/components/ui/toaster"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { BrowserRouter as Router, Route, Routes, Navigate } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import { LocalAuthProvider } from '@/lib/LocalAuthContext';
import ScrollToTop from './components/ScrollToTop';
import { ThemeProvider } from '@/lib/theme';
import { SyncProvider } from '@/lib/SyncContext';
import ProtectedRoute from '@/components/ProtectedRoute';
import Layout from '@/components/Layout';
import Home from '@/pages/Home';
import FolderDetail from '@/pages/FolderDetail';
import Journal from '@/pages/Journal';
import Birthdays from '@/pages/Birthdays';
import MapPage from '@/pages/MapPage';
import Settings from '@/pages/Settings';
import AccountPassword from '@/pages/AccountPassword';
import MyFilesPage from '@/pages/MyFilesPage';
import RecentlyDeleted from '@/pages/RecentlyDeleted';
import Login from '@/pages/Login';
import Register from '@/pages/Register';
import ForgotPassword from '@/pages/ForgotPassword';
import VerifyEmail from '@/pages/VerifyEmail';

const AuthenticatedApp = () => {
  return (
    <SyncProvider>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/verify-email" element={<VerifyEmail />} />

      <Route element={<ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
        <Route element={<Layout />}>
          <Route path="/" element={<Home />} />
          <Route path="/folder/:id" element={<FolderDetail />} />
          <Route path="/journal" element={<Journal />} />
          <Route path="/journal/birthdays" element={<Birthdays />} />
          <Route path="/map" element={<MapPage />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/password" element={<AccountPassword />} />
          <Route path="/my-files" element={<MyFilesPage />} />
          <Route path="/recently-deleted" element={<RecentlyDeleted />} />
        </Route>
      </Route>
      <Route path="*" element={<PageNotFound />} />
    </Routes>
    </SyncProvider>
  );
};

function App() {
  useEffect(() => {
    // one-time: the first real tap anywhere in the app unlocks audio +
    // vibration for the rest of the session (see primeAudio's comment) —
    // without this, alarms fired later from a background timer produce no
    // sound or vibration at all, even with everything else configured right.
    let primed = false;
    const prime = () => {
      if (primed) return;
      primed = true;
      primeAudio();
      window.removeEventListener('pointerdown', prime);
    };
    window.addEventListener('pointerdown', prime);

    // page zoom is locked on every input path (see lib/zoomLock.js),
    // except inside the photo crop frame.
    const removeZoomLock = installZoomLock();
    // keep the push server's copy of the alarms current (so they can ring
    // when the app is closed); a no-op until notifications are allowed
    const stopAlarmSync = startAlarmSync();

    // notification permission is now requested contextually from
    // AlarmModal (with an explanation of why, shown first) instead of
    // blindly here on app load with no context for what it's for.

    return () => {
      window.removeEventListener('pointerdown', prime);
      removeZoomLock();
      stopAlarmSync();
    };
  }, []);

  return (
    <AuthProvider>
      <ThemeProvider>
        <QueryClientProvider client={queryClientInstance}>
          <Router>
            <ScrollToTop />
            <LocalAuthProvider>
              <AuthenticatedApp />
            </LocalAuthProvider>
          </Router>
          <Toaster />
        </QueryClientProvider>
      </ThemeProvider>
    </AuthProvider>
  )
}

export default App