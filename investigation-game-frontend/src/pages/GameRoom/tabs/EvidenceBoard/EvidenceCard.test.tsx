import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DndContext } from '@dnd-kit/core';
import i18n from '@/i18n';
import type { DocEvidence, Evidence } from '@/types/evidence';
import type { Template } from '@/features/evidence/model';
import TemplateRenderer from '@/features/evidence/presentation/TemplateRenderer';
import EvidenceCard, { EvidenceCardOverlay } from './EvidenceCard';

const evidence = {
  id: 7,
  case_id: 1,
  title: 'Witness statement',
  evidence_type: 'testimony',
  is_initial: false,
  metadata: {},
} as Evidence;

describe('Evidence cards', () => {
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

  it('drags a document folder and opens the viewer with one activation', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const documentEvidence: Evidence = {
      ...evidence,
      evidence_type: 'document',
      title: 'Chain of custody',
      description: 'Collected at the scene',
      metadata: {
        template: { id: 'background_check', version: 3, values: { subject: 'Evidence inventory' } },
      },
    };
    const onInspect = vi.fn();
    const onDragStart = vi.fn();
    render(
      <DndContext onDragStart={onDragStart}>
        <EvidenceCard evidence={documentEvidence} isNew onInspect={onInspect} />
      </DndContext>,
    );

    const folder = screen.getByRole('button', { name: documentEvidence.title });
    const [preview] = await within(folder).findAllByText('Evidence inventory');
    const cover = within(folder).getByText('Collected at the scene');
    expect(folder.querySelector('.folder-root')).not.toHaveAttribute('data-draggable');
    expect(screen.getAllByRole('button')).toHaveLength(1);

    fireEvent.click(cover);
    expect(onInspect).toHaveBeenCalledExactlyOnceWith(documentEvidence);
    onInspect.mockClear();
    fireEvent.click(preview);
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
      version: 1,
      values: Object.fromEntries(Array.from({ length: total }, (_, index) =>
        [`exhibit_${index + 1}_description`, `Exhibit ${index + 1}`])),
    };
    const documentEvidence: DocEvidence = {
      ...evidence, title: 'Evidence folder', evidence_type: 'document', metadata: { template },
    };
    const onPageCountChange = vi.fn();
    const surfaces = (showCard: boolean) => <>
      {showCard && <DndContext><EvidenceCard evidence={documentEvidence} isNew={false} onInspect={vi.fn()} /></DndContext>}
      <div data-testid="viewer"><TemplateRenderer template={template} pageSelection={{ onPageCountChange }} /></div>
    </>;
    const { rerender } = render(surfaces(true));
    const folder = screen.getByRole('button', { name: 'Evidence folder' });
    const viewer = screen.getByTestId('viewer');
    const previewCount = Math.min(3, total);
    const probes = () => document.body.querySelectorAll('[aria-hidden="true"][inert] > div[lang] article');
    await waitFor(() => expect(viewer.querySelectorAll('article')).toHaveLength(total));
    const sheets = folder.querySelectorAll('[data-folder-item]');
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
    expect(screen.getByText(/This document could not be opened|تعذّر فتح هذا المستند/)).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('button', { name: documentEvidence.title }), { key: 'Enter' });
    expect(onInspect).toHaveBeenCalledExactlyOnceWith(documentEvidence);
  });

  it('reveals document papers on hover without tracking later pointer movement', () => {
    const documentEvidence: Evidence = {
      ...evidence,
      evidence_type: 'document',
      metadata: { template: { id: 'background_check', version: 3, values: { subject: 'Evidence inventory' } } },
    };
    vi.useFakeTimers();
    const requestFrame = vi.spyOn(window, 'requestAnimationFrame');
    const { container, unmount } = render(
      <DndContext><EvidenceCard evidence={documentEvidence} isNew onInspect={vi.fn()} /></DndContext>,
    );
    const folder = container.querySelector<HTMLElement>('.folder-root')!;
    const paper = folder.querySelector<HTMLElement>('.folder-item')!;
    const settle = () => act(() => { vi.advanceTimersByTime(2000); });
    try {
      settle();
      const rest = paper.style.transform;
      fireEvent.pointerMove(folder, { pointerType: 'mouse', clientX: 20, clientY: 20 });
      settle();
      const revealed = paper.style.transform;
      expect(revealed).not.toBe(rest);

      requestFrame.mockClear();
      fireEvent.pointerMove(paper, { pointerType: 'mouse', clientX: 100, clientY: 40 });
      expect(requestFrame).not.toHaveBeenCalled();
      expect(paper.style.transform).toBe(revealed);

      fireEvent.pointerLeave(folder, { pointerType: 'mouse' });
      settle();
      expect(paper.style.transform).not.toBe(revealed);
    } finally {
      unmount();
      requestFrame.mockRestore();
      vi.useRealTimers();
    }
  });

  it('renders the title of a testimony in the card and drag preview', () => {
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
