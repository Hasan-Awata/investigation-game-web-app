import { Fragment, useLayoutEffect, type ReactNode } from 'react';
import type { LayoutProps } from '../catalog';

export function DocumentPages({ layout, totalPages, className, keepMounted, paginationPending, children }: {
  layout: LayoutProps;
  totalPages: number;
  className: string;
  keepMounted?: boolean;
  paginationPending?: boolean;
  children: (index: number, hidden: boolean) => ReactNode;
}) {
  const { pageLimit, pageSelection, renderPages } = layout;
  const count = Math.min(totalPages, pageLimit ?? totalPages);
  const requested = pageSelection?.index;
  const selected = requested === undefined ? undefined : Math.min(requested, count - 1);
  const onPageCountChange = pageSelection?.onPageCountChange;
  useLayoutEffect(() => { onPageCountChange?.(count); }, [onPageCountChange, count]);

  if (renderPages) {
    return renderPages(Array.from({ length: count }, (_, index) =>
      <div className={className} data-document-page="" data-document-pagination-pending={paginationPending || undefined}>
        {children(index, false)}
      </div>));
  }

  const pages = Array.from({ length: count }, (_, index) => {
    const hidden = selected !== undefined && selected !== index;
    return (!hidden || keepMounted) && <Fragment key={index}>{children(index, hidden)}</Fragment>;
  });
  return <div className={className}>{pages}</div>;
}
