import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { LayoutProps } from './catalog';
import { paginateRows } from './paginateRows';
import styles from './TemplateRenderer.module.css';

export function TablePages({ layout: { values, locale, pageLimit, pageSelection }, rowCount, children }: {
  layout: LayoutProps;
  rowCount: number;
  children: (start: number, end: number, finalPage: boolean) => ReactNode;
}) {
  const measurement = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<{ values: LayoutProps['values']; locale: LayoutProps['locale']; ends: number[] }>();

  useLayoutEffect(() => {
    const sheet = measurement.current?.querySelector('article');
    const table = sheet?.querySelector('table');
    const footer = sheet?.querySelector('footer');
    if (!sheet || !table || !footer) return;
    const body = table.tBodies[0];
    const rows = Array.from(body.rows);
    const measure = () => {
      if (!table.offsetHeight) return;
      // Layout offsets are independent of the document viewer's zoom.
      const { minHeight, paddingBottom } = getComputedStyle(sheet);
      const available = parseFloat(minHeight) - parseFloat(paddingBottom)
        - table.offsetTop - (table.offsetHeight - body.offsetHeight) - 1;
      const signoff = footer.offsetTop + footer.offsetHeight - table.offsetTop - table.offsetHeight;
      const heights = rows.map(row => parseFloat(getComputedStyle(row).height));
      const ends = paginateRows(heights, available, signoff);
      setMeasured(current => current?.values === values && current.locale === locale && current.ends.join() === ends.join()
        ? current : { values, locale, ends });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    [sheet, table, footer, ...rows].forEach(element => observer.observe(element, { box: 'border-box' }));
    return () => observer.disconnect();
  }, [values, locale]);

  const ends = measured?.values === values && measured.locale === locale ? measured.ends : [rowCount];
  const pageCount = Math.min(ends.length, pageLimit ?? ends.length);
  const requested = pageSelection?.index;
  const selected = requested === undefined ? undefined : Math.min(requested, pageCount - 1);
  const onPageCountChange = pageSelection?.onPageCountChange;
  useLayoutEffect(() => { onPageCountChange?.(pageCount); }, [onPageCountChange, pageCount]);
  return <div className={styles.tablePages}>
    {rowCount > 1 && <div ref={measurement} className={styles.tableMeasurement} aria-hidden="true" inert>
      {children(0, rowCount, true)}
    </div>}
    {ends.slice(0, pageCount).map((end, index) => (selected === undefined || selected === index) &&
      <div key={index}>{children(ends[index - 1] ?? 0, end, index === ends.length - 1)}</div>)}
  </div>;
}
