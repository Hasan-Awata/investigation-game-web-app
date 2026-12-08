import { useCallback, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import Folder from '@/components/react-bits/Folder';
import type { DocEvidence } from '@/types/evidence';
import TemplateRenderer, { PAPER_HEIGHT, PAPER_WIDTH } from '@/features/evidence/presentation/TemplateRenderer';
import { readTemplate } from '@/features/evidence/presentation/catalog';
import { DocumentPeekContext } from '../documentPeek';
import { documentSnapshotKey, DocumentSnapshotsContext } from '../documentSnapshots';
import styles from './DocumentEvidence.module.css';

const MAX_PREVIEW_PAGES = 3;

export default function DocumentEvidence({ evidence, overlay }: { evidence: DocEvidence; overlay?: boolean }) {
  const { i18n } = useTranslation();
  const cache = useContext(DocumentSnapshotsContext);
  const registerPeek = useContext(DocumentPeekContext);
  const key = documentSnapshotKey(evidence, i18n.language?.startsWith('ar') ? 'ar' : 'en');
  const subscribe = useCallback((listener: () => void) => cache?.subscribe(key, listener) ?? (() => {}), [cache, key]);
  const getSnapshot = useCallback(() => cache?.get(key), [cache, key]);
  const images = useSyncExternalStore(subscribe, getSnapshot);
  const sourceRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const source = sourceRef.current;
    const folder = source?.previousElementSibling;
    if (!cache || !source || !(folder instanceof HTMLElement)) return;
    return cache.enqueue(key, folder, async signal => {
      const { captureDocumentPreview } = await import('../captureDocumentPreview');
      signal.throwIfAborted();
      return captureDocumentPreview(source, signal, () => cache.isIdle());
    });
  }, [cache, images, key, overlay]);

  return <>
    <Folder
      color={evidence.evidence_type === 'forensic' ? '#ffffff' : '#e8d5b7'}
      variant="matte"
      paperAspectRatio={PAPER_WIDTH / PAPER_HEIGHT}
      peekLift={14}
      registerPeek={registerPeek}
      followPointer={false}
      decorative
      open={false}
      draggable={false}
      intro={false}
      items={[]}
      cover={
        <div className={styles.cover}>
          <h4 dir="auto" className={styles.title}>{evidence.title}</h4>
          {evidence.description && <p dir="auto" className={styles.description}>{evidence.description}</p>}
        </div>
      }
    >
      {images?.map(url => <div key={url} className={styles.preview} inert>
        <img className={styles.snapshot} src={url} alt="" draggable={false} />
      </div>)}
    </Folder>
    {cache && !images && !overlay && (
      <div ref={sourceRef} className={styles.captureSource} inert>
        <TemplateRenderer key={key} template={readTemplate(evidence.metadata)} preview
          pageLimit={MAX_PREVIEW_PAGES} renderPages={renderCapturePages} />
      </div>
    )}
  </>;
}

function renderCapturePages(pages: ReactNode[]) {
  return pages.map((page, index) => (
    <div key={index} data-document-preview-source="" style={{ width: PAPER_WIDTH, height: PAPER_HEIGHT }}>
      {page}
    </div>
  ));
}
