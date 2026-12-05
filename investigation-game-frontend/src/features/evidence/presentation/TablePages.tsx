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
    const body = table?.tBodies[0] ?? sheet?.querySelector<HTMLElement>('[data-document-rows]');
    if (!sheet || !body || !footer) return;
    const region = table ?? body;
    const rows = Array.from(body.children);
    const measure = () => {
      if (!region.offsetHeight) return;
      const { minHeight } = getComputedStyle(sheet);
      const content = region.parentElement ?? sheet;
      const bottomPadding = [sheet, ...(content === sheet ? [] : [content])]
        .reduce((total, element) => total + parseFloat(getComputedStyle(element).paddingBottom), 0);
      const sheetTop = sheet.getBoundingClientRect().top;
      const bodyTop = body.getBoundingClientRect().top;
      const regionBottom = region.getBoundingClientRect().bottom;
      const available = parseFloat(minHeight) - bottomPadding - (bodyTop - sheetTop)
        - (table ? regionBottom - body.getBoundingClientRect().bottom : 0) - 1;
      const signoff = footer.getBoundingClientRect().bottom - regionBottom;
      const heights = rows.map((row, index) => table
        ? parseFloat(getComputedStyle(row).height)
        : (rows[index + 1]?.getBoundingClientRect().top ?? body.getBoundingClientRect().bottom) - row.getBoundingClientRect().top);
      publish(paginateRows(heights, available, signoff));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    [sheet, region, footer, ...rows].forEach(element => observer.observe(element, { box: 'border-box' }));
    return () => observer.disconnect();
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
