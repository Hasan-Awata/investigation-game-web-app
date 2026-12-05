import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import '@/i18n';
import type { MediaEvidence } from '@/types/evidence';
import MediaViewer from './MediaViewer';
import ImageEvidence from '../EvidenceVariants/ImageEvidence';
import { EvidenceContext } from '../EvidenceContext';
import TemplateRenderer from '@/features/evidence/presentation/TemplateRenderer';
import { RoomDataProvider } from '@/context/RoomContext';
import RoomMediaCacheProvider from '@/context/RoomMediaCacheProvider';

vi.mock('./ViewersContainer', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const evidence: MediaEvidence = {
  id: 7,
  case_id: 1,
  title: 'Recovered photograph',
  evidence_type: 'image',
  img_url: '/photo.jpg',
  metadata: { url: '/fallback.jpg' },
  is_initial: false,
};

afterEach(() => {
  localStorage.removeItem('auth_token');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('waits for a document page to enter view and loads a selected fullscreen page with the same evidence scope', async () => {
  localStorage.setItem('auth_token', 'fixture-token');
  const callbacks = new Map<Element, () => void>();
  vi.stubGlobal('IntersectionObserver', class {
    private target?: Element;
    private readonly callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
      this.callback = callback;
      expect(options.rootMargin).toBe('0px');
    }
    observe(target: Element) {
      this.target = target;
      callbacks.set(target, () => this.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    }
    disconnect() { if (this.target) callbacks.delete(this.target); }
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.tagName === 'TR' ? new DOMRect(0, 200, 500, 150) : new DOMRect(0, 0, 500, 440);
  });
  const fetchMedia = vi.fn<typeof fetch>().mockImplementation(async () =>
    new Response('photo', { headers: { 'Content-Type': 'image/png' } }));
  vi.stubGlobal('fetch', fetchMedia);
  let next = 0;
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = () => `blob:exhibit-${++next}`;
    static override revokeObjectURL = vi.fn();
  });

  const first = `/api/case-media/1/${'d'.repeat(64)}.png`;
  const second = `/api/case-media/1/${'e'.repeat(64)}.png`;
  const metadata = { template: { id: 'evidence_log', version: 2, values: { exhibits: [{ photo: first }, { photo: second }] } } };
  const release = { ...evidence, evidence_type: 'document' as const, metadata };
  const room = {
    id: 7, case_id: 1, invite_code: 'FIXTURE', host_user_id: 1, status: 'active' as const,
    management_trust: 100, accumulated_evidences: [release],
  };
  const onPageCountChange = vi.fn();
  const panel = (index?: number) => (
    <RoomDataProvider room={room} accumulatedEvidences={[release]} accumulatedCharacters={[]} refreshRoomData={async () => {}}>
      <RoomMediaCacheProvider roomId={7} token="fixture-token" room={room}>
        <TemplateRenderer template={metadata.template} evidenceId={release.id} pageSelection={{ index, onPageCountChange }} />
      </RoomMediaCacheProvider>
    </RoomDataProvider>
  );
  const view = render(panel());
  await waitFor(() => expect(callbacks.size).toBe(2));
  expect(fetchMedia).not.toHaveBeenCalled();
  const [pageOne] = screen.getAllByRole('article');
  act(() => callbacks.get(pageOne)?.());
  await waitFor(() => expect(document.querySelector('[src="blob:exhibit-1"]')).toBeInTheDocument());
  expect(fetchMedia).toHaveBeenCalledOnce();

  view.rerender(panel(1));
  await waitFor(() => expect(document.querySelector('[src="blob:exhibit-2"]')).toBeInTheDocument());
  expect(screen.getAllByRole('article')).toHaveLength(1);
  view.rerender(panel(0));
  await waitFor(() => expect(document.querySelector('[src="blob:exhibit-1"]')).toBeVisible());
  expect(fetchMedia.mock.calls.map(([url]) => String(url).slice(String(url).indexOf('/api/case-media'))))
    .toEqual([`${first}?room=7&evidence=7`, `${second}?room=7&evidence=7`]);
});

describe('Evidence images', () => {
  it('uses the displayed image to measure loaded dimensions', () => {
    render(<MediaViewer evidence={evidence} />);
    const image = screen.getByAltText(evidence.title);
    expect(image).toHaveAttribute('src', 'http://localhost:8000/photo.jpg');
    expect(image.parentElement).toHaveAttribute('aria-busy', 'true');

    Object.defineProperties(image, {
      naturalWidth: { value: 720 },
      naturalHeight: { value: 960 },
    });
    fireEvent.load(image);
    expect(image.parentElement).toHaveStyle({ aspectRatio: '720 / 960' });
    expect(image.parentElement).toHaveAttribute('aria-busy', 'false');
  });

  it('ends loading on failure and starts fresh when the URL changes', () => {
    const { rerender } = render(<MediaViewer evidence={evidence} />);
    fireEvent.error(screen.getByAltText(evidence.title));
    expect(screen.getByRole('status')).toBeVisible();
    expect(screen.queryByAltText(evidence.title)).toBeNull();

    rerender(<MediaViewer evidence={{ ...evidence, img_url: undefined }} />);
    const image = screen.getByAltText(evidence.title);
    expect(image).toHaveAttribute('src', 'http://localhost:8000/fallback.jpg');
    expect(image.parentElement).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows the unavailable state when there is no source', () => {
    render(<MediaViewer evidence={{ ...evidence, img_url: undefined, metadata: null }} />);
    expect(screen.getByRole('status')).toBeVisible();
    expect(screen.queryByAltText(evidence.title)).toBeNull();
  });

  it('opens and reopens a warm photo with its dimensions and falls back after a display failure', async () => {
    localStorage.setItem('auth_token', 'fixture-token');
    vi.stubGlobal('IntersectionObserver', undefined);
    const fetchMedia = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('photo', { headers: { 'Content-Type': 'image/png' } }),
    );
    vi.stubGlobal('fetch', fetchMedia);
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = () => 'blob:warm-photo';
      static override revokeObjectURL = vi.fn();
    });
    const photo = { ...evidence, img_url: `/api/case-media/1/${'d'.repeat(64)}.png` };
    const panel = (open: boolean) => (
      <RoomDataProvider room={{ id: 7, case_id: 1, invite_code: 'FIXTURE', host_user_id: 1, status: 'active', management_trust: 100 }}
        accumulatedEvidences={[photo]} accumulatedCharacters={[]} refreshRoomData={async () => {}}>
        <RoomMediaCacheProvider roomId={7} token="fixture-token">
          <ImageEvidence evidence={photo} />
          {open && <MediaViewer evidence={photo} />}
        </RoomMediaCacheProvider>
      </RoomDataProvider>
    );
    const view = render(panel(false));
    const card = await screen.findByAltText(photo.title);
    Object.defineProperties(card, { naturalWidth: { value: 720 }, naturalHeight: { value: 960 } });
    fireEvent.load(card);

    for (let index = 0; index < 2; index++) {
      view.rerender(panel(true));
      const [, modal] = screen.getAllByAltText(photo.title);
      expect(modal).toHaveAttribute('src', 'blob:warm-photo');
      expect(modal).toHaveAttribute('data-loaded');
      expect(modal.parentElement).toHaveAttribute('aria-busy', 'false');
      expect(modal.parentElement).toHaveStyle({ aspectRatio: '720 / 960' });
      view.rerender(panel(false));
    }

    view.rerender(panel(true));
    fireEvent.error(screen.getAllByAltText(photo.title)[1]);
    expect(screen.getByRole('status')).toBeVisible();
    view.rerender(panel(false));
    view.rerender(panel(true));
    const [, modal] = screen.getAllByAltText(photo.title);
    expect(modal).not.toHaveAttribute('data-loaded');
    expect(modal.parentElement).toHaveAttribute('aria-busy', 'true');
    expect(fetchMedia).toHaveBeenCalledOnce();
  });

  it('shares a protected photo across thumbnail and fullscreen and retains separate document scopes', async () => {
    localStorage.setItem('auth_token', 'fixture-token');
    vi.stubGlobal('IntersectionObserver', undefined);
    const fetchMedia = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response('photo', { headers: { 'Content-Type': 'image/png' } }));
    vi.stubGlobal('fetch', fetchMedia);
    let next = 0;
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = () => `blob:protected-${++next}`;
      static override revokeObjectURL = vi.fn();
    });
    const source = `/api/case-media/1/${'c'.repeat(64)}.png`;
    const photo = { ...evidence, img_url: source };
    const template = { id: 'evidence_log', version: 2, values: { exhibits: [{ photo: source }] } };
    const panel = (fullscreen: boolean, documentId?: number) => (
      <RoomDataProvider room={{ id: 7, case_id: 1, invite_code: 'FIXTURE', host_user_id: 1, status: 'active', management_trust: 100 }}
        accumulatedEvidences={[photo]} accumulatedCharacters={[]} refreshRoomData={async () => {}}>
        <RoomMediaCacheProvider roomId={7} token="fixture-token">
          <ImageEvidence evidence={photo} />
          <EvidenceContext value={{ isFullscreen: fullscreen }}><MediaViewer evidence={photo} /></EvidenceContext>
          {documentId && <TemplateRenderer template={template} evidenceId={documentId} />}
        </RoomMediaCacheProvider>
      </RoomDataProvider>
    );
    const view = render(panel(false));
    const images = await screen.findAllByAltText(photo.title);
    expect(images).toHaveLength(2);
    expect(images.every(image => image.getAttribute('src') === 'blob:protected-1')).toBe(true);
    view.rerender(panel(true, 11));
    await waitFor(() => expect(document.querySelector('[src="blob:protected-2"]')).toBeInTheDocument());
    view.rerender(panel(false));
    view.rerender(panel(true, 11));
    await waitFor(() => expect(document.querySelector('[src="blob:protected-2"]')).toBeInTheDocument());
    view.rerender(panel(true, 12));
    await waitFor(() => expect(document.querySelector('[src="blob:protected-3"]')).toBeInTheDocument());
    expect(fetchMedia.mock.calls.map(([url]) => String(url).split('?')[1]))
      .toEqual(['room=7', 'room=7&evidence=11', 'room=7&evidence=12']);
    view.unmount();
  });
});
