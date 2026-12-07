import type { LayoutProps } from '../../../catalog';
import { TablePages } from '../../../TablePages';
import { agencySeal, documentAsset, documentStamp } from '../../../documentAssets';
import stampText from '../../../stampText.module.css';
import definition from './definition.json';
import styles from './Layout.module.css';

const callLog = definition.fields.find(field => field.key === 'calls')!;
const communicationsSeal = agencySeal('communications');
const columns = callLog.fields ?? [];
const labels = new Map(definition.fields.map(field => [field.key, field.label]));
const details = ['main_line', 'line_owner', 'provider'];
const copy = {
  en: { agency: 'Ministry of Telecommunications', handling: 'Confidential · For official use only', release: 'Declassified Evidence', empty: 'No activity recorded.' },
  ar: { agency: 'وزارة الاتصالات', handling: 'سري . للاستخدام الرسمي فقط', release: 'أدلة رُفعت عنها السرية', empty: 'لا توجد سجلات.' },
};

export default function Layout(layout: LayoutProps) {
  const { values, locale } = layout;
  const value = (key: string) => typeof values[key] === 'string' ? values[key] : '';
  const label = (key: string) => labels.get(key)?.[locale];
  const calls = Array.isArray(values.calls) ? values.calls : [];

  const signature = documentAsset('signature', value('signature_asset'));
  const stamp = documentStamp('verified_evidence', locale);

  return <TablePages layout={layout} template={definition} rowCount={calls.length}>{(start, end, finalPage) => (
    <article className={styles.sheet}>
      {start === 0 && <>
        <header className={styles.letterhead} data-document-first-page="">
          <div>
            <p className={styles.agency}>{copy[locale].agency}</p>
            <h1>{locale === 'ar' ? callLog.label.ar : definition.name.en}</h1>
            <p className={styles.subtitle}>{copy[locale].handling}</p>
          </div>
          <img className={styles.emblem} src={communicationsSeal} alt="" draggable={false} />
          <dl className={styles.caseBox}>
            <dt>{label('case_number')}</dt>
            <dd><bdi>{value('case_number') || '—'}</bdi></dd>
          </dl>
        </header>

        <dl className={styles.details} data-document-first-page="">
          {details.map(key => <div key={key}>
            <dt>{label(key)}</dt><dd><bdi>{value(key) || '—'}</bdi></dd>
          </div>)}
        </dl>
      </>}

      <table className={styles.calls} aria-label={callLog.label[locale]}>
        <thead><tr>{columns.map(column => (
          <th scope="col" key={column.key}>{column.label[locale]}</th>
        ))}</tr></thead>
        <tbody>
          {calls.slice(start, end).map((call, index) => (
            <tr key={index}>{columns.map(column => (
              <td key={column.key}><bdi>{call[column.key] || '—'}</bdi></td>
            ))}</tr>
          ))}
          {!calls.length && <tr><td className={styles.empty} colSpan={columns.length}>{copy[locale].empty}</td></tr>}
        </tbody>
      </table>

      {finalPage && <footer className={styles.footer}>
        <dl className={styles.approval}>
          <dt>{label('approved_by')}</dt>
          <dd>
            <div className={styles.signatureLine}>
              {signature && <img src={signature.url} alt={label('signature_asset')} draggable={false} />}
            </div>
            <bdi>{value('approved_by') || '—'}</bdi>
          </dd>
        </dl>
        {stamp && <div className={styles.stamp}>
          <img src={stamp.url} alt={stamp.label[locale]} width={359} height={426} draggable={false} />
          <strong className={stampText.ink}>{copy[locale].release}</strong>
        </div>}
      </footer>}
    </article>
  )}</TablePages>;
}
