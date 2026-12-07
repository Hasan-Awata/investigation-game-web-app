import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { assetUrl } from '@/utils/assetUrl';
import { agencySeal, documentAsset, documentStamp } from '../../../documentAssets';
import stampText from '../../../stampText.module.css';
import type { LayoutProps } from '../../../catalog';
import { DocumentPages } from '../../../DocumentPages';
import { PaginationMeasurement } from '../../../DocumentPaper';
import { createPagePlan } from '../../../pagePlan';
import definition from './definition.json';
import styles from './Layout.module.css';

const fields = new Map(definition.fields.map(field => [field.key, field]));
const interiorSeal = agencySeal('interior');
const arrestColumns = definition.fields.find(field => field.key === 'arrests')?.fields ?? [];
const printImpressions = [
  { label: {en: "Right thumb", ar: "الإبهام الأيمن"}, x: -2, y: 1, angle: -12, contrast: 1.18, opacity: 0.84 },
  { label: {en: "Right index", ar: "السبابة اليمنى"}, x: 3, y: -2, angle: 9, contrast: 0.90, opacity: 0.69 },
  { label: {en: "Right middle", ar: "الوسطى اليمنى"}, x: 0, y: 2, angle: -5, contrast: 1.35, opacity: 0.93 },
  { label: {en: "Right ring", ar: "البنصر الأيمن"}, x: -3, y: -1, angle: 15, contrast: 1.05, opacity: 0.77 },
  { label: {en: "Right little", ar: "الخنصر الأيمن"}, x: 2, y: 3, angle: 22, contrast: 0.83, opacity: 0.65 },
  { label: {en: "Left thumb", ar: "الإبهام الأيسر"}, x: 2, y: 0, angle: 12, contrast: 1.27, opacity: 0.89 },
  { label: {en: "Left index", ar: "السبابة اليسرى"}, x: -1, y: -3, angle: -16, contrast: 0.94, opacity: 0.73 },
  { label: {en: "Left middle", ar: "الوسطى اليسرى"}, x: 1, y: 1, angle: 4, contrast: 1.42, opacity: 0.96 },
  { label: {en: "Left ring", ar: "البنصر الأيسر"}, x: -2, y: 3, angle: -10, contrast: 1.12, opacity: 0.82 },
  { label: {en: "Left little", ar: "الخنصر الأيسر"}, x: 3, y: -1, angle: -23, contrast: 0.79, opacity: 0.62 },
];
const traits = [
  'nationality', 'citizen', 'gender', 'race_ethnicity', 'height', 'weight', 'eye_color', 'hair_color',
];

type Block = { content: ReactNode; group?: 'arrests'; blank?: boolean };
type Page = { start: number; end: number; note?: string };
type BackgroundPlan = { pages: Page[]; hideBlanks: boolean; firstNote: string };
const useBackgroundPlan = createPagePlan<BackgroundPlan>((a, b) =>
  a.hideBlanks === b.hideBlanks && a.firstNote === b.firstNote && a.pages.length === b.pages.length &&
  a.pages.every((page, index) => page.end === b.pages[index].end && page.note === b.pages[index].note));

function fitNote(characters: string[], start: number, fits: (text: string) => boolean): number {
  let limit = Math.min(start + 128, characters.length);
  let end = start;
  while (fits(characters.slice(start, limit).join(''))) {
    end = limit;
    if (end === characters.length) return end;
    limit = Math.min(start + 2 * (end - start), characters.length);
  }
  while (limit - end > 1) {
    const middle = Math.floor((limit + end) / 2);
    if (fits(characters.slice(start, middle).join(''))) end = middle;
    else limit = middle;
  }
  // Preserve whole words when the last line ends mid-word.
  const breakAt = characters.slice(start, end).findLastIndex(character => /\s/u.test(character));
  return breakAt > 0 && end - (start + breakAt) < 40 && !/\s/u.test(characters[end]) ? start + breakAt + 1 : end;
}

function ExhibitImage({ path, label, missing, style, resolved = false }: { path: string; label: string; missing: string; style?: React.CSSProperties; resolved?: boolean }) {
  const [failed, setFailed] = useState('');
  const { url, pending } = useCaseMediaState(resolved || path.startsWith('blob:') ? path : assetUrl(path),
    window.location.pathname.startsWith('/admin'));
  if (!url || failed === url) return <span className={styles.imageFallback}
    data-document-media-pending={pending || undefined}
    data-document-unavailable={path && !pending ? '' : undefined}>{missing}</span>;
  return <img src={url} alt={label} style={style} data-document-image-fallback=""
    onError={() => setFailed(url)} draggable={false} />;
}

