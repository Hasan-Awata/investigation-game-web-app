import { useState, useEffect, useRef, useCallback, useSyncExternalStore, lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';

import MainMenu from '@/pages/MainMenu/MainMenu';
import Auth from '@/pages/Auth/Auth';
import { getToken, subscribeSession } from '@/services/request';
import { AUTH_USER_KEY } from '@/utils/userState';
import { removeSafeStorage } from '@/utils/storage';
import { useAuthSession } from '@/hooks/useAuth';
import ErrorBoundary from '@/components/ErrorBoundary';
import { useTranslation } from 'react-i18next';
import ChunkPending from '@/components/ChunkPending';
import type { User } from '@/types';

const Orders = lazy(() => import('@/pages/Orders'));
const GameRoom = lazy(() => import('@/pages/GameRoom/GameRoom'));
const AdminGuard = lazy(() => import('@/pages/Admin/components/AdminGuard'));
const AdminDashboard = lazy(() => import('@/pages/Admin/AdminDashboard'));
const AdminPayments = lazy(() => import('@/pages/Admin/AdminPayments'));

function RouteLoad({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const failure = (
    <div className="terminal-text">
      <p role="alert">{t('routeLoad.failed')}</p>
      <button type="button" onClick={() => window.location.reload()}>{t('routeLoad.reload')}</button>
      {' '}<Link to="/">{t('routeLoad.home')}</Link>
    </div>
  );
  return (
    <ErrorBoundary key={pathname} fallback={failure}>
      <Suspense fallback={<ChunkPending />}>{children}</Suspense>
    </ErrorBoundary>
  );
}


// Initialize the client outside the component so it doesn't recreate on re-renders
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: false, retry: 1 },
  },
});

function AppRouter() {
  const queryClient = useQueryClient();
  const subscribe = useCallback((listener: () => void) => {
    let previous = getToken();
    return subscribeSession(() => {
      const current = getToken();
      if (current === previous) return;
      if (previous) queryClient.clear();
      previous = current;
      listener();
    });
  }, [queryClient]);
  const token = useSyncExternalStore(subscribe, getToken);

  // Rely strictly on the server evaluation
  const { data: user, isLoading, isError, refetch } = useAuthSession(token);

  // The kill-switch state to instantly sever the component tree on 401
  const [isSessionRevoked, setIsSessionRevoked] = useState(false);
  const revoked = useRef(false);

  useEffect(() => {
    const handleForceLogout = () => {
      if (revoked.current) return;
      revoked.current = true;

      // Safe execution context: removeSafeStorage already swallows the
      // SecurityError thrown by restricted/sandboxed browser contexts.
      removeSafeStorage('local', AUTH_USER_KEY);

      // 2. Instantly sever the protected UI tree to prevent a refetch stampede
      setIsSessionRevoked(true);

    };

    window.addEventListener('auth:unauthorized', handleForceLogout);
    return () => window.removeEventListener('auth:unauthorized', handleForceLogout);
  }, []);

  const onAuthSuccess = (user: User) => {
    queryClient.setQueryData(['authUser', getToken()], user);
    revoked.current = false;
    setIsSessionRevoked(false);
  };

  // If the kill-switch is thrown, render the Auth module and wait for a new session
  if (isSessionRevoked) {
    return <Auth onSuccess={onAuthSuccess} />;
  }

  // Secure connection state handling
  if (token && isLoading) {
    return <div className="terminal-text">Verifying Secure Connection...</div>;
  }

  // Determine authentication purely off the TanStack query resolution
  const isAuthenticated = !!token && !!user;

  if (token && isError && !user) return <div role="alert">Unable to verify session. <button onClick={() => void refetch()}>Retry</button></div>;

  return (
    <>
      {!isAuthenticated ? (
        <Auth onSuccess={onAuthSuccess} />
      ) : (
        <ErrorBoundary fallbackMessage="The routing engine encountered an unhandled exception. Interface offline.">
          <BrowserRouter>
            <Routes>
              {/* Standard Player Routes */}
              <Route path="/" element={<MainMenu userId={user.id} />} />
              <Route path="/orders" element={<RouteLoad><Orders userId={user.id} /></RouteLoad>} />
              <Route path="/orders/:order" element={<RouteLoad><Orders userId={user.id} /></RouteLoad>} />
              <Route path="/room/:inviteCode" element={<RouteLoad><GameRoom accountId={user.id} verifiedToken={token} /></RouteLoad>} />

              {/* Protected Admin Routes */}
              <Route path="/admin" element={<RouteLoad><AdminGuard /></RouteLoad>}>
                <Route index element={<RouteLoad><AdminDashboard /></RouteLoad>} />
                <Route path="payments" element={<RouteLoad><AdminPayments /></RouteLoad>} />
                <Route path="payments/:order" element={<RouteLoad><AdminPayments /></RouteLoad>} />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </ErrorBoundary>
      )}
    </>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppRouter />
    </QueryClientProvider>
  );
}
