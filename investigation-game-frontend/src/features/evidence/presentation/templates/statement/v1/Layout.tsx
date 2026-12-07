import { useTranslation } from 'react-i18next';
import type { LayoutProps } from '../../../catalog';
import { TablePages } from '../../../TablePages';
import { documentAsset } from '../../../documentAssets';
import definition from './definition.json';
import styles from './Layout.module.css';

export default function Layout(layout: LayoutProps) {
  const { values, locale } = layout;
  const { t } = useTranslation();
  const copy = (key: string) => t(`pages.gameRoom.evidence.viewers.statement.${key}`);
  const value = (key: string) => typeof values[key] === 'string' ? values[key] : '';
  const label = (key: string) => definition.fields.find(field => field.key === key)?.label[locale];
  const transcript = Array.isArray(values.transcript) ? values.transcript : [];
  const signature = documentAsset('signature', value('signature_asset'));

  return <TablePages layout={layout} template={definition} rowCount={transcript.length}>
    {(start, end, finalPage) => <article className={styles['testimony-modal-viewer']}>
      <div className={styles['testimony-paper']}>
        {start === 0 && <>
          <header className={styles['testimony-header']} data-document-first-page="">
            <div className={styles['testimony-agency']} dir="auto">{value('agency')}</div>
            <h2 className={styles['testimony-title']} dir="auto">{value('title') || definition.name[locale]}</h2>
            <div className={styles['testimony-meta-grid']}>
              {['date', 'case_number'].map(key => <div key={key} className={styles['meta-box']}>
                <span className={styles['meta-label']}>{copy(key === 'date' ? 'date' : 'caseNo')}</span>
                <bdi className={styles['meta-value']}>{value(key)}</bdi>
              </div>)}
            </div>
          </header>
          <div className={styles['testimony-subject-block']} data-document-first-page="">
            {['subject', 'interviewer'].map(key => <div key={key} className={styles['subject-row']}>
              <span className={styles['subject-label']}>{copy(key)}</span>
              <bdi>{value(key)}</bdi>
            </div>)}
          </div>
          {value('context') && <div className={styles['testimony-context']} data-document-first-page="">{value('context')}</div>}
        </>}
        <div className={styles['transcript-container']}>
          <div className={styles['transcript-watermark']} aria-hidden="true">{copy('watermark')}</div>
          <div className={styles['transcript-content']} data-document-rows>
            {transcript.slice(start, end).map((line, index) => <div key={index}
              className={`${styles['transcript-line']} ${styles[line.type === 'q' ? 'transcript-q' : 'transcript-a']}`}>
              <span className={styles['speaker-tag']}>{line.speaker}:</span>
              {line.text}
            </div>)}
          </div>
        </div>
        {finalPage && <footer className={styles['testimony-footer']}>
          <div className={styles['certification-statement']}>{copy('certStatement')}</div>
          <div className={styles['signature-area']}>
            <div className={styles['steno-signature']}>
              {signature && <img src={signature.url} alt={label('signature_asset')} className={styles['steno-signature-img']} />}
            </div>
            <div className={styles['signature-line']}>{copy('stenoSignature')}</div>
          </div>
        </footer>}
      </div>
    </article>}
  </TablePages>;
}
