import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { GameCase, User } from '@/types';
import { fetchCase, fetchCases, fetchResumableRooms } from '@/services/api';
import { logout } from '@/services/auth';
import { getLocalUser, AUTH_USER_KEY } from '@/utils/userState';
import { setSafeStorage } from '@/utils/storage';
import CaseBriefingModal from '@/pages/MainMenu/CaseBriefingModal/CaseBriefingModal';
import CaseCard from '@/pages/MainMenu/CaseCard/CaseCard';
import styles from './MainMenu.module.css';
import LanguageToggle from '@/components/LanguageToggle';

export default function MainMenu({ userId }: { userId: User['id'] }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t, i18n } = useTranslation();
  const [localUser] = useState<User | null>(() => getLocalUser());

  const catalog = useInfiniteQuery({
    queryKey: ['cases', userId],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const result = await fetchCases(pageParam, signal);
      if (!result.isSuccess) throw new Error(result.errorMessage);

      return result.value;
    },
    getNextPageParam: page => page.next_cursor,
  });
  const cases = [...new Map(catalog.data?.pages.flatMap(page => page.cases).map(row => [row.id, row])).values()];
  const currentUser = catalog.data?.pages[0]?.user;
  const user = currentUser ?? (localUser?.id === userId ? localUser : null);
  useEffect(() => {
    if (currentUser) setSafeStorage('local', AUTH_USER_KEY, currentUser);
  }, [currentUser]);

  const signOut = useMutation({
    mutationFn: async () => {
      const result = await logout();
      if (!result.isSuccess && result.status !== 401) throw new Error(result.errorMessage);
    },
  });

  const resume = useInfiniteQuery({
    queryKey: ['resumableRooms', userId],
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam, signal }) => {
      const result = await fetchResumableRooms(pageParam, signal);
      if (!result.isSuccess) throw new Error(result.errorMessage);
      return result.value;
    },
    getNextPageParam: page => page.next_before_id,
    gcTime: 0,
  });
  const sessions = resume.data?.pages.flatMap(page => page.sessions) ?? [];
  const dateFormat = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const retryResume = () => {
    if (resume.isFetchNextPageError) void resume.fetchNextPage();
    else void resume.refetch();
  };

  const selectedId = searchParams.get('case');
  const listedCase = cases.find(gameCase => String(gameCase.id) === selectedId);
  const briefing = useQuery({
    queryKey: ['cases', userId, selectedId],
    enabled: Boolean(selectedId && !listedCase && /^[1-9]\d*$/.test(selectedId)),
    queryFn: async ({ signal }) => {
      const result = await fetchCase(selectedId ?? '', signal);
      if (!result.isSuccess) throw new Error(result.errorMessage);
      return result.value.case;
    },
  });
  const selectedCase = listedCase ?? briefing.data;
  const selectCase = (id?: GameCase['id']) => {
    const next = new URLSearchParams(searchParams);
    if (id === undefined) next.delete('case');
    else next.set('case', String(id));
    setSearchParams(next, { replace: true });
  };

  return (
    <div className={styles.mainMenuContainer}>
      
      {/* 1. Navbar - Inspired exactly by the reference image */}
      <header className={styles.headerWrapper}>
        <nav className={styles.navbar}>
          <div className={styles.navLinks}>
            {user && (
              <>
                <span className={styles.navText}>
                  <span className={styles.highlight}>{user.username}</span>
                </span>
                <span className={`${styles.navText} ${styles.xpText}`}>
                  {user.XP} {t('pages.mainMenu.xp')}
                </span>
              </>
            )}

            {user?.is_admin && (
              <button className={styles.navLinkBtn} onClick={() => navigate('/admin')}>
                {t('pages.mainMenu.systemOversight')}
              </button>
            )}
            <Link className={styles.purchaseHistoryLink} to="/orders">{t('purchase.history')}</Link>
          </div>

          {user && (
            <button className={styles.actionBlockBtn} disabled={signOut.isPending} onClick={() => signOut.mutate()}>
              {t('pages.mainMenu.logout')}
            </button>
          )}
          <LanguageToggle />
        </nav>
      </header>
      {signOut.isError && <p className="terminal-text error" role="alert">{t('pages.mainMenu.logoutFailed')}</p>}

      {/* 2. Cases Roster Grid */}
      <main className={styles.rosterSection}>
        {(resume.isPending || resume.isError || sessions.length > 0) && (
          <section className={styles.resumeSection} aria-labelledby="resume-investigations">
            <h2 id="resume-investigations">{t('pages.mainMenu.resumeHeading')}</h2>
            {resume.isPending && (
              <p className={styles.loadingStatus} role="status">{t('pages.mainMenu.resumeLoading')}</p>
            )}
            {sessions.length > 0 && (
              <ul className={styles.resumeList}>
                {sessions.map(session => (
                  <li key={session.id} className={styles.resumeRow}>
                    <div className={styles.resumeDetails}>
                      <strong>{session.case_title}</strong>
                      <time dateTime={session.created_at}>{dateFormat.format(new Date(session.created_at))}</time>
                    </div>
                    <Link className={styles.resumeAction} to={`/room/${encodeURIComponent(session.invite_code)}`}
                      aria-label={t('pages.mainMenu.resumeCase', { title: session.case_title })}>
                      {t('components.caseBriefing.continueInvestigation')}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {resume.isError && (
              <div className={styles.resumeFeedback}>
                <p role="alert">{t('pages.mainMenu.resumeFailed')}</p>
                <button className={styles.resumeAction} type="button" onClick={retryResume} disabled={resume.isFetching}>
                  {t('pages.mainMenu.resumeRetry')}
                </button>
              </div>
            )}
            {resume.hasNextPage && !resume.isError && (
              <button className={styles.resumeAction} type="button" onClick={() => void resume.fetchNextPage()}
                disabled={resume.isFetching}>
                {t('pages.mainMenu.resumeMore')}
              </button>
            )}
            {resume.isFetchingNextPage && (
              <p className={styles.loadingStatus} role="status">{t('pages.mainMenu.resumeLoading')}</p>
            )}
          </section>
        )}
        {catalog.isPending && <p className={styles.loadingStatus} role="status">{t('pages.mainMenu.decrypting')}</p>}
        {catalog.error && (
          <div className={styles.resumeFeedback}>
            <p className="terminal-text error" role="alert">{catalog.error.message || t('pages.mainMenu.failedToLoad')}</p>
            <button className={styles.resumeAction} type="button" disabled={catalog.isFetching}
              onClick={() => void (catalog.isFetchNextPageError ? catalog.fetchNextPage() : catalog.refetch())}>
              {t('pages.mainMenu.resumeRetry')}
            </button>
          </div>
        )}
        {briefing.isFetching && <p className={styles.loadingStatus} role="status">{t('pages.mainMenu.decrypting')}</p>}
        {briefing.error && (
          <div className={styles.resumeFeedback}>
            <p role="alert">{t('pages.mainMenu.failedToLoad')}</p>
            <button className={styles.resumeAction} type="button" onClick={() => selectCase()}>{t('pages.mainMenu.closeCaseLink')}</button>
          </div>
        )}
        {catalog.isSuccess && cases.length === 0 && <p>{t('pages.mainMenu.emptyCatalog')}</p>}
        <div className={styles.casesGrid}>
          {cases.map((gameCase: GameCase) => (
            <div
              key={gameCase.id}
              className={styles.caseCardWrapper}
              onClick={() => selectCase(gameCase.id)}
            >
              <CaseCard 
                gameCase={gameCase} 
                imageUrl={gameCase.img_url ?? undefined}
              />
            </div>
          ))}
        </div>
        {catalog.hasNextPage && !catalog.isFetchNextPageError && (
          <button className={styles.resumeAction} type="button" disabled={catalog.isFetching}
            onClick={() => void catalog.fetchNextPage()}>{t('pages.mainMenu.resumeMore')}</button>
        )}
        {catalog.isFetchingNextPage && <p className={styles.loadingStatus} role="status">{t('pages.mainMenu.decrypting')}</p>}
      </main>

      {selectedCase && (
        <CaseBriefingModal
          key={`${user?.id}:${selectedCase.id}`}
          gameCase={selectedCase}
          userId={user?.id}
          onClose={() => selectCase()}
        />
      )}
    </div>
  );
}
