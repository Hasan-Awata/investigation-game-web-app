import { Suspense, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import ErrorBoundary from '@/components/ErrorBoundary';
import type { Template } from '../model';
import { templateDefinition, type LayoutProps } from './catalog';
import { DocumentPaper } from './templates/DocumentPaper';
import styles from './templates/TemplateRenderer.module.css';

export { PAPER_WIDTH, PAPER_HEIGHT } from './templates/DocumentPaper';

export default function TemplateRenderer({ template, renderPages, ...layout }: {
  template?: Template;
} & Omit<LayoutProps, 'values' | 'locale'>) {
  const { i18n } = useTranslation();
  const locale = i18n.language?.startsWith('ar') ? 'ar' : 'en';
  const definition = template && templateDefinition(template.id, template.version);
  const unavailable = <p role="status" data-document-unavailable={renderPages ? '' : undefined}>
    {locale === 'ar' ? 'تعذّر فتح هذا المستند.' : 'This document could not be opened.'}
  </p>;
  const loading = <p className={styles.loading} role="status">{locale === 'ar' ? 'جارٍ تحميل المستند…' : 'Loading document…'}</p>;
  const stacked = layout.pageSelection && layout.pageSelection.index === undefined;
  const inPaper = (page: ReactNode) => <DocumentPaper locale={locale} stacked={stacked}>{page}</DocumentPaper>;
  const renderThumbnails = renderPages && ((pages: ReactNode[]) => renderPages(pages.map(inPaper)));
  const fallback = (page: ReactNode) => renderThumbnails ? renderThumbnails([page]) : page;
  const content = (
    <ErrorBoundary key={`${template?.id}:${template?.version}`} fallback={fallback(unavailable)}>
      <Suspense fallback={fallback(loading)}>
        {definition && template
          ? <definition.Layout values={template.values} locale={locale} renderPages={renderThumbnails} {...layout} />
          : fallback(unavailable)}
      </Suspense>
    </ErrorBoundary>
  );

  return renderThumbnails ? content : inPaper(content);
}
