import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Definition } from '../model';
import type { LayoutProps } from './catalog';
import { DocumentPages } from './DocumentPages';
import { PaginationMeasurement } from './DocumentPaper';
import { createPagePlan } from './pagePlan';
import { paginateRowRanges } from './paginateRows';
import styles from './TemplateRenderer.module.css';

const useTablePlan = createPagePlan<number[]>((a, b) => a.join() === b.join());

export function TablePages({ layout, template, rowCount, children }: {
  layout: LayoutProps;
  template: Pick<Definition, 'id' | 'version'>;
  rowCount: number;
  children: (start: number, end: number, finalPage: boolean) => ReactNode;
}) {
  const { values, locale } = layout;
  const measurement = useRef<HTMLDivElement>(null);
  const { plan, publish, measuring } = useTablePlan(values, `${template.id}:${template.version}:${locale}`, rowCount > 1);

  useLayoutEffect(() => {
    const sheet = measurement.current?.querySelector('article');
    const table = sheet?.querySelector('table');
    const footer = sheet?.querySelector('footer');
    const body = table?.tBodies[0] ?? sheet?.querySelector<HTMLElement>('[data-document-rows]');
    if (!sheet || !body || !footer) return;
    const rows = Array.from(body.children) as HTMLElement[];
    const firstPageOnly = sheet.querySelectorAll<HTMLElement>('[data-document-first-page]');
    const measure = () => {
      if (!sheet.offsetHeight) return;
      const paperHeight = parseFloat(getComputedStyle(sheet).minBlockSize || getComputedStyle(sheet).minHeight);
      if (!Number.isFinite(paperHeight)) return;
      // Measure each candidate with the same headers, row boundaries, and footer as the visible page.
      const ends = paginateRowRanges(rows.length, (start, end, finalPage) => {
        firstPageOnly.forEach(element => { element.hidden = start !== 0; });
        footer.hidden = !finalPage;
        rows.forEach((row, index) => { row.hidden = index < start || index >= end; });
        return sheet.getBoundingClientRect().height <= paperHeight;
      });
      firstPageOnly.forEach(element => { element.hidden = false; });
      footer.hidden = false;
      rows.forEach(row => { row.hidden = false; });
      publish(ends);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    [sheet, body, footer, ...rows].forEach(element => observer?.observe(element, { box: 'border-box' }));
    document.fonts?.addEventListener('loadingdone', measure);
    return () => {
      observer?.disconnect();
      document.fonts?.removeEventListener('loadingdone', measure);
    };
  }, [measuring, publish]);

  const ends = plan ?? [rowCount];
  return <>
    {measuring && <PaginationMeasurement locale={locale}>
      <div ref={measurement} className={styles.tableMeasurement}>{children(0, rowCount, true)}</div>
    </PaginationMeasurement>}
    <DocumentPages layout={layout} totalPages={ends.length} className={styles.tablePages}
      paginationPending={rowCount > 1 && !plan}>
      {index => children(ends[index - 1] ?? 0, ends[index], index === ends.length - 1)}
    </DocumentPages>
  </>;
}
