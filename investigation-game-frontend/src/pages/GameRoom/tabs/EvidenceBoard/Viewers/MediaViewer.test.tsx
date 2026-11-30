import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    const template = { id: 'evidence_log', version: 1, values: { exhibit_1_photo: source } };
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
