import { memo, useState, useCallback, useContext, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useRoomData, useRoomUI } from '@/context/RoomContext.shared';
import type { Evidence } from '@/types';
import RoomContentStatus from '../../components/RoomStatus/RoomContentStatus';
import EvidenceCard from './EvidenceCard';
import EvidenceModal from './EvidenceModal';
import { createDocumentPeekController, DocumentPeekContext } from './documentPeek';
import { documentSnapshotKey, DocumentSnapshotsContext } from './documentSnapshots';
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

export default function EvidenceBoardTab({ isVisible = true, isDragging = false, evidences, content }: {
  isVisible?: boolean;
  isDragging?: boolean;
  evidences?: Evidence[];
  content?: React.ComponentProps<typeof RoomContentStatus>;
}) {
  const { t } = useTranslation();
  const roomData = useRoomData();
  const accumulatedEvidences = evidences ?? roomData.accumulatedEvidences;
  const { viewedEvidences, markEvidenceAsViewed } = useRoomUI();
  const [inspectedId, setInspectedId] = useState<number | null>(null);
  const inspectedEvidence = accumulatedEvidences.find(evidence => evidence.id === inspectedId) ?? null;
  if (inspectedId !== null && !inspectedEvidence) setInspectedId(null);
  const [peek] = useState(createDocumentPeekController);
  const boardRef = useRef<HTMLDivElement>(null);
  const peekEnabled = isVisible && inspectedEvidence === null && !isDragging;
  const snapshots = useContext(DocumentSnapshotsContext);

  useLayoutEffect(() => {
    if (!snapshots) return;
    const keys = new Set<string>();
    for (const evidence of accumulatedEvidences) {
      if (evidence.evidence_type !== 'document' && evidence.evidence_type !== 'forensic') continue;
      keys.add(documentSnapshotKey(evidence, 'ar'));
      keys.add(documentSnapshotKey(evidence, 'en'));
    }
    snapshots.retain(keys);
  }, [snapshots, accumulatedEvidences]);

  useLayoutEffect(() => {
    if (!snapshots || !peekEnabled) return;
    const sync = () => {
      if (!document.hidden) snapshots.deferCapture();
      snapshots.setPaused(document.hidden);
    };
    const deferCapture = (event: Event) => {
      const root = boardRef.current;
      if (root && (event.target === document ||
        (event.target instanceof Element && (event.target.contains(root) || root.contains(event.target))))) {
        snapshots.deferCapture();
      }
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    document.addEventListener('scroll', deferCapture, { capture: true, passive: true });
    document.addEventListener('wheel', deferCapture, { capture: true, passive: true });
    return () => {
      document.removeEventListener('visibilitychange', sync);
      document.removeEventListener('scroll', deferCapture, true);
      document.removeEventListener('wheel', deferCapture, true);
      snapshots.setPaused(true);
    };
  }, [snapshots, peekEnabled]);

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
        {content && <RoomContentStatus {...content} />}
        {accumulatedEvidences.length === 0 ? (!content?.pending && !content?.error && (
          <div className={"terminal-text " + styles.emptyState}>
            {t('pages.gameRoom.evidence.board.noEvidence')}
          </div>
        )) : (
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
