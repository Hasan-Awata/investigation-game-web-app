import { useLayoutEffect, useRef, useState } from 'react';
import { useRoomImageState } from '@/hooks/useCaseMedia';
import { useMediaVisibility } from '@/hooks/useMediaVisibility';
import { PendingIndicator } from '@/components/ChunkPending';
import { assetUrl } from '@/utils/assetUrl';
import type { LayoutProps } from '../../../../catalog';
import { DocumentPages } from '../../../DocumentPages';
import { PaginationMeasurement } from '../../../DocumentPaper';
import { createRowPagePlan } from '../../../pagePlan';
import { paginateRows } from '../../../paginateRows';
import { documentAsset, investigationsOfficeSeal } from '../../../documentAssets';
import stampText from '../../../stampText.module.css';
import rendererStyles from '../../../TemplateRenderer.module.css';
import { rowValues, textReader } from '../../../templateValues';
import definition from './definition.json';
import styles from './Layout.module.css';

const labels = new Map(definition.fields.map(field => [field.key, field.label]));
const exhibitFields = definition.fields.find(field => field.key === 'exhibits')?.fields;
const useExhibitPlan = createRowPagePlan();
type Exhibit = { number: number; description: string; photo: string; details: string[] };
const signoffs = [
  { name: 'registered_by', signature: 'registration_signature', date: 'registration_date' },
  { name: 'authorized_by', signature: 'authorization_signature', date: 'authorization_date' },
];
const copy = {
  en: {
    columns: ['Exhibit / Description', 'Collected', 'Location', 'Condition', 'Custody'],
    empty: 'No exhibits recorded.',
    missingPhoto: 'Photograph unavailable',
    loadingPhoto: 'Loading photograph…',
  },
  ar: {
    columns: ['المضبوطة / الوصف', 'الجمع', 'الموقع', 'الحالة', 'العهدة'],
    empty: 'لا توجد مضبوطات مسجّلة.',
    missingPhoto: 'الصورة غير متوفرة',
    loadingPhoto: 'جارٍ تحميل الصورة…',
  },
};

function ExhibitPhoto({ path, label, text, evidenceId, eager }: {
  path: string; label: string; text: typeof copy.en; evidenceId?: number; eager: boolean;
}) {
  const { url: src, pending } = useRoomImageState(path.startsWith('blob:') ? path : assetUrl(path),
    evidenceId, window.location.pathname.startsWith('/admin'));
  const [failed, setFailed] = useState('');

  return (
    <div className={styles.photo}>
      {src && src !== failed
        ? <img src={src} alt={label} loading={!eager && !src.startsWith('blob:') ? 'lazy' : undefined}
          onError={() => setFailed(src)} draggable={false} />
        : pending ? <span role="status" className={rendererStyles.loading}><PendingIndicator inline /> {text.loadingPhoto}</span>
        : <span role="status">{text.missingPhoto}</span>}
    </div>
  );
}