export default function Layout(layout: LayoutProps) {
  const { values, locale, pageSelection } = layout;
  const measureBody = useRef<HTMLDivElement>(null);
  const measureBlocks = useRef<HTMLDivElement>(null);
  const noteProbe = useRef<HTMLParagraphElement>(null);
  const findingsNoteProbe = useRef<HTMLParagraphElement>(null);
  const folder = Boolean(layout.preview && layout.renderPages);
  const { plan, publish, measuring } = useBackgroundPlan(values, folder ? `${locale}:folder` : locale);
  const tr = (en: string, ar: string) => locale === 'ar' ? ar : en;
  const label = (key: string) => fields.get(key)?.label[locale] ?? key;
  const value = (key: string) => typeof values[key] === 'string' ? values[key] : '';
  const field = (key: string, content?: ReactNode) => (
    <div className={styles.field} key={key}>
      <dt>{label(key)}</dt>
      <dd>{content ?? (fields.get(key)?.kind === 'date' && value(key)
        ? <time dateTime={value(key)} dir="ltr">{value(key)}</time>
        : <bdi>{value(key) || '—'}</bdi>)}</dd>
    </div>
  );
  const image = (key: string, missing: string) => (
    <ExhibitImage key={value(key)} path={value(key)} label={label(key)} missing={missing} />
  );
  const rows = Array.isArray(values.arrests) ? values.arrests : [];
  const notes = value('notes').trim() ? value('notes') : '';
  const recordId = value('record_id');
  const recordCharacters = Array.from(recordId);
  const useRecordBoxes = /^[A-Za-z0-9٠-٩۰-۹-]{0,12}$/u.test(recordId);
  const fingerprint = documentAsset('fingerprint', value('fingerprint_asset'));
  const signature = documentAsset('signature', value('signature_asset'));
  const stamp = documentStamp('under_investigation', locale);
  const renderNotes = (note?: string) => note
    ? <p className={styles.note} dir="auto">{note}</p>
    : <p className={styles.empty}>{tr('No notes recorded.', 'لا توجد ملاحظات مسجلة.')}</p>;
  const arrestHeading = <>
        <h2 className={styles.sectionTitle}>{label('arrests')}</h2>
        <div className={styles.columnHead} role="row">
          {arrestColumns.map(column => <span key={column.key} role="columnheader">{column.label[locale]}</span>)}
        </div>
      </>;
  const notesHeading = <h2 className={styles.sectionTitle}>{label('notes')}</h2>;

  const blocks = (measuringFindings: boolean): Block[] => [
    { content:
      <header className={styles.header}>
        <div className={styles.masthead}>
          <img className={styles.seal} src={interiorSeal} alt={tr('Ministry of Interior', 'وزارة الداخلية')} draggable={false} />
          <div><h1>{definition.name[locale]}</h1><p>{definition.category[locale]}</p></div>
        </div>
        <div className={styles.fileInfo}>
          <dl>{['reference', 'purpose_code', 'state_id'].map(key => field(key))}</dl>
          <p>{tr('Confidential · For official use only', 'سري · للاستخدام الرسمي فقط')}</p>
        </div>
      </header>,
    },
    { content:
      <section className={styles.identity} aria-label={tr('Identity', 'الهوية')}>
        <div className={styles.identityFields}>
          <dl>
            {field('subject')}
            {field('aliases')}
            {field('record_id', useRecordBoxes ? <>
              <bdi className={styles.visuallyHidden}>{recordId || '—'}</bdi>
              <span className={styles.recordBoxes} dir="ltr" aria-hidden="true">
                {Array.from({ length: 12 }, (_, index) => <span key={index}>{recordCharacters[index]}</span>)}
              </span>
            </> : undefined)}
          </dl>
          <dl className={styles.traits}>{traits.map(key => field(key))}</dl>
          <dl className={styles.birth}>
            {field('birth_date')}{field('age')}{field('tracking_number')}
          </dl>
        </div>
        <figure className={styles.portrait}>
          <div>{image('portrait', tr('Photograph unavailable', 'الصورة غير متوفرة'))}</div>
          <figcaption className={styles.portraitCaptionSpace} aria-hidden="true"><br /></figcaption>
        </figure>
      </section>,
    },
    { content: <dl className={styles.address}>{field('address')}{field('check_date')}</dl> },
    ...rows.map(row => ({
      group: 'arrests' as const,
      content: <div className={styles.arrestRow} role="row">
        {arrestColumns.map(column => <span key={column.key} role="cell">
          {column.kind === 'date' && row[column.key]
            ? <time dateTime={row[column.key]} dir="ltr">{row[column.key]}</time>
            : <bdi>{row[column.key] || '—'}</bdi>}
        </span>)}
      </div>,
    })),
    ...(!rows.length ? [{
      group: 'arrests' as const,
      content: <div role="row"><div role="cell" aria-colspan={arrestColumns.length} className={styles.emptyArrests}>
        {tr('No entries on record.', 'لا توجد مدخلات في السجل.')}
      </div></div>,
    }] : []),
    ...(rows.length < 5 ? [{
      group: 'arrests' as const,
      blank: true,
      content: <div aria-hidden="true" className={styles.blankRows}>
        {Array.from({ length: 5 - Math.max(rows.length, 1) }, (_, index) => <div key={index} />)}
      </div>,
    }] : []),
    { content:
      <section className={styles.signoff} aria-label={tr('Report sign-off', 'اعتماد التقرير')}>
        <dl>{['transfer_number', 'corrections_number', 'reviewer', 'signed_date'].map(key => field(key))}</dl>
        <div className={styles.validation}>
          <div className={styles.signature}>
            {signature && <ExhibitImage path={signature.url} label={label('signature_asset')} missing={tr('Signature unavailable', 'التوقيع غير متوفر')} resolved />}
          </div>
          <span>{label('signature_asset')}</span>
          {stamp && <div className={styles.stamp}>
            <img src={stamp.url} alt={stamp.label[locale]} draggable={false} />
            <strong className={stampText.ink}>{tr('Verified', 'معتمد')}</strong>
          </div>}
        </div>
      </section>,
    },
    { content:
      <div className={styles.findings}>
        <section>
          <h2 className={styles.sectionTitle}>{tr('Fingerprints', 'البصمات')}</h2>
          {fingerprint && <div className={styles.printGrid}>
            {printImpressions.map(({ label, x, y, angle, contrast, opacity }) => (
              <figure key={label.en}>
                <div>
                  <ExhibitImage path={fingerprint.url} label="" missing="—" resolved style={{
                    transform: `translate(${x}px, ${y}px) rotate(${angle}deg)`,
                    filter: `contrast(${contrast})`,
                    opacity,
                  }} />
                </div>
                <figcaption>{label[locale]}</figcaption>
              </figure>
            ))}
          </div>}
        </section>
        <section className={styles.findingsNotes}>
          <h2 className={styles.sectionTitle}>{label('notes')}</h2>
          {notes
            ? <p ref={measuringFindings ? findingsNoteProbe : undefined} className={styles.note} dir="auto">
                {measuringFindings ? undefined : plan?.firstNote ?? notes}
              </p>
            : renderNotes()}
        </section>
      </div>,
    },
  ];

  useLayoutEffect(() => {
    const body = measureBody.current;
    const root = measureBlocks.current;
    const probe = noteProbe.current;
    const findingsProbe = findingsNoteProbe.current;
    const notesSection = probe?.closest('section');
    if (!body || !root || !probe || !notesSection) return;
    const measure = () => {
      const elements = Array.from(root.children) as HTMLElement[];
      const heightOf = (element: HTMLElement) => Number.parseFloat(getComputedStyle(element).height);
      const arrestHeader = heightOf(elements[0]);
      const available = body.clientHeight;
      if (!available) return;
      const blockElements = elements.slice(1);
      const lastBlock = blockElements.length;
      const findings = blockElements[lastBlock - 1];
      const pages: Page[] = [];
      let hideBlanks = false;
      let start = 0;
      let used = 0;
      let inArrests = false;
      blockElements.forEach((element, index) => {
        const arrest = element.dataset.group === 'arrests';
        const header = arrest ? arrestHeader : 0;
        const height = heightOf(element);
        const required = height + (inArrests ? 0 : header);
        if (element.hasAttribute('data-blank')) {
          const signoff = heightOf(blockElements[index + 1]);
          const throughFindings = signoff + heightOf(blockElements[index + 2]);
          const space = available - used;
          if (required + signoff > space || (throughFindings <= space && required + throughFindings > space)) {
            hideBlanks = true;
            return;
          }
        }
        if (used && used + required > available) {
          pages.push({ start, end: index });
          start = index;
          used = height + header;
        } else used += required;
        inArrests = arrest;
      });
      const characters = Array.from(notes);
      let noteStart = 0;
      if (findingsProbe) {
        const spaceBeforeFindings = available - used + heightOf(findings);
        noteStart = fitNote(characters, 0, text => {
          findingsProbe.textContent = text;
          return heightOf(findings) <= spaceBeforeFindings;
        });
        used = available - spaceBeforeFindings + heightOf(findings);
        findingsProbe.textContent = '';
      }
      const firstNote = characters.slice(0, noteStart).join('');
      pages.push({ start, end: lastBlock });
      while (noteStart < characters.length) {
        // Measure the wrapped text and its heading together in the remaining page space.
        const fitted = fitNote(characters, noteStart, text => {
          probe.textContent = text;
          return notesSection.offsetHeight <= available - used;
        });
        const noteEnd = !used && fitted === noteStart ? characters.length : fitted;
        if (noteEnd > noteStart) pages[pages.length - 1].note = characters.slice(noteStart, noteEnd).join('');
        noteStart = noteEnd;
        if (noteStart < characters.length) {
          pages.push({ start: lastBlock, end: lastBlock });
          used = 0;
        }
      }
      probe.textContent = '';
      publish({ pages, hideBlanks, firstNote });
    };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    const startMeasuring = () => {
      measure();
      observer?.observe(body);
      for (const element of root.children) observer?.observe(element);
      document.fonts?.addEventListener('loadingdone', measure);
    };
    const stopWatchingMedia = () => {
      mediaObserver?.disconnect();
      root.removeEventListener('load', checkMedia, true);
      root.removeEventListener('error', checkMedia, true);
    };
    const checkMedia = () => {
      if (root.querySelector('[data-document-media-pending]') ||
        Array.from(root.querySelectorAll('img')).some(image => !image.complete ||
          (image.hasAttribute('data-document-image-fallback') && !image.naturalWidth))) return;
      stopWatchingMedia();
      startMeasuring();
    };
    const mediaObserver = folder ? new MutationObserver(checkMedia) : undefined;
    if (mediaObserver) {
      mediaObserver.observe(root, { subtree: true, childList: true, attributes: true,
        attributeFilter: ['src', 'data-document-media-pending'] });
      root.addEventListener('load', checkMedia, true);
      root.addEventListener('error', checkMedia, true);
      checkMedia();
    } else startMeasuring();
    return () => {
      stopWatchingMedia();
      observer?.disconnect();
      document.fonts?.removeEventListener('loadingdone', measure);
    };
  }, [folder, measuring, publish, notes]);

  const visibleBlocks = blocks(false);
  const pages: Page[] = plan?.pages ?? [{ start: 0, end: visibleBlocks.length }];
  const stacked = pageSelection && pageSelection.index === undefined;

  const renderPage = (start: number, end: number | undefined) => {
    const groups: { group?: Block['group']; items: ReactNode[]; index: number }[] = [];
    visibleBlocks.slice(start, end).forEach(({ group, content, blank }, offset) => {
      if (blank && plan?.hideBlanks) return;
      const previous = groups.at(-1);
      const item = <div className={styles.item} role={group === 'arrests' ? 'presentation' : undefined} key={offset}>{content}</div>;
      if (group && previous?.group === group) previous.items.push(item);
      else groups.push({ group, items: [item], index: offset });
    });
    return groups.map(({ group, items, index }) => group
      ? <section className={styles.arrests} key={index} role="table" aria-label={label(group)}>
          {arrestHeading}{items}
        </section>
      : items[0]);
  };

  return <>
    {measuring && <PaginationMeasurement locale={locale}>
      <div className={styles.report}>
        <div className={styles.measure}>
          <div className={styles.frame} ref={measureBody}>
            <div ref={measureBlocks}>
              <div className={styles.arrests}>{arrestHeading}</div>
              {blocks(true).map(({ group, content, blank }, index) => (
                <div key={index} className={styles.item} data-group={group} data-blank={blank ? '' : undefined}>{content}</div>
              ))}
            </div>
            <section className={styles.notes}>{notesHeading}<div className={styles.item}>
              <p ref={noteProbe} className={styles.note} dir="auto" />
            </div></section>
          </div>
        </div>
      </div>
    </PaginationMeasurement>}
    <DocumentPages layout={layout} totalPages={pages.length} paginationPending={!plan}
      className={stacked ? `${styles.report} ${styles.stackedReport}` : styles.report}>
      {index => {
        const { start, end, note } = pages[index];
        return <article className={styles.page}>
          {index === 0 && <img className={styles.watermark} src={interiorSeal} alt="" draggable={false} />}
          <div className={styles.frame}>
            {renderPage(start, end)}
            {note && <section className={styles.notes}>{notesHeading}<div className={styles.item}>{renderNotes(note)}</div></section>}
          </div>
          <footer className={styles.footer}>
            <span>{new Intl.NumberFormat(locale).format(index + 1)}</span>
          </footer>
        </article>;
      }}
    </DocumentPages>
  </>;
}
import { useCaseMediaState } from '@/hooks/useCaseMedia';
