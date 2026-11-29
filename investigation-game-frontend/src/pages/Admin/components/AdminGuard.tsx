import { Navigate, Outlet, useMatch } from 'react-router-dom';
import { useAuthSession } from '@/hooks/useAuth';
import { useAdminTranslation } from '@/pages/Admin/hooks/useAdminTranslation';
import '@/i18n';
import styles from './AdminGuard.module.css';
import LanguageToggle from '@/components/LanguageToggle';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FORBIDDEN_EVENT, getToken, request, type ForbiddenDetail } from '@/services/request';
import { adminGrantResponse } from '@/services/accountContract';
import { adminVerificationRequired, clearAdminGrant, getAdminGrant, rememberAdminGrant } from '@/services/adminGrant';
import { useTranslation } from 'react-i18next';
import type { FormEvent } from 'react';

export default function AdminGuard() {
  const client = useQueryClient();
  const paymentWorkspace = useMatch('/admin/payments/*');
  const [denied, setDenied] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [expiresAt, setExpiresAt] = useState(() => getAdminGrant(getToken())?.expiresAt ?? 0);
  const [opened, setOpened] = useState(() => Boolean(getAdminGrant(getToken())));
  const [pending, setPending] = useState(false);
  const [verificationError, setVerificationError] = useState(false);
  const { t: translate } = useTranslation();
  useEffect(() => {
    const lock = () => {
      setExpiresAt(0);
      const filters = { queryKey: ['adminPayments'] };
      void client.cancelQueries(filters);
      client.removeQueries(filters);
    };
    window.addEventListener(adminVerificationRequired, lock);
    const timer = expiresAt ? window.setTimeout(() => clearAdminGrant(), Math.max(0, expiresAt - Date.now())) : undefined;
    return () => {
      window.removeEventListener(adminVerificationRequired, lock);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [client, expiresAt]);

  const verify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const token = getToken();
    setPending(true);
    setVerificationError(false);
    const result = await request('/admin/session', adminGrantResponse, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: values.get('password'), code: values.get('code') }),
    });
    form.reset();
    setPending(false);
    if (!result.isSuccess || !token || token !== getToken()) {
      setVerificationError(true);
      return;
    }
    rememberAdminGrant(result.value.grant, token, result.value.expires_at);
    setExpiresAt(Date.parse(result.value.expires_at));
    setOpened(true);
  };
  useEffect(() => {
    let active = true;
    const filters = { predicate: (query: { queryKey: readonly unknown[] }) => String(query.queryKey[0]).startsWith('admin') };
    void client.cancelQueries(filters).then(() => {
      if (!active) return;
      client.removeQueries(filters);
      setReady(true);
    });
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<ForbiddenDetail>).detail;
      if (!detail.endpoint.startsWith('/admin/')) return;
      setDenied(detail.message);
      void client.cancelQueries(filters);
      client.removeQueries(filters);
    };
    window.addEventListener(FORBIDDEN_EVENT, listener);
    return () => { active = false; window.removeEventListener(FORBIDDEN_EVENT, listener); };
  }, [client]);
  const { adminT } = useAdminTranslation();
  const t = adminT.component.adminGuard;
  
  // Directly subscribe to the authoritative session verification
  const { data: user, isLoading, isError } = useAuthSession();
  if (denied) return <div role="alert">{denied} <a href="/">Return to menu</a></div>;

  // Secure Loading State ensuring no premature rendering of the admin layout
  if (isLoading || !ready) {
    return (
      <div className={styles['admin-loading']}>
        <div className={`terminal-text ${styles['admin-loading-text']}`}>
          {t.loading}
        </div>
      </div>
    );
  }

  // Strictly evaluate the server-provided flag. 
  // If the user attempts access without standard authentication, bounce them.
  if (isError || !user || !user.is_admin) {
    return <Navigate to="/" replace />;
  }

  // Verification passed - yield nested routes
  return (
    <div className={styles['admin-layout']}>
      <header className={styles['admin-header']}>
        <h2 className={styles['admin-header-title']}>{t.dashboardTitle}</h2>
        <LanguageToggle />
      </header>
      <main className={styles['admin-content']}>
        {!expiresAt && (
          <form onSubmit={verify}>
            <h3>{translate('pages.adminVerification.title')}</h3>
            <label>{translate('pages.adminVerification.password')} <input name="password" type="password" required autoComplete="current-password" /></label>
            <label>{translate('pages.adminVerification.code')} <input name="code" required autoComplete="one-time-code" maxLength={64} /></label>
            <button disabled={pending}>{translate('pages.adminVerification.verify')}</button>
            {verificationError && <p role="alert">{translate('pages.adminVerification.failed')}</p>}
          </form>
        )}
        {opened && (!paymentWorkspace || expiresAt > 0) && <div hidden={!expiresAt} inert={!expiresAt}><Outlet /></div>}
      </main>
    </div>
  );
}
