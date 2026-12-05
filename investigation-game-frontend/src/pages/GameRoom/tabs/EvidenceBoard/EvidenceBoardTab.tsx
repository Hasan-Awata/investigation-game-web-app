import { memo, useState, useCallback, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useRoomData, useRoomUI } from '@/context/RoomContext.shared';
import type { Evidence } from '@/types';
import EvidenceCard from './EvidenceCard';
import EvidenceModal from './EvidenceModal';
import { createDocumentPeekController, DocumentPeekContext } from './documentPeek';
import styles from './EvidenceBoardTab.module.css';

const EvidenceGrid = memo(function EvidenceGrid({
  evidences,
  viewedEvidences,
  active,
  onInspect
}: {
  evidences: Evidence[];
  viewedEvidences: Set<number>;
  active: boolean;
  onInspect: (evidence: Evidence) => void;
}) {
  return (
    <div className={styles.evidenceGrid}>
      {evidences.map(evidence => (
        <EvidenceCard
          key={evidence.id}
          evidence={evidence}
          isNew={!viewedEvidences.has(evidence.id)}
          active={active}
          onInspect={onInspect}
        />
      ))}
    </div>
  );
});

export default function EvidenceBoardTab({ isVisible = true, isDragging = false }: {
  isVisible?: boolean;
  isDragging?: boolean;
}) {
  const { t } = useTranslation();
  const { accumulatedEvidences } = useRoomData();
  const { viewedEvidences, markEvidenceAsViewed } = useRoomUI();
  const [inspectedId, setInspectedId] = useState<number | null>(null);
  const inspectedEvidence = accumulatedEvidences.find(evidence => evidence.id === inspectedId) ?? null;
  if (inspectedId !== null && !inspectedEvidence) setInspectedId(null);
  const [peek] = useState(createDocumentPeekController);
  const boardRef = useRef<HTMLDivElement>(null);
  const peekEnabled = isVisible && inspectedEvidence === null && !isDragging;

  useLayoutEffect(() => {
    if (peekEnabled && boardRef.current) return peek.connect(boardRef.current);
  }, [peek, peekEnabled]);

  const handleInspect = useCallback((evidence: Evidence) => {
    peek.reset();
    setInspectedId(evidence.id);
    markEvidenceAsViewed(evidence.id);
  }, [markEvidenceAsViewed, peek]);

  return (
    <div ref={boardRef} className={styles.evidenceBoardContainer}>
      <div className={styles.evidenceWorkspace}>
        {accumulatedEvidences.length === 0 ? (
          <div className={"terminal-text " + styles.emptyState}>
            {t('pages.gameRoom.evidence.board.noEvidence')}
          </div>
        ) : (
          <DocumentPeekContext.Provider value={peek.register}>
            <EvidenceGrid
              evidences={accumulatedEvidences}
              viewedEvidences={viewedEvidences}
              active={isVisible}
              onInspect={handleInspect}
            />
          </DocumentPeekContext.Provider>
        )}
      </div>

      <EvidenceModal evidence={inspectedEvidence} isVisible={isVisible} onClose={() => setInspectedId(null)} />
    </div>
  );
}
