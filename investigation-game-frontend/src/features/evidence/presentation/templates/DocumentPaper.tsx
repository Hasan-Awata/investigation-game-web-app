import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Locale } from '../../model';
import styles from './TemplateRenderer.module.css';

export const PAPER_WIDTH = 800;
export const PAPER_HEIGHT = 1131;

export function DocumentPaper({ children, locale, stacked }: {
  children: ReactNode;
  locale: Locale;
  stacked?: boolean;
}) {
  return <div className={stacked ? `${styles.paper} ${styles.stackedPaper}` : styles.paper}
    style={{ width: PAPER_WIDTH, minHeight: PAPER_HEIGHT }} lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'}>
    {children}
  </div>;
}

export function PaginationMeasurement({ children, locale }: { children: ReactNode; locale: Locale }) {
  // Keep the probe outside the folder and viewer transforms, including the admin preview zoom.
  return createPortal(
    <div className={styles.paginationMeasurement} aria-hidden="true" inert>
      <DocumentPaper locale={locale}>{children}</DocumentPaper>
    </div>,
    document.body,
  );
}
