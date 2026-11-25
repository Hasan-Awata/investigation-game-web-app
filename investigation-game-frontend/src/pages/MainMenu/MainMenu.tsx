import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { GameCase, User } from '@/types';
import { fetchCases, fetchResumableRooms } from '@/services/api';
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
  // Lazy initialiser, NOT `useState(null)` + `useEffect(() => setUser(getLocalUser()))`:
// an unconditional synchronous setState in an effect body trips
// `react-hooks/set-state-in-effect` (the old hydration effect only avoided the
// rule because its setState sat behind an `if`). It also removes a cascading
// render, and it removes a real pre-existing bug: hydration used to call
// JSON.parse on the raw localStorage value with no try/catch, so a corrupted
// payload threw a SyntaxError straight into render. getLocalUser never throws.
const [user, setUser] = useState<User | null>(() => getLocalUser());

  const { data: cases = [], isLoading, error } = useQuery({
    queryKey: ['cases'],
    queryFn: async () => {
      const result = await fetchCases();
      if (!result.isSuccess) throw new Error(result.errorMessage);

      setSafeStorage('local', AUTH_USER_KEY, result.value.user);
      setUser(result.value.user);
      return result.value.cases;
    }
  });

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

  const selectedCase = cases.find(gameCase => String(gameCase.id) === searchParams.get('case'));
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
        {isLoading && <p className={styles.loadingStatus} role="status">{t('pages.mainMenu.decrypting')}</p>}
        {error && <p className="terminal-text error" role="alert">{error.message || t('pages.mainMenu.failedToLoad')}</p>}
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
                userXp={user?.XP || 0}
              />
            </div>
          ))}
        </div>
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
