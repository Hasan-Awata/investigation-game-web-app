import type { Definition } from '../../../model';
import type { LayoutProps } from '../../catalog';
import { documentAsset } from '../documentAssets';
import { rowValues, textReader } from '../templateValues';
import BodyChart from './BodyChart';
import { markerPoint, type MarkerPoint } from './bodyMarkers';
import { MedicalPages } from './MedicalPages';
import { slices, type MedicalBlock } from './pagination';
import styles from './ForensicReport.module.css';

const identity = ['file_reference', 'exam_date', 'ward', 'status', 'patient', 'birth_date', 'record_number', 'sex'];
const specimenColumns = ['item', 'description', 'quantity'];

type Entry = MedicalBlock & { section: string; content: string[] };

export function ForensicReport({ layout, definition, specimenSection, conclusionSections }: {
  layout: LayoutProps;
  definition: Definition;
  specimenSection: string;
  conclusionSections: string[];
}) {
  const { values, locale } = layout;
  const title = definition.name[locale];
  const field = (key: string) => definition.fields.find(item => item.key === key);
  const label = (key: string) => field(key)?.label[locale];
  const value = textReader(values);
  const column = (group: string, key: string) => {
    const row = field(group);
    return row?.kind === 'rows' ? row.fields.find(item => item.key === key) : undefined;
  };
  const displayChoice = (key: string, choice: string) => {
    const item = column('injuries', key);
    return item?.kind === 'choice' ? item.options[choice]?.[locale] : undefined;
  };
  const entryText = (key: string): Entry[] => {
    const text = Array.from(value(key));
    return text.length ? [{ section: key, content: [], text, size: text.length }] : [];
  };
  const markers: MarkerPoint[] = [];
  const markerNumbers = new Map<string, number>();
  const format = new Intl.NumberFormat(locale);
  const injuries: Entry[] = rowValues(values, 'injuries').map(row => {
    const point = markerPoint(row.region, row.position_x, row.position_y);
    const key = point.join(',');
    let number = markerNumbers.get(key);
    if (number === undefined) {
      markers.push(point);
      number = markers.length;
      markerNumbers.set(key, number);
    }
    const marker = format.format(number);
    const summary = [displayChoice('region', row.region), displayChoice('kind', row.kind)].filter(Boolean).join(' — ');
    return { section: 'injuries', content: [marker, summary, row.detail], size: 1 };
  });
  const specimens: Entry[] = rowValues(values, specimenSection).map(row => ({
    section: specimenSection, content: specimenColumns.map(key => row[key]), size: 1,
  }));
  const entries = [...entryText('observations'), ...injuries, ...specimens, ...conclusionSections.flatMap(entryText)];
  const notes = entryText('remarks');
  const signature = (key: string) => {
    const asset = documentAsset('signature', value(key), locale);
    return asset && <img src={asset.url} alt={label(key)} width={121} height={35.2} />;
  };
  const details = (keys: string[]) => keys.map(key => <div key={key}><dt>{label(key)}</dt><dd dir="auto">{value(key) || '—'}</dd></div>);
  return <MedicalPages layout={layout} main={entries} notes={notes}>
    {(page, index, count) => <article className={styles.sheet} aria-label={title}>
      {index === 0 && <div data-medical-opening="">
        <header className={styles.header}>
          <svg className={styles.emblem} viewBox="0 0 64 64" aria-hidden="true">
            <path d="M32 3 55 11v19c0 12-9 22-23 31C18 52 9 42 9 30V11Z" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M28 17h8v9h9v8h-9v9h-8v-9h-9v-8h9Z" fill="currentColor" />
          </svg>
          <div className={styles.heading}>
            <h2>{title}</h2>
            <p dir="auto">{value('issuer')}</p>
            <p dir="auto">{value('department')}</p>
          </div>
          <div className={styles.issue}>
            {value('form_reference') && <dl>{details(['form_reference'])}</dl>}
          </div>
        </header>
        <dl className={styles.identity}>{details(identity)}</dl>
      </div>}
      <div className={styles.body}>
        <div className={styles.entries} data-medical-lane="main">
          {slices(entries, page.main).map((part, position) => {
            if (!part) return null;
            const { section, content } = entries[position];
            return <section key={position} className={styles.entry} data-medical-block={section}
              data-specimen-row={section === specimenSection ? '' : undefined}>
              <h3>{label(section)}</h3>
              {section === 'injuries' ? <div className={styles.injury}>
                <span>{content[0]}</span><div><strong>{content[1]}</strong><p dir="auto">{content[2]}</p></div>
              </div> : section === specimenSection ? <dl className={styles.specimen}>
                {specimenColumns.map((key, i) => <div key={key}>
                  <dt>{column(specimenSection, key)?.label[locale]}</dt><dd dir="auto">{content[i] || '—'}</dd>
                </div>)}
              </dl> : <p dir="auto" data-medical-text="">{part.text}</p>}
            </section>;
          })}
        </div>
        <aside className={styles.sidebar} data-medical-lane="notes">
          {index === 0 && <div data-medical-opening=""><BodyChart locale={locale} markers={markers} /></div>}
          {slices(notes, page.notes).map((part, position) => part && <section key={position}
            className={styles.notes} data-medical-block="remarks">
            <h3>{label('remarks')}</h3>
            <p dir="auto" data-medical-text="">{part.text}</p>
          </section>)}
          {!notes.length && index === 0 && <section className={styles.notes} data-medical-opening="">
            <h3>{label('remarks')}</h3>
            <p>—</p>
          </section>}
        </aside>
      </div>
      {index === count - 1 && <footer className={styles.footer}>
        <div className={styles.signed}>
          <div className={styles.signer}>
            <dl>{details(['physician'])}</dl>
            {signature('signature_asset')}
          </div>
          <dl>{details(['signed_date'])}</dl>
        </div>
        <div className={styles.review}>
          <div className={styles.signer}>
            <dl>{details(['reviewed_by'])}</dl>
            {signature('review_signature_asset')}
          </div>
        </div>
      </footer>}
      <p className={styles.folio}>
        {locale === 'ar' ? 'صفحة' : 'Page'} <bdi>{format.format(index + 1)} / {format.format(count)}</bdi>
      </p>
    </article>}
  </MedicalPages>;
}
