import type { Definition } from '../../../../../model';
import type { LayoutProps } from '../../../../catalog';
import { TablePages } from '../../../TablePages';
import { agencySeal, documentAsset, documentStamp } from '../../../documentAssets';
import stampText from '../../../stampText.module.css';
import { rowValues, textReader } from '../../../templateValues';
import definition from './definition.json';
import styles from './Layout.module.css';

const fields = (definition as Definition).fields;
const financeSeal = agencySeal('finance');
const labels = new Map(fields.map(field => [field.key, field.label]));
const columns = fields.find(field => field.kind === 'rows')?.fields ?? [];
const caseFields = ['case_number', 'subject', 'target', 'depository_institution', 'account_opening_date', 'case_status'];
const signoffFields = ['prepared_by', 'prepared_date', 'approved_by', 'approved_date'];
const signatureFields = new Map([['prepared_by', 'prepared_signature'], ['approved_by', 'approved_signature']]);
const copy = {
  en: {
    title: 'Financial Record',
    empty: 'No transactions recorded.',
    authority: 'Anti-Corruption Authority',
    reconciliation: 'Entries match the original trust statement',
  },
  ar: {
    title: 'كشف سجل مالي',
    empty: 'لا توجد معاملات مسجّلة.',
    authority: 'هيئة مكافحة الفساد',
    reconciliation: 'طُوبقت القيود مع كشف الأمانات الأصلي',
  },
};

function amountWithoutCurrency(amount: string) {
  const numeric = amount.replace(/\p{Sc}/gu, '').match(
    /^\s*(?:[A-Z]{3}\s*)?(\(?[+\-−]?\s*\p{Nd}[\p{Nd}.,٬٫\s]*\)?)\s*(?:[A-Z]{3})?\s*$/u,
  );
  return numeric?.[1].trim() ?? amount;
}

export default function Layout(layout: LayoutProps) {
  const { values, locale } = layout;
  const value = textReader(values);
  const transactions = rowValues(values, 'transactions');

  const certifiedStamp = documentStamp('officially_certified', locale);
  const investigationStamp = documentStamp('under_investigation', locale);
  const classificationStamp = documentStamp('top_secret', locale);
  const fileId = value('file_id');
  const pageReference = value('page_reference');
  const barcode = fileId && /^[0-9A-Z .$/+%-]+$/i.test(fileId) ? `*${fileId.toUpperCase()}*` : '';

  const detail = (key: string) => {
    const content = value(key);
    const isDate = key.endsWith('_date');
    const signatureKey = signatureFields.get(key);
    const signature = signatureKey && documentAsset('signature', value(signatureKey));
    return (
      <div key={key}>
        <dt>{labels.get(key)?.[locale]}</dt>
        <dd>
          {isDate && content ? <time dateTime={content} dir="ltr">{content}</time> : <bdi>{content || '—'}</bdi>}
          {signatureKey && signature && <img className={styles.signature} src={signature.url}
            alt={labels.get(signatureKey)?.[locale]} draggable={false} />}
        </dd>
      </div>
    );
  };

  return <TablePages layout={layout} template={definition} rowCount={transactions.length}>{(start, end, finalPage) => (
    <article className={styles.sheet}>
      <div className={styles.content}>
        {start === 0 && <>
          <header className={styles.header} data-document-first-page="">
            <img className={styles.seal} src={financeSeal}
              alt={locale === 'ar' ? 'وزارة المالية' : 'Ministry of Finance'} draggable={false} />
            <h1 className={styles.title}>{copy[locale].title}</h1>
            <div className={styles.archiveStamp}
              style={classificationStamp && { borderImageSource: `url("${classificationStamp.url}")` }}>
              <bdi className={stampText.ink}>نسخة مصدّقة</bdi>
            </div>
          </header>

          <dl className={styles.caseDetails} data-document-first-page="">{caseFields.map(detail)}</dl>
        </>}

        <table className={styles.transactions} aria-label={labels.get('transactions')?.[locale]}>
          <colgroup>
            <col className={styles.dateColumn} />
            <col /><col />
            <col className={styles.amountColumn} />
            <col className={styles.idColumn} />
            <col className={styles.statusColumn} />
          </colgroup>
          <thead><tr>{columns.map(column => (
            <th key={column.key} data-column={column.key} scope="col">{column.label[locale]}</th>
          ))}</tr></thead>
          <tbody>
            {transactions.slice(start, end).map((transaction, index) => (
              <tr key={index}>
                {columns.map(column => {
                  const content = transaction[column.key] ?? '';
                  const isAmount = column.key === 'amount';
                  return (
                    <td key={column.key} data-column={column.key}>
                      {column.kind === 'date' && content
                        ? <time dateTime={content} dir="ltr">{content}</time>
                        : <bdi>{(isAmount ? amountWithoutCurrency(content) : content) || '—'}</bdi>}
                    </td>
                  );
                })}
              </tr>
            ))}
            {!transactions.length && <tr><td colSpan={columns.length}>{copy[locale].empty}</td></tr>}
          </tbody>
        </table>

        {finalPage && <footer className={styles.footer}>
          <dl className={styles.signoff}>
            {signoffFields.map(detail)}
          </dl>
          <div className={styles.attestation}>
            <dl>{detail('declassification')}</dl>
            {investigationStamp && <div className={styles.roundStamp}>
              <img src={investigationStamp.url} alt={investigationStamp.label[locale]} draggable={false} />
              <bdi className={stampText.ink}>{copy[locale].reconciliation}</bdi>
            </div>}
            {certifiedStamp && <div className={styles.authorityStamp}>
              <img src={certifiedStamp.url} alt={certifiedStamp.label[locale]} width={359} height={441} draggable={false} />
              <bdi className={stampText.ink}>{copy[locale].authority}</bdi>
            </div>}
          </div>
          {(fileId || pageReference) && (
            <div className={styles.filing}>
              {fileId && <div className={styles.fileId}>
                {barcode && <span className={styles.barcode} dir="ltr" aria-hidden="true">{barcode}</span>}
                <span>{labels.get('file_id')?.[locale]} <bdi>{fileId}</bdi></span>
              </div>}
              {pageReference && <p dir="auto">{pageReference}</p>}
              {barcode && <span className={styles.barcode} dir="ltr" aria-hidden="true">{barcode}</span>}
            </div>
          )}
        </footer>}
      </div>
    </article>
  )}</TablePages>;
}
