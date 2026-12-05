import { Activity } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { MediaEvidence } from '@/types';
import { RoomDataProvider } from '@/context/RoomContext';
import RoomMediaCacheProvider from '@/context/RoomMediaCacheProvider';
import ImageEvidence from './ImageEvidence';
import styles from './ImageEvidence.module.css';

const observers: { callback: IntersectionObserverCallback; disconnect: ReturnType<typeof vi.fn> }[] = [];
const evidence = (url: string): MediaEvidence => ({
  id: 1, case_id: 1, title: 'Photo', evidence_type: 'image',
  img_url: url, is_initial: true,
});
function intersect() {
  act(() => observers.at(-1)!.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
}
const skeleton = () => document.querySelector(`.${styles['image-skeleton-loader']}`);

beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal('IntersectionObserver', class {
    disconnect = vi.fn();
    observe = vi.fn();
    constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
      expect(options.rootMargin).toBe('200px');
      observers.push({ callback, disconnect: this.disconnect });
    }
  });
});
afterEach(() => { vi.unstubAllGlobals(); localStorage.removeItem('auth_token'); });

describe('ImageEvidence preview loading', () => {
  it.each(['load', 'error'] as const)('preserves the frame on %s and resets when the URL changes', event => {
    const { rerender, unmount } = render(<ImageEvidence evidence={evidence('/old.jpg')} />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    const frame = document.querySelector(`.${styles['photo-frame']}`);
    intersect();
    expect(skeleton()).toBeInTheDocument();
    fireEvent[event](screen.getByRole('img'));
    expect(skeleton()).not.toBeInTheDocument();
    expect(document.querySelector(`.${styles['photo-frame']}`)).toBe(frame);
    expect(frame).not.toHaveAttribute('style');
    if (event === 'load') expect(screen.getByRole('img')).toHaveStyle({ opacity: 1 });
    else expect(document.querySelector(`.${styles['photo-placeholder']}`)).toBeInTheDocument();
    rerender(<ImageEvidence evidence={evidence('/new.jpg')} />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    intersect();
    expect(skeleton()).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveStyle({ opacity: 0 });
    unmount();
    expect(observers.every(observer => observer.disconnect.mock.calls.length > 0)).toBe(true);
    render(<ImageEvidence evidence={evidence('/new.jpg')} />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    intersect();
    expect(skeleton()).toBeInTheDocument();
  });

  it('waits for visibility before requesting protected media and aborts on unmount', () => {
    localStorage.setItem('auth_token', 'fixture-token');
    const fetchMedia = vi.fn<typeof fetch>(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMedia);
    const { unmount } = render(<ImageEvidence evidence={evidence(`/api/case-media/1/${'a'.repeat(64)}.png`)} />);
    expect(fetchMedia).not.toHaveBeenCalled();
    intersect();
    expect(fetchMedia).toHaveBeenCalledOnce();
    const signal = fetchMedia.mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('only observes a card on its active tab and ignores callbacks from the hidden tab', () => {
    const item = evidence('/photo.jpg');
    const { rerender } = render(<ImageEvidence evidence={item} active={false} />);
    expect(observers).toHaveLength(0);
    rerender(<ImageEvidence evidence={item} />);
    expect(observers).toHaveLength(1);
    rerender(<ImageEvidence evidence={item} active={false} />);
    intersect();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    rerender(<ImageEvidence evidence={item} />);
    expect(observers).toHaveLength(2);
    intersect();
    expect(screen.getByRole('img')).toHaveAttribute('loading', 'lazy');
  });

  it('shows a missing URL placeholder without observing', () => {
    render(<ImageEvidence evidence={evidence('')} />);
    expect(observers).toHaveLength(0);
    expect(document.querySelector(`.${styles['photo-placeholder']}`)).toBeInTheDocument();
  });

  it('shows the protected loading skeleton, retries after a hidden visit, and retains the loaded image', async () => {
    localStorage.setItem('auth_token', 'fixture-token');
    let finish!: (response: Response) => void;
    const fetchMedia = vi.fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue(new Response('photo', { headers: { 'Content-Type': 'image/png' } }));
    vi.stubGlobal('fetch', fetchMedia);
    const revoke = vi.fn();
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = () => 'blob:protected-photo';
      static override revokeObjectURL = revoke;
    });
    const item = evidence(`/api/case-media/1/${'a'.repeat(64)}.png`);
    const panel = (mode: 'visible' | 'hidden') => (
      <RoomDataProvider
        room={{ id: 7, case_id: 1, invite_code: 'FIXTURE', host_user_id: 1, status: 'active', management_trust: 100 }}
        accumulatedEvidences={[item]} accumulatedCharacters={[]} refreshRoomData={async () => {}}
      >
        <RoomMediaCacheProvider roomId={7} token="fixture-token">
          <Activity mode={mode}><ImageEvidence evidence={item} active={mode === 'visible'} /></Activity>
        </RoomMediaCacheProvider>
      </RoomDataProvider>
    );
    const view = render(panel('visible'));
    intersect();
    expect(skeleton()).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
    await act(async () => finish(new Response('unavailable', { status: 503 })));
    expect(skeleton()).not.toBeInTheDocument();
    expect(document.querySelector(`.${styles['photo-placeholder']}`)).toBeVisible();

    view.rerender(panel('hidden'));
    view.rerender(panel('visible'));
    const photo = await screen.findByRole('img');
    fireEvent.load(photo);
    expect(photo).toHaveAttribute('src', 'blob:protected-photo');
    expect(fetchMedia).toHaveBeenCalledTimes(2);

    view.rerender(panel('hidden'));
    expect(photo.isConnected).toBe(true);
    view.rerender(panel('visible'));
    expect(screen.getByRole('img')).toBe(photo);
    expect(photo).toHaveStyle({ opacity: 1 });
    expect(skeleton()).not.toBeInTheDocument();
    expect(fetchMedia).toHaveBeenCalledTimes(2);
    view.unmount();
    await waitFor(() => expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:protected-photo'));
  });

  it('uses metadata as fallback and prefers img_url', () => {
    const item = { ...evidence(''), metadata: { url: '/metadata.jpg' } };
    const { rerender } = render(<ImageEvidence evidence={item} />);
    intersect();
    expect(screen.getByRole('img')).toHaveAttribute('src', 'http://localhost:8000/metadata.jpg');
    rerender(<ImageEvidence evidence={{ ...item, img_url: '/preferred.jpg' }} />);
    intersect();
    expect(screen.getByRole('img')).toHaveAttribute('src', 'http://localhost:8000/preferred.jpg');
  });
});

