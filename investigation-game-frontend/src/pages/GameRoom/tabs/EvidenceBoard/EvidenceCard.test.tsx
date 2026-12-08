import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DndContext } from '@dnd-kit/core';
import { RoomDataProvider, RoomUIProvider } from '@/context/RoomContext';
import i18n from '@/i18n';
import type { DocEvidence, Evidence } from '@/types/evidence';
import type { Template } from '@/features/evidence/model';
import TemplateRenderer from '@/features/evidence/presentation/TemplateRenderer';
import { useRoomDragAndDrop } from '../../hooks/useRoomDragAndDrop';
import EvidenceCard, { EvidenceCardOverlay } from './EvidenceCard';
import EvidenceBoardTab from './EvidenceBoardTab';
import { documentSnapshotKey, DocumentSnapshots, DocumentSnapshotsContext } from './documentSnapshots';

const evidence = {
  id: 7,
  case_id: 1,
  title: 'Witness statement',
  evidence_type: 'document',
  is_initial: false,
  metadata: {},
} as Evidence;

const documentEvidence: DocEvidence = {
  ...evidence,
  evidence_type: 'document',
  title: 'Chain of custody',
  description: 'Collected at the scene',
  metadata: { template: { id: 'background_check', version: 4, values: { subject: 'Evidence inventory' } } },
};

const forensicEvidence: DocEvidence = {
  ...documentEvidence,
  id: 8,
  evidence_type: 'forensic',
  title: 'Medical examination',
  metadata: { template: { id: 'medical_report', version: 1, values: { patient: 'Case witness' } } },
};

const folderEvidence = [documentEvidence, forensicEvidence];

const noop = () => undefined;
const mouse = { pointerType: 'mouse', isPrimary: true, clientX: 20, clientY: 20 };

function PlayableBoardDragContext({ evidence, children }: {
  evidence: DocEvidence;
  children: (isDragging: boolean) => ReactNode;
}) {
  const drag = useRoomDragAndDrop({
    accumulatedEvidences: [evidence], boardCharacters: [],
    areCharacterPoolsVisible: false, handleCharacterDrop: noop,
  });
  return (
    <DndContext {...drag.contextProps}>
      {children(drag.isDragging)}
      {drag.activeEvidence && (
        <div data-testid="evidence-drag-preview" data-evidence-id={drag.activeEvidence.id}>
          <EvidenceCardOverlay evidence={drag.activeEvidence} />
        </div>
      )}
    </DndContext>
  );
}

function playableBoard(markEvidenceAsViewed = vi.fn(), {
  isVisible = true, isDragging = false, evidence = documentEvidence,
} = {}) {
  return (
    <PlayableBoardDragContext evidence={evidence}>
      {roomDragActive => (
        <RoomDataProvider
          room={{ id: 1, invite_code: 'ABC123', case_id: 1, host_user_id: 1, status: 'active', management_trust: 100 }}
          accumulatedEvidences={[evidence]} accumulatedCharacters={[]} refreshRoomData={async () => {}}
        >
          <RoomUIProvider
            viewedEvidences={new Set()} viewedCharacters={new Set()} globalFeedback={null}
            markEvidenceAsViewed={markEvidenceAsViewed} markCharacterAsViewed={noop}
            setGameOverData={noop} addGlobalToast={noop} setGlobalFeedback={noop}
          >
            <EvidenceBoardTab isVisible={isVisible} isDragging={isDragging || roomDragActive} />
          </RoomUIProvider>
        </RoomDataProvider>
      )}
    </PlayableBoardDragContext>
  );
}

function mockHitTest(target: HTMLElement) {
  const original = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, writable: true, value: () => target });
  return () => {
    if (original) Object.defineProperty(document, 'elementFromPoint', original);
    else Reflect.deleteProperty(document, 'elementFromPoint');
  };
}

function advance(ms: number) {
  act(() => { vi.advanceTimersByTime(ms); });
}

