import { useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import Folder from '@/components/react-bits/Folder';
import type { DocEvidence } from '@/types/evidence';
import TemplateRenderer, { PAPER_HEIGHT, PAPER_WIDTH } from '@/features/evidence/presentation/TemplateRenderer';
import { readTemplate } from '@/features/evidence/presentation/catalog';
import { DocumentPeekContext } from '../documentPeek';
import styles from './DocumentEvidence.module.css';

const MAX_PREVIEW_PAGES = 3;
export default function DocumentEvidence({ evidence }: { evidence: DocEvidence }) {
  return <TemplateRenderer key={evidence.updated_at} template={readTemplate(evidence.metadata)} preview
    pageLimit={MAX_PREVIEW_PAGES} renderPages={pages => <PreviewFolder evidence={evidence} pages={pages} />} />;
}

function PreviewFolder({ evidence, pages }: { evidence: DocEvidence; pages: ReactNode[] }) {
  const registerPeek = useContext(DocumentPeekContext);
  const firstPreview = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);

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
  }, []);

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
      {pages.map((page, index) => (
        <div key={index} ref={index === 0 ? firstPreview : undefined} className={styles.preview} inert>
          <div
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
    </Folder>
  );
}
