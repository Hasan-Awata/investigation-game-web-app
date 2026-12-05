import { useDraggable } from '@dnd-kit/core';
import type { Evidence } from '@/types';
import DocumentEvidence from './EvidenceVariants/DocumentEvidence';
import ForensicEvidence from './EvidenceVariants/ForensicEvidence';
import AudioEvidence from './EvidenceVariants/AudioEvidence';
import ImageEvidence from './EvidenceVariants/ImageEvidence';
import styles from './EvidenceCard.module.css';
import { useTranslation } from 'react-i18next';

function EvidenceCardContent({ evidence, active = true, holdSnapshot, overlay }: {
  evidence: Evidence; active?: boolean; holdSnapshot?: boolean; overlay?: boolean;
}) {
  const { t } = useTranslation();
  const { title, description } = evidence;
  switch (evidence.evidence_type) {
    case 'document': return <DocumentEvidence evidence={evidence} holdSnapshot={holdSnapshot} overlay={overlay} />;
    case 'forensic': return <ForensicEvidence evidence={evidence} />;
    case 'audio': return <AudioEvidence evidence={evidence} />;
    case 'image': return <ImageEvidence evidence={evidence} active={active} />;
    default:
      return (
        <div className={styles.unclassifiedEvidence}>
          <span className={styles.unclassifiedBadge}>{t('pages.gameRoom.evidence.board.unclassified', 'Unclassified Evidence')}</span>
          <h4 className={styles.unclassifiedTitle} dir="auto">{title}</h4>
          {description && <p className={styles.unclassifiedDescription} dir="auto">{description}</p>}
        </div>
      );
  }
}

interface EvidenceCardProps {
  evidence: Evidence;
  isNew: boolean;
  active?: boolean;
  onInspect: (evidence: Evidence) => void;
}

export default function EvidenceCard({ evidence, isNew, active, onInspect }: EvidenceCardProps) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: evidence.id,
    data: { type: 'EVIDENCE' },
  });
  const unreadLabel = isNew ? t('pages.gameRoom.layout.tabs.unreadIntel') : undefined;
  const description = evidence.evidence_type === 'document' && evidence.description
    ? [unreadLabel, evidence.description].filter(Boolean).join(' ')
    : unreadLabel;
  const inspect = () => {
    if (!isDragging) onInspect(evidence);
  };

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      aria-label={evidence.title || t('pages.gameRoom.evidence.modal.title')}
      aria-description={description}
      data-unread={isNew || undefined}
      data-dragging={isDragging || undefined}
      className={styles.evidenceCardWrapper}
      onClick={inspect}
      onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== ' ') {
          listeners?.onKeyDown?.(event);
          return;
        }
        event.preventDefault();
        if (!event.repeat) inspect();
      }}
    >
      <EvidenceCardContent evidence={evidence} active={active} holdSnapshot={isDragging} />
    </div>
  );
}

export function EvidenceCardOverlay({ evidence }: { evidence: Evidence }) {
  return (
    <div className={styles.overlayClone} aria-hidden="true" inert>
      <EvidenceCardContent evidence={evidence} overlay />
    </div>
  );
}
