import { useTranslation } from 'react-i18next';
import { sanitizeHtml } from '@/utils/sanitize';
import type { TestimonyEvidence } from '@/types/evidence'; 
import ViewersContainer from './ViewersContainer';
import { documentAsset } from '@/features/evidence/presentation/documentAssets';
import testimonyViewer from './TestimonyViewer.module.css';

function displayText(value: unknown): string | number | undefined {
  if (typeof value === 'string' || typeof value === 'number') return value;
}

function isTranscriptLine(value: unknown): value is { speaker: string; text: string; type?: unknown } {
  return value !== null && typeof value === 'object'
    && 'speaker' in value && typeof value.speaker === 'string'
    && 'text' in value && typeof value.text === 'string';
}

export default function TestimonyViewer({ evidence }: { evidence: TestimonyEvidence }) {
  const { t } = useTranslation();
  
  const {
    agency,
    title,
    date,
    case_number,
    subject_name,
    subject,
    interviewer,
    context,
    transcript = []
  } = evidence.metadata || {};

  const displayAgency = displayText(agency) || t('pages.gameRoom.evidence.viewers.testimony.policeDept');
  const displayTitle = displayText(title) || t('pages.gameRoom.evidence.viewers.testimony.officialTranscript');
  const displayDate = displayText(date) || new Date().toLocaleDateString();
  const displayCaseNumber = displayText(case_number) || `EX-${evidence.id.toString().padStart(3, '0')}`;
  const displaySubject = displayText(subject) || displayText(subject_name) || t('pages.gameRoom.evidence.viewers.testimony.subjectFallback');
  const displayInterviewer = displayText(interviewer) || t('pages.gameRoom.evidence.viewers.testimony.interviewerFallback');
  const displayContext = displayText(context);
  const transcriptLines = Array.isArray(transcript) ? transcript.filter(isTranscriptLine) : [];

  return (
    <ViewersContainer>
      <div className={testimonyViewer['testimony-modal-viewer']}>
        <div className={testimonyViewer['testimony-paper']}>
          
          <div className={testimonyViewer['testimony-header']}>
            <div className={testimonyViewer['testimony-agency']}>{displayAgency}</div>
            <h2 className={testimonyViewer['testimony-title']}>{displayTitle}</h2>
            
            <div className={testimonyViewer['testimony-meta-grid']}>
              <div className={testimonyViewer['meta-box']}>
                <span className={testimonyViewer['meta-label']}>{t('pages.gameRoom.evidence.viewers.testimony.date')}</span>
                <span className={testimonyViewer['meta-value']}>{displayDate}</span>
              </div>
              <div className={testimonyViewer['meta-box']}>
                <span className={testimonyViewer['meta-label']}>{t('pages.gameRoom.evidence.viewers.testimony.caseNo')}</span>
                <span className={testimonyViewer['meta-value']}>{displayCaseNumber}</span>
              </div>
            </div>
          </div>

          <div className={testimonyViewer['testimony-subject-block']}>
            <div>
              <span className={testimonyViewer['subject-label']}>{t('pages.gameRoom.evidence.viewers.testimony.subject')}</span> 
              {displaySubject}
            </div>
            <div style={{ marginTop: '0.5rem' }}>
              <span className={testimonyViewer['subject-label']}>{t('pages.gameRoom.evidence.viewers.testimony.interviewer')}</span> 
              {displayInterviewer}
            </div>
          </div>

          {displayContext && (
            <div className={testimonyViewer['testimony-context']}>
              {displayContext}
            </div>
          )}

          <div className={testimonyViewer['transcript-container']}>
            <div className={testimonyViewer['transcript-watermark']}>
              {t('pages.gameRoom.evidence.viewers.testimony.watermark')}
            </div>
            
            <div className={testimonyViewer['transcript-content']}>
              {typeof transcript === 'string' ? (
                <div dangerouslySetInnerHTML={{ __html: sanitizeHtml(transcript) }} />
              ) : (
                transcriptLines.map((line, idx) => (
                  <div key={idx} 
                    className={`${testimonyViewer['transcript-line']} ${line.type === 'q' ? testimonyViewer['transcript-q'] : testimonyViewer['transcript-a']}`}>
                    <span className={testimonyViewer['speaker-tag']}>{line.speaker}:</span>
                    {line.text}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className={testimonyViewer['testimony-footer']}>
            <div className={testimonyViewer['certification-statement']}>
              {t('pages.gameRoom.evidence.viewers.testimony.certStatement')}
            </div>
            
            <div className={testimonyViewer['signature-area']}>
              <div className={testimonyViewer['steno-signature']}>
                <img 
                  src={documentAsset('signature', `signature_${String((evidence.id % 19) + 1).padStart(2, '0')}`)?.url}
                  alt="Stenographer Signature" 
                  className={testimonyViewer['steno-signature-img']} 
                />
              </div>
              <div className={testimonyViewer['signature-line']}>
                {t('pages.gameRoom.evidence.viewers.testimony.stenoSignature')}
              </div>
            </div>
          </div>

        </div>
      </div>
    </ViewersContainer>
  );
}
