import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { LayoutProps } from '../../catalog';
import { DocumentPages } from '../DocumentPages';
import { PAPER_HEIGHT, PaginationMeasurement } from '../DocumentPaper';
import { fitText } from '../fitText';
import { createPagePlan } from '../pagePlan';
import chrome from '../TemplateRenderer.module.css';

import { slices, type MedicalBlock, type Span } from './pagination';

type Page = { main: Span; notes: Span };

const useMedicalPlan = createPagePlan<Page[]>((a, b) => JSON.stringify(a) === JSON.stringify(b));

function fitLane(blocks: MedicalBlock[], start: number, fits: (end: number) => boolean) {
  let offset = 0;
  for (const block of blocks) {
    const end = offset + block.size;
    if (end > start && !fits(end)) {
      const blockStart = Math.max(start, offset);
      if (!block.text) return blockStart;
      return offset + fitText(block.text, blockStart - offset, (_, next) => fits(offset + next));
    }
    offset = end;
  }
  return offset;
}

function finalBlockStart(blocks: MedicalBlock[]) {
  return blocks.slice(0, -1).reduce((sum, block) => sum + block.size, 0);
}

export function MedicalPages({ layout, main, notes, children }: {
  layout: LayoutProps;
  main: MedicalBlock[];
  notes: MedicalBlock[];
  children: (page: Page, index: number, count: number) => ReactNode;
}) {
  const { values, locale } = layout;
  const full: Page = {
    main: { start: 0, end: main.reduce((sum, block) => sum + block.size, 0) },
    notes: { start: 0, end: notes.reduce((sum, block) => sum + block.size, 0) },
  };
  const measureRoot = useRef<HTMLDivElement>(null);
  const { plan, publish, measuring } = useMedicalPlan(values, locale);
  const measure = useEffectEvent(() => {
    const sheet = measureRoot.current?.querySelector('article');
    const footer = sheet?.querySelector('footer');
    if (!sheet?.offsetHeight || !footer) return;
    const opening = sheet.querySelectorAll<HTMLElement>('[data-medical-opening]');
    const bind = (lane: keyof Page, blocks: MedicalBlock[]) =>
      Array.from(sheet.querySelectorAll<HTMLElement>(`[data-medical-lane="${lane}"] > [data-medical-block]`))
        .map((node, index) => ({ node, block: blocks[index], text: node.querySelector('[data-medical-text]') }));
    const mainNodes = bind('main', main);
    const noteNodes = bind('notes', notes);
    const setLane = (bound: ReturnType<typeof bind>, blocks: MedicalBlock[], span: Span) => {
      const parts = slices(blocks, span);
      bound.forEach(({ node, text, block }, index) => {
        const part = parts[index];
        node.hidden = !part;
        if (part && block.text && text) text.textContent = part.text ?? '';
      });
    };
    const setPage = (page: Page, index: number, finalPage: boolean) => {
      opening.forEach(node => { node.hidden = index !== 0; });
      footer.hidden = !finalPage;
      setLane(mainNodes, main, page.main);
      setLane(noteNodes, notes, page.notes);
    };

    const pages: Page[] = [];
    let mainStart = 0;
    let notesStart = 0;
    for (;;) {
      const index = pages.length;
      const rest: Page = { main: { start: mainStart, end: full.main.end }, notes: { start: notesStart, end: full.notes.end } };
      setPage(rest, index, true);
      // Leave room for subpixel wrapping differences in the scaled editor.
      if (sheet.offsetHeight <= PAPER_HEIGHT) {
        pages.push(rest);
        break;
      }

      const page: Page = { main: { ...rest.main, end: mainStart }, notes: { ...rest.notes, end: notesStart } };
      setPage(page, index, false);
      page.main.end = fitLane(main, mainStart, end => {
        setLane(mainNodes, main, { start: mainStart, end });
        return sheet.offsetHeight <= PAPER_HEIGHT;
      });
      setLane(mainNodes, main, page.main);
      page.notes.end = fitLane(notes, notesStart, end => {
        setLane(noteNodes, notes, { start: notesStart, end });
        return sheet.offsetHeight <= PAPER_HEIGHT;
      });
      if (page.main.end === full.main.end && page.notes.end === full.notes.end) {
        // Move an intact final block when the body fits but the sign-off needs more room.
        const mainBreak = finalBlockStart(main);
        const notesBreak = finalBlockStart(notes);
        if (mainBreak > mainStart) page.main.end = mainBreak;
        else if (notesBreak > notesStart) page.notes.end = notesBreak;
      }
      if (page.main.end === mainStart && page.notes.end === notesStart && index > 0) {
        // Metadata and the body chart are gone, so an individual row can advance.
        if (mainStart < full.main.end) page.main.end++;
        else if (notesStart < full.notes.end) page.notes.end++;
        else { pages.push(rest); break; }
      }
      pages.push(page);
      mainStart = page.main.end;
      notesStart = page.notes.end;
    }
    setPage(full, 0, true);
    publish(pages);
  });

  useLayoutEffect(() => {
    const sheet = measureRoot.current?.querySelector('article');
    if (!sheet) return;
    const run = () => measure();
    run();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(run);
    observer?.observe(sheet);
    document.fonts?.addEventListener('loadingdone', run);
    return () => {
      observer?.disconnect();
      document.fonts?.removeEventListener('loadingdone', run);
    };
  }, [measuring, values, locale]);

  const pages = plan ?? [full];
  return <>
    {measuring && <PaginationMeasurement locale={locale}>
      <div ref={measureRoot} data-medical-probe="" className={chrome.tableMeasurement}>{children(full, 0, 1)}</div>
    </PaginationMeasurement>}
    <DocumentPages layout={layout} totalPages={pages.length} className={chrome.tablePages} paginationPending={!plan}>
      {index => children(pages[index], index, pages.length)}
    </DocumentPages>
  </>;
}
