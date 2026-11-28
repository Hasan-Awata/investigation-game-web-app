import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Definition } from '../model';
import type { LayoutProps } from './catalog';
import { DocumentPages } from './DocumentPages';
import { PaginationMeasurement } from './DocumentPaper';
import { createPagePlan } from './pagePlan';
import { paginateRows } from './paginateRows';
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
    if (!sheet || !table || !footer) return;
    const body = table.tBodies[0];
    const rows = Array.from(body.rows);
    const measure = () => {
      if (!table.offsetHeight) return;
      const { minHeight, paddingBottom } = getComputedStyle(sheet);
      const available = parseFloat(minHeight) - parseFloat(paddingBottom)
        - table.offsetTop - (table.offsetHeight - body.offsetHeight) - 1;
      const signoff = footer.offsetTop + footer.offsetHeight - table.offsetTop - table.offsetHeight;
      const heights = rows.map(row => parseFloat(getComputedStyle(row).height));
      publish(paginateRows(heights, available, signoff));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    [sheet, table, footer, ...rows].forEach(element => observer.observe(element, { box: 'border-box' }));
    return () => observer.disconnect();
  }, [measuring, publish]);

  const ends = plan ?? [rowCount];
  return <>
    {measuring && <PaginationMeasurement locale={locale}>
      <div ref={measurement} className={styles.tableMeasurement}>{children(0, rowCount, true)}</div>
    </PaginationMeasurement>}
    <DocumentPages layout={layout} totalPages={ends.length} className={styles.tablePages}>
      {index => children(ends[index - 1] ?? 0, ends[index], index === ends.length - 1)}
    </DocumentPages>
  </>;
}