export default function Layout(layout: LayoutProps) {
  const { values, locale, evidenceId, preview } = layout;
  const measurement = useRef<HTMLDivElement>(null);
  const rows = rowValues(values, 'exhibits');
  const exhibits: Exhibit[] = rows.map((row, index) => ({
    number: index + 1,
    description: row.description?.trim() || row.reference?.trim() || '',
    photo: row.photo?.trim() ?? '',
    details: ['collected', 'location', 'condition', 'custody'].map(field => row[field]?.trim() ?? ''),
  })).filter(exhibit => exhibit.description || exhibit.photo || exhibit.details.some(Boolean));
  const { plan, publish, measuring } = useExhibitPlan(values, locale, exhibits.length > 1);

  useLayoutEffect(() => {
    const sheet = measurement.current;
    if (!sheet) return;
    const frame = sheet.querySelector<HTMLElement>('article > div');
    const header = sheet.querySelector('header');
    const table = sheet.querySelector('table');
    const footer = sheet.querySelector('footer');
    if (!frame || !header || !table || !footer) return;
    const rows = Array.from(table.tBodies[0].rows);
    const firstPageOnly = sheet.querySelectorAll<HTMLElement>('[data-document-first-page]');
    const measure = () => {
      const frameBox = frame.getBoundingClientRect();
      if (!frameBox.height) return;
      const rowHeights = rows.map(row => row.getBoundingClientRect().height);
      const tableBox = table.getBoundingClientRect();
      const inset = header.getBoundingClientRect().top - frameBox.top;
      const available = frameBox.bottom - inset - rows[0].getBoundingClientRect().top - 1;
      const signoffHeight = footer.getBoundingClientRect().bottom - tableBox.bottom;
      firstPageOnly.forEach(element => { element.hidden = true; });
      const continuationAvailable = frameBox.bottom - inset - rows[0].getBoundingClientRect().top - 1;
      firstPageOnly.forEach(element => { element.hidden = false; });
      publish(paginateRows(rowHeights, available, signoffHeight, continuationAvailable));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    [frame, header, table, footer, ...rows].forEach(element => observer.observe(element));
    return () => observer.disconnect();
  }, [measuring, publish]);

  const ends = plan ?? [exhibits.length];
  const suppressPhotos = preview || (exhibits.length > 1 && !plan);
  const totalPages = ends.length;

  return <>
    {measuring && <PaginationMeasurement locale={locale}>
      <div ref={measurement} className={styles.measurement}>
        <EvidenceLogPage values={values} locale={locale} exhibits={exhibits} index={0} totalPages={1} measurement suppressPhotos />
      </div>
    </PaginationMeasurement>}
    <DocumentPages layout={layout} totalPages={totalPages} className={styles.pages} keepMounted={!preview}
      paginationPending={exhibits.length > 1 && !plan}>
      {(index, hidden) => <EvidenceLogPage values={values} locale={locale}
        exhibits={exhibits.slice(ends[index - 1] ?? 0, ends[index])} index={index} totalPages={totalPages}
        evidenceId={evidenceId} suppressPhotos={suppressPhotos} hidden={hidden}
        selected={layout.pageSelection?.index !== undefined} />}
    </DocumentPages>
  </>;
}

function EvidenceLogPage({ values, locale, exhibits, index, totalPages, hidden, measurement, suppressPhotos, evidenceId, selected }:
Pick<LayoutProps, 'values' | 'locale' | 'evidenceId'> & {
  exhibits: Exhibit[];
  index: number;
  totalPages: number;
  hidden?: boolean;
  measurement?: boolean;
  suppressPhotos?: boolean;
  selected?: boolean;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const eager = Boolean(selected) || evidenceId === undefined;
  const photosVisible = !suppressPhotos && !hidden && exhibits.some(exhibit => exhibit.photo);
  const { ref: pageRef, ready: loadPhotos } = useMediaVisibility<HTMLElement>(photosVisible, '0px', eager);

  useLayoutEffect(() => {
    const frame = frameRef.current;
    const content = contentRef.current;
    if (!frame || !content || measurement || hidden) return;

    const fit = () => {
      if (frame.clientHeight && content.offsetHeight) {
        setScale(Math.min(1, frame.clientHeight / content.offsetHeight));
      }
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(content);
    return () => observer.disconnect();
  }, [values, locale, exhibits.length, hidden, measurement]);

  const textValue = textReader(values);
  const value = (key: string) => textValue(key).trim();
  const label = (key: string) => labels.get(key)?.[locale] ?? '';
  const title = definition.name[locale];
  const formNumber = value('form_number');
  const text = copy[locale];
  const seal = investigationsOfficeSeal(locale);
  const pageReference = index === 0 ? value('page_reference') : '';
  const storageNotice = value('storage_notice');
  const finalPage = index === totalPages - 1;
  const format = new Intl.NumberFormat(locale);
  const pageNumber = totalPages > 1 ? `${format.format(index + 1)} / ${format.format(totalPages)}` : '';

  const detail = (key: string, date = false) => {
    const content = value(key);
    if (!content) return null;
    return (
      <div>
        <dt>{label(key)}</dt>
        <dd>{date ? <time dateTime={content} dir="ltr">{content}</time> : <bdi>{content}</bdi>}</dd>
      </div>
    );
  };

  return (
    <article ref={pageRef} hidden={hidden} className={styles.sheet} aria-label={pageNumber ? `${title}, ${pageNumber}` : title}>
      <div className={styles.frame} ref={frameRef}>
        <div className={styles.content} ref={contentRef} style={scale < 1 ? { transform: `scale(${scale})` } : undefined}>
          {index === 0 && <>
            <header className={styles.header} data-document-first-page="">
              <div className={styles.caseDetails}>
                <dl>{detail('case_number')}</dl>
                <div className={styles.classification}>
                  <bdi className={stampText.ink}>مضبوطة موثّقة</bdi>
                </div>
              </div>
              {measurement ? <div className={styles.seal} /> :
                <img className={styles.seal} src={seal.url} alt={seal.label} width={320} height={245} draggable={false} />}
              <dl className={styles.formDetails}>
                <div>
                  <dt>{title}</dt>
                  {formNumber && <dd><bdi>{formNumber}</bdi></dd>}
                </div>
                {detail('issue_date', true)}
              </dl>
            </header>
            {value('handling') && <p className={styles.handling} dir="auto" data-document-first-page="">{value('handling')}</p>}
          </>}

          <table className={styles.exhibits} aria-label={title}>
            <colgroup><col className={styles.description} /><col /><col /><col /><col /></colgroup>
            <thead>
              <tr>{text.columns.map(column => <th key={column} scope="col">{column}</th>)}</tr>
            </thead>
            <tbody>
              {exhibits.map(exhibit => (
                <tr key={exhibit.number}>
                  <th scope="row">
                    {exhibit.description && <bdi className={styles.exhibitName}>{exhibit.description}</bdi>}
                    {exhibit.photo && (loadPhotos
                      ? <ExhibitPhoto key={exhibit.photo} path={exhibit.photo} label={`${exhibitFields?.find(field => field.key === 'photo')?.label[locale]} ${format.format(exhibit.number)}`}
                        text={text} evidenceId={evidenceId} eager={eager} />
                      : <div className={styles.photo} />)}
                  </th>
                  {exhibit.details.map((content, index) => <td key={text.columns[index + 1]}><bdi>{content || '—'}</bdi></td>)}
                </tr>
              ))}
              {!exhibits.length && <tr><td className={styles.empty} colSpan={text.columns.length}>{text.empty}</td></tr>}
            </tbody>
          </table>
          {finalPage && value('notes') && <p className={styles.notes} dir="auto">{value('notes')}</p>}

          {finalPage && <footer className={styles.footer}>
            {signoffs.map(signoff => {
              const asset = documentAsset('signature', value(signoff.signature));
              return (
                <dl className={styles.signoff} key={signoff.name}>
                  <div>
                    <dt>{label(signoff.name)}</dt>
                    <dd>
                      {value(signoff.name) && <bdi>{value(signoff.name)}</bdi>}
                      {asset && (measurement ? <span className={styles.signature} /> :
                        <img className={styles.signature} src={asset.url} alt={label(signoff.signature)} loading="lazy" draggable={false} />)}
                    </dd>
                  </div>
                  {detail(signoff.date, true)}
                </dl>
              );
            })}
            {storageNotice && <p className={styles.storage} dir="auto">{storageNotice}</p>}
          </footer>}
        </div>
      </div>
      {(pageReference || pageNumber) && <p className={styles.pageReference}>
        {pageReference && <bdi>{pageReference}</bdi>}
        {pageNumber && <bdi dir="ltr">{pageNumber}</bdi>}
      </p>}
    </article>
  );
}