describe('Evidence cards', () => {
  it.each(folderEvidence)('shares $evidence_type snapshots with the drag overlay and opens by keyboard', async evidence => {
    const cache = new DocumentSnapshots();
    const key = documentSnapshotKey(evidence, i18n.language.startsWith('ar') ? 'ar' : 'en');
    const source = document.createElement('div');
    document.body.append(source);
    const onInspect = vi.fn();
    try {
      cache.enqueue(key, source, async () => [new Blob(['page'], { type: 'image/png' })]);
      const { container, unmount } = render(<DocumentSnapshotsContext value={cache}>
        <DndContext>
          <EvidenceCard evidence={evidence} isNew onInspect={onInspect} />
          <EvidenceCardOverlay evidence={evidence} />
        </DndContext>
      </DocumentSnapshotsContext>);
      const folders = Array.from(container.querySelectorAll('.folder-root'));
      expect(folders).toHaveLength(2);
      for (const folder of folders) {
        expect(folder.querySelector('[data-folder-item]')).toBeNull();
      }
      expect(container.querySelectorAll('[data-document-preview-source]')).toHaveLength(1);
      const hover = vi.spyOn(folders[0], 'matches').mockImplementation(selector => selector === ':hover');
      fireEvent.pointerOver(folders[0], mouse);
      const slide = () => container.querySelectorAll('.folder-root img[src^="blob:"]');
      cache.setPaused(false);
      await waitFor(() => expect(slide()).toHaveLength(2));
      hover.mockRestore();
      expect(Array.from(slide(), image => image.getAttribute('src'))).toEqual([
        cache.get(key)?.[0], cache.get(key)?.[0],
      ]);
      expect(container.querySelector('[data-document-preview-source]')).toBeNull();
      const card = screen.getByRole('button', { name: evidence.title });
      expect(card).toHaveAttribute('aria-description', expect.stringContaining('Collected at the scene'));
      fireEvent.keyDown(card, { key: 'Enter' });
      expect(onInspect).toHaveBeenCalledWith(evidence);
      unmount();
    } finally {
      cache.clear();
      source.remove();
    }
  });

  it('clears the unread marker and description when evidence is read', () => {
    const onInspect = vi.fn();
    const { rerender } = render(
      <DndContext><EvidenceCard evidence={evidence} isNew onInspect={onInspect} /></DndContext>,
    );
    const card = screen.getByRole('button', { name: evidence.title });
    expect(card).toHaveAttribute('data-unread');
    expect(card).toHaveAttribute('aria-description', i18n.t('pages.gameRoom.layout.tabs.unreadIntel'));

    rerender(
      <DndContext><EvidenceCard evidence={evidence} isNew={false} onInspect={onInspect} /></DndContext>,
    );
    expect(card).not.toHaveAttribute('data-unread');
    expect(card).not.toHaveAttribute('aria-description');
  });

  it.each(['Enter', ' '])('opens non-audio evidence with %j', key => {
    const onInspect = vi.fn();
    render(<DndContext><EvidenceCard evidence={evidence} isNew onInspect={onInspect} /></DndContext>);
    const card = screen.getByRole('button', { name: evidence.title });
    expect(card).toHaveAttribute('data-unread');
    fireEvent.keyDown(card, { key });
    fireEvent.keyDown(card, { key, repeat: true });
    expect(onInspect).toHaveBeenCalledExactlyOnceWith(evidence);
  });

  it('drags a document folder and opens the viewer with one activation', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const onInspect = vi.fn();
    const onDragStart = vi.fn();
    render(
      <DndContext onDragStart={onDragStart}>
        <EvidenceCard evidence={documentEvidence} isNew onInspect={onInspect} />
      </DndContext>,
    );

    const folder = screen.getByRole('button', { name: documentEvidence.title });
    const cover = within(folder).getByText('Collected at the scene');
    expect(folder.querySelector('.folder-root')).not.toHaveAttribute('data-draggable');
    expect(screen.getAllByRole('button')).toHaveLength(1);

    fireEvent.click(cover);
    expect(onInspect).toHaveBeenCalledExactlyOnceWith(documentEvidence);
    onInspect.mockClear();
    fireEvent.keyDown(folder, { key: 'Enter' });
    expect(onInspect).toHaveBeenCalledExactlyOnceWith(documentEvidence);

    fireEvent.pointerDown(cover, { isPrimary: true, button: 0 });
    expect(onDragStart).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      active: expect.objectContaining({ id: documentEvidence.id }),
    }));
    fireEvent.pointerUp(cover);
  });

  it.each([1, 2, 3, 5])('mirrors the first three viewer pages of a %i-page document', async total => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const matches = (selector: string): boolean => this.matches(selector);
      if (matches('article > div')) return new DOMRect(0, 0, 800, 225);
      if (matches('header')) return new DOMRect(0, 16, 800, 70);
      if (matches('tbody tr')) return new DOMRect(0, 90, 800, 80);
      if (matches('table')) return new DOMRect(0, 80, 800, total * 80 + 10);
      if (matches('footer')) return new DOMRect(0, 90 + total * 80, 800, 20);
      return new DOMRect();
    });
    const template: Template = {
      id: 'evidence_log',
      version: 2,
      values: { exhibits: Array.from({ length: total }, (_, index) => ({ description: `Exhibit ${index + 1}` })) },
    };
    const documentEvidence: DocEvidence = {
      ...evidence, title: 'Evidence folder', evidence_type: 'document', metadata: { template },
    };
    const onPageCountChange = vi.fn();
    const cache = new DocumentSnapshots();
    const surfaces = (showCard: boolean) => <DocumentSnapshotsContext value={cache}>
      {showCard && <DndContext><EvidenceCard evidence={documentEvidence} isNew={false} onInspect={vi.fn()} /></DndContext>}
      <div data-testid="viewer"><TemplateRenderer template={template} pageSelection={{ onPageCountChange }} /></div>
    </DocumentSnapshotsContext>;
    const { container, rerender } = render(surfaces(true));
    const folder = screen.getByRole('button', { name: 'Evidence folder' });
    const viewer = screen.getByTestId('viewer');
    const previewCount = Math.min(3, total);
    const probes = () => document.body.querySelectorAll('[aria-hidden="true"][inert] > div[lang] article');
    await waitFor(() => expect(viewer.querySelectorAll('article')).toHaveLength(total));
    expect(folder.querySelector('[data-folder-item]')).toBeNull();
    const sheets = container.querySelectorAll('[data-document-preview-source]');
    expect(sheets).toHaveLength(previewCount);
    expect(onPageCountChange).toHaveBeenLastCalledWith(total);
    expect(probes()).toHaveLength(total > 1 ? 1 : 0);
    const fullPages = viewer.querySelectorAll('article');
    Array.from(sheets).forEach((sheet, index) => {
      expect(sheet.querySelector('tbody')?.textContent).toBe(fullPages[index].querySelector('tbody')?.textContent);
      expect(sheet.querySelector('tbody')?.textContent).toContain(`Exhibit ${index + 1}`);
    });

    rerender(surfaces(false));
    expect(viewer.querySelectorAll('article')).toHaveLength(total);
    expect(probes()).toHaveLength(total > 1 ? 1 : 0);
  });

  it('keeps the folder usable when a saved template version is unavailable', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const documentEvidence: Evidence = {
      ...evidence,
      evidence_type: 'document',
      title: 'Archived document',
      metadata: {
        template: { id: 'background_check', version: 999, values: { subject: 'Unavailable template' } },
      },
    };
    const onInspect = vi.fn();
    render(<DndContext><EvidenceCard evidence={documentEvidence} isNew={false} onInspect={onInspect} /></DndContext>);
    expect(screen.getByRole('button', { name: documentEvidence.title }).querySelector('[data-folder-item]')).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: documentEvidence.title }), { key: 'Enter' });
    expect(onInspect).toHaveBeenCalledExactlyOnceWith(documentEvidence);
  });

  it.each(folderEvidence)('reveals playable $evidence_type papers and rechecks hover after scrolling', async evidence => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    const requestFrame = vi.spyOn(window, 'requestAnimationFrame');
    const cache = new DocumentSnapshots();
    const source = document.createElement('div');
    document.body.append(source);
    const key = documentSnapshotKey(evidence, i18n.language.startsWith('ar') ? 'ar' : 'en');
    cache.enqueue(key, source, async () => [new Blob(['page'], { type: 'image/png' })]);
    cache.setPaused(false);
    await vi.advanceTimersByTimeAsync(100);
    const { container, unmount } = render(
      <DocumentSnapshotsContext value={cache}>{playableBoard(vi.fn(), { evidence })}</DocumentSnapshotsContext>,
    );
    const folder = container.querySelector<HTMLElement>('.folder-root')!;
    const paper = folder.querySelector<HTMLElement>('.folder-item')!;
    const restoreHitTest = mockHitTest(folder);
    try {
      advance(2000);
      const rest = paper.style.transform;
      requestFrame.mockClear();
      fireEvent.pointerOver(folder, mouse);
      expect(requestFrame).toHaveBeenCalledOnce();
      advance(2000);
      const revealed = paper.style.transform;
      expect(revealed).not.toBe(rest);

      requestFrame.mockClear();
      fireEvent.pointerMove(paper, { ...mouse, clientX: 100, clientY: 40 });
      expect(requestFrame).not.toHaveBeenCalled();
      expect(paper.style.transform).toBe(revealed);

      const recheck = vi.spyOn(document, 'elementFromPoint');
      recheck.mockClear();
      fireEvent.scroll(document);
      advance(119);
      expect(recheck).not.toHaveBeenCalled();
      advance(1);
      expect(recheck).toHaveBeenCalledOnce();
      recheck.mockRestore();

      fireEvent.pointerOut(folder, { ...mouse, relatedTarget: folder.parentElement });
      advance(2000);
      expect(paper.style.transform).not.toBe(revealed);
    } finally {
      unmount();
      restoreHitTest();
      requestFrame.mockRestore();
      cache.clear();
      source.remove();
      vi.useRealTimers();
    }
  });

  it('keeps immediate hover for folders rendered outside the playable board', () => {
    vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    const { container, unmount } = render(<EvidenceCard evidence={documentEvidence} isNew onInspect={noop} />);
    const folder = container.querySelector<HTMLElement>('.folder-root')!;
    advance(2000);
    const requestFrame = vi.spyOn(window, 'requestAnimationFrame');
    try {
      fireEvent.pointerMove(folder, mouse);
      expect(requestFrame).toHaveBeenCalledOnce();
    } finally {
      unmount();
      requestFrame.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each(['click', 'Enter', ' '])('opens the playable document immediately via %j while hovered', activation => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    const markViewed = vi.fn();
    const { unmount } = render(playableBoard(markViewed));
    const card = screen.getByRole('button', { name: documentEvidence.title });
    const folder = card.querySelector<HTMLElement>('.folder-root')!;
    const restoreHitTest = mockHitTest(folder);
    const hitTest = vi.spyOn(document, 'elementFromPoint');
    try {
      fireEvent.pointerOver(folder, mouse);
      advance(100);
      if (activation === 'click') {
        fireEvent.pointerDown(folder, { ...mouse, buttons: 1 });
        fireEvent.pointerUp(folder, mouse);
        fireEvent.click(folder);
      } else {
        fireEvent.keyDown(card, { key: activation });
      }
      const dialog = screen.getByRole('dialog', { name: documentEvidence.title });
      expect(markViewed).toHaveBeenCalledExactlyOnceWith(documentEvidence.id);
      expect(within(dialog).getByText('Evidence inventory')).toBeInTheDocument();
      advance(120);
      expect(hitTest).not.toHaveBeenCalled();
      fireEvent.click(dialog.querySelector('[data-evidence-close]')!);
      advance(200);
      expect(dialog).not.toBeInTheDocument();
      fireEvent.scroll(document);
      advance(120);
      expect(hitTest).not.toHaveBeenCalled();
    } finally {
      unmount();
      hitTest.mockRestore();
      restoreHitTest();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('previews evidence past the room drag threshold and clears it on a drop without a target', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('aria-roledescription') === 'draggable') return new DOMRect(0, 0, 100, 100);
      return new DOMRect();
    });
    const markViewed = vi.fn();
    const { unmount } = render(playableBoard(markViewed));
    const card = screen.getByRole('button', { name: documentEvidence.title });
    const folder = card.querySelector<HTMLElement>('.folder-root')!;
    const restoreHitTest = mockHitTest(folder);
    const hitTest = vi.spyOn(document, 'elementFromPoint');
    try {
      fireEvent.pointerOver(folder, mouse);
      advance(100);
      fireEvent.pointerDown(folder, { ...mouse, button: 0, buttons: 1 });
      fireEvent.pointerMove(document, { ...mouse, buttons: 1, clientX: 24 });
      expect(card).not.toHaveAttribute('data-dragging');
      fireEvent.pointerMove(document, { ...mouse, buttons: 1, clientX: 26 });
      expect(card).toHaveAttribute('data-dragging');
      const preview = screen.getByTestId('evidence-drag-preview');
      expect(preview).toHaveAttribute('data-evidence-id', String(documentEvidence.id));
      expect(preview).toHaveTextContent(documentEvidence.title);
      fireEvent.pointerMove(document, { ...mouse, buttons: 1, clientX: 220 });
      fireEvent.pointerUp(document, { ...mouse, clientX: 220 });
      expect(preview).not.toBeInTheDocument();
      expect(card).not.toHaveAttribute('data-dragging');
      expect(markViewed).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      advance(120);
      expect(hitTest).not.toHaveBeenCalled();
    } finally {
      unmount();
      hitTest.mockRestore();
      restoreHitTest();
      vi.useRealTimers();
    }
  });

  it.each([{ isVisible: false }, { isDragging: true }])('clears pending scroll recovery when %j', state => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const markViewed = vi.fn();
    const { container, rerender, unmount } = render(playableBoard(markViewed));
    const folder = container.querySelector<HTMLElement>('.folder-root')!;
    const restoreHitTest = mockHitTest(folder);
    const hitTest = vi.spyOn(document, 'elementFromPoint');
    try {
      fireEvent.pointerOver(folder, mouse);
      fireEvent.scroll(document);
      advance(119);
      rerender(playableBoard(markViewed, state));
      rerender(playableBoard(markViewed));
      advance(120);
      expect(hitTest).not.toHaveBeenCalled();
      fireEvent.pointerMove(folder, mouse);
      unmount();
      advance(120);
      expect(hitTest).not.toHaveBeenCalled();
    } finally {
      unmount();
      hitTest.mockRestore();
      restoreHitTest();
      vi.useRealTimers();
    }
  });

  it('renders the title of a statement in the card and drag preview', () => {
    const { container } = render(
      <DndContext>
        <EvidenceCard evidence={evidence} isNew={false} onInspect={vi.fn()} />
        <EvidenceCardOverlay evidence={evidence} />
      </DndContext>,
    );
    const card = screen.getByRole('button', { name: evidence.title });
    const overlay = container.querySelector<HTMLElement>('[inert][aria-hidden="true"]');
    expect(within(card).getByText(evidence.title)).toBeVisible();
    expect(overlay).toBeInTheDocument();
    expect(overlay).toHaveTextContent(evidence.title);
  });
});
