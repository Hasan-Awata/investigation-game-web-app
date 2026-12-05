import { useCallback, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import Folder from '@/components/react-bits/Folder';
import type { DocEvidence } from '@/types/evidence';
import TemplateRenderer, { PAPER_HEIGHT, PAPER_WIDTH } from '@/features/evidence/presentation/TemplateRenderer';
import { readTemplate } from '@/features/evidence/presentation/catalog';
import { DocumentPeekContext } from '../documentPeek';
import { documentSnapshotKey, DocumentSnapshotsContext } from '../documentSnapshots';
import styles from './DocumentEvidence.module.css';

const MAX_PREVIEW_PAGES = 3;
export default function DocumentEvidence({ evidence, holdSnapshot, overlay }: {
  evidence: DocEvidence; holdSnapshot?: boolean; overlay?: boolean;
}) {
  const { i18n } = useTranslation();
  const cache = useContext(DocumentSnapshotsContext);
  const key = documentSnapshotKey(evidence, i18n.language?.startsWith('ar') ? 'ar' : 'en');
  const subscribe = useCallback((listener: () => void) => cache?.subscribe(key, listener) ?? (() => {}), [cache, key]);
  const getSnapshot = useCallback(() => cache?.get(key), [cache, key]);
  const images = useSyncExternalStore(subscribe, getSnapshot);
  const [displayed, setDisplayed] = useState(images);
  const firstPreview = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!images || images === displayed || holdSnapshot) return;
    const folder = firstPreview.current?.closest('.folder-root');
    let active = true;
    const swap = () => queueMicrotask(() => { if (active) setDisplayed(images); });
    if (folder?.matches(':hover')) folder.addEventListener('pointerleave', swap, { once: true });
    else swap();
    return () => {
      active = false;
      folder?.removeEventListener('pointerleave', swap);
    };
  }, [displayed, holdSnapshot, images]);

  if (images && displayed === images) {
    return <PreviewFolder evidence={evidence}>
      {images.map(url => <div key={url} className={styles.preview} inert>
        <img className={styles.snapshot} src={url} alt="" draggable={false} loading={overlay ? 'eager' : 'lazy'} />
      </div>)}
    </PreviewFolder>;
  }
  return <TemplateRenderer key={key} template={readTemplate(evidence.metadata)} preview
    pageLimit={MAX_PREVIEW_PAGES} renderPages={pages =>
      <LivePreviewFolder evidence={evidence} pages={pages} firstPreview={firstPreview} captureKey={overlay ? undefined : key} />} />;
}

function LivePreviewFolder({ evidence, pages, firstPreview, captureKey }: {
  evidence: DocEvidence; pages: ReactNode[]; firstPreview: RefObject<HTMLDivElement | null>; captureKey?: string;
}) {
  const cache = useContext(DocumentSnapshotsContext);
  const [scale, setScale] = useState(0);

  useLayoutEffect(() => {
    const folder = firstPreview.current?.closest<HTMLElement>('.folder-root');
    if (!cache || !captureKey || !folder) return;
    return cache.enqueue(captureKey, folder, async signal => {
      const { captureDocumentPreview } = await import('../captureDocumentPreview');
      signal.throwIfAborted();
      return captureDocumentPreview(folder, signal, () => cache.isIdle());
    });
  }, [cache, captureKey, firstPreview]);

  useLayoutEffect(() => {
    const preview = firstPreview.current;
    if (!preview) return;

    const measure = () => {
      const { width, height } = getComputedStyle(preview);
      setScale(Math.min((Number.parseFloat(width) || 0) / PAPER_WIDTH, (Number.parseFloat(height) || 0) / PAPER_HEIGHT));
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(preview);
    return () => observer.disconnect();
  }, [firstPreview]);

  return <PreviewFolder evidence={evidence}>
    {pages.map((page, index) => (
      <div key={index} ref={index === 0 ? firstPreview : undefined} className={styles.preview} inert>
        <div
          data-document-preview-source=""
          className={styles.scaledPage}
          style={{
            width: PAPER_WIDTH,
            height: PAPER_HEIGHT,
            visibility: scale > 0 ? undefined : 'hidden',
            '--preview-scale': scale,
          } as CSSProperties}
        >
          {page}
        </div>
      </div>
    ))}
  </PreviewFolder>;
}

function PreviewFolder({ evidence, children }: { evidence: DocEvidence; children: ReactNode }) {
  const registerPeek = useContext(DocumentPeekContext);
  return (
    <Folder
      color="#e8d5b7"
      variant="matte"
      paperAspectRatio={PAPER_WIDTH / PAPER_HEIGHT}
      peekLift={14}
      registerPeek={registerPeek}
      followPointer={false}
      decorative
      open={false}
      draggable={false}
      intro={false}
      cover={
        <div className={styles.cover}>
          <h4 dir="auto" className={styles.title}>{evidence.title}</h4>
          {evidence.description && <p dir="auto" className={styles.description}>{evidence.description}</p>}
        </div>
      }
    >
      {children}
    </Folder>
  );
}
