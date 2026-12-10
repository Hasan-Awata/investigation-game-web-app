import type { ComponentProps } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Zone } from '@/types';
import { useRoomImageState } from '@/hooks/useCaseMedia';
import { assetUrl } from '@/utils/assetUrl';
import CampaignMap from './CampaignMap';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, fallback?: string) => fallback ?? key }),
}));

vi.mock('@/hooks/useCaseMedia', () => ({ useRoomImageState: vi.fn() }));

const district: Zone = {
  id: 1, case_id: 1, title: 'Warehouse district', order_index: 1, coord_x: 30, coord_y: 35,
  levels: [{ id: 1, zone_id: 1, title: 'Warehouse', details: '', is_initial: true, order_index: 1 }],
};
const secondDistrict: Zone = {
  id: 2, case_id: 1, title: 'Market district', order_index: 2, coord_x: 75, coord_y: 60,
  levels: [{ id: 2, zone_id: 2, title: 'Market', details: '', is_initial: false, order_index: 1 }],
};
const mapUrl = 'https://test.example/map.png';
const fallbackUrl = assetUrl('/Maps/tactical-damascus-blueprint.png');
const mapLoading = 'pages.gameRoom.campaign.map.loading';
const mapUnavailable = 'pages.gameRoom.campaign.map.unavailable';

function renderMap({ artworkLoaded = false, ...props }: Partial<ComponentProps<typeof CampaignMap>> & {
  artworkLoaded?: boolean;
} = {}) {
  const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(artworkLoaded);
  const naturalWidth = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(artworkLoaded ? 1600 : 0);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1600);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(900);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(360);
  vi.mocked(useRoomImageState).mockImplementation(source => ({ url: source ?? '', pending: false }));

  const onEnterZone = vi.fn();
  const retrySummaries = vi.fn();
  const baseProps = {
    zones: [district, secondDistrict], unlockedLevelIds: new Set<number>(), charactersByZone: new Map(),
    isZoneVisited: () => false,
    onEnterZone, returnPinId: null, mapImageUrl: mapUrl, mapRecordPending: false,
    pinRecordsPending: false, summariesPending: false, summariesFailed: false, retrySummaries,
    ...props,
  };
  const view = render(<CampaignMap {...baseProps} />);
  const artwork = () => view.container.querySelector('img')!;
  const canvas = () => view.container.querySelector('[data-map-ready]')!;
  const transform = () => canvas().parentElement?.style.transform;
  const loadArtwork = () => {
    complete.mockReturnValue(true);
    naturalWidth.mockReturnValue(1600);
    fireEvent.load(artwork());
  };

  return {
    artwork, canvas, transform, loadArtwork, onEnterZone, retrySummaries, view,
    update: (next: Partial<ComponentProps<typeof CampaignMap>>) => view.rerender(<CampaignMap {...baseProps} {...next} />),
  };
}

it.each(['artwork', 'pin records'])('reveals fitted artwork and pins together when %s arrive first', first => {
  const map = renderMap({ pinRecordsPending: true, returnPinId: district.id, mapRecordPending: true });
  expect(map.view.container.querySelector('img')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent(mapLoading);

  map.update({ mapRecordPending: false });
  expect(map.artwork()).toHaveAttribute('src', mapUrl);
  if (first === 'artwork') map.loadArtwork();
  else map.update({ mapRecordPending: false, pinRecordsPending: false });

  expect(map.canvas()).toHaveAttribute('inert');
  expect(screen.queryByRole('button', { name: district.title })).not.toBeInTheDocument();

  if (first === 'artwork') map.update({ mapRecordPending: false, pinRecordsPending: false });
  else map.loadArtwork();

  expect(map.transform()).toContain('scale(0.515)');
  expect(map.canvas()).toHaveAttribute('data-map-ready', 'true');
  expect(map.canvas()).not.toHaveAttribute('inert');
  const pin = screen.getByRole('button', { name: district.title });
  expect(pin).not.toHaveAttribute('data-entering');
  expect(pin).toHaveFocus();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it('waits for the custom download, then fits the sized fallback canvas if both images fail', () => {
  const map = renderMap();
  vi.mocked(useRoomImageState).mockReturnValue({ url: '', pending: true });
  map.update({});
  expect(map.view.container.querySelector('img')).toBeNull();

  vi.mocked(useRoomImageState).mockReturnValue({ url: mapUrl, pending: false });
  map.update({});
  fireEvent.error(map.artwork());
  expect(map.artwork()).toHaveAttribute('src', fallbackUrl);
  expect(map.canvas()).toHaveAttribute('inert');
  fireEvent.error(map.artwork());

  expect(map.artwork()).toHaveAttribute('data-fallback-unavailable');
  expect(map.transform()).toContain('scale(0.515)');
  expect(screen.getByRole('button', { name: district.title })).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent(mapUnavailable);
});

it('offers a summary retry over a usable map and only animates pins added after reveal', () => {
  const map = renderMap({ artworkLoaded: true, summariesFailed: true });
  const originalTransform = map.transform();
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  expect(map.retrySummaries).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: secondDistrict.title })).not.toBeInTheDocument();

  map.update({ summariesFailed: false, pinRecordsPending: true, summariesPending: true });
  expect(screen.getByRole('button', { name: district.title })).toBeVisible();
  map.update({ summariesFailed: false, unlockedLevelIds: new Set([2]) });
  expect(map.transform()).toBe(originalTransform);
  const newPin = screen.getByRole('button', { name: secondDistrict.title });
  expect(newPin).toHaveAttribute('data-entering');
  expect(newPin).toHaveAttribute('data-unvisited');
  expect(screen.getByRole('button', { name: district.title })).not.toHaveAttribute('data-entering');

  map.update({ summariesFailed: false, unlockedLevelIds: new Set([2]), isVisible: false });
  map.update({ summariesFailed: false, unlockedLevelIds: new Set([2]), isVisible: true });
  expect(map.transform()).toBe(originalTransform);
  expect(newPin).not.toHaveAttribute('data-entering');
});

it('opens a discovered zone and fits already-loaded artwork when returning with pin focus', () => {
  const map = renderMap({ artworkLoaded: true });
  const pin = screen.getByRole('button', { name: district.title });
  expect(pin).toHaveAttribute('data-unvisited');
  expect(pin).toHaveAccessibleDescription('pages.gameRoom.campaign.map.unvisitedZone');
  fireEvent.click(pin);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close (Esc)' }));
  expect(map.onEnterZone).not.toHaveBeenCalled();
  expect(pin).toHaveAttribute('data-unvisited');

  fireEvent.click(pin);
  const dialog = screen.getByRole('dialog', { name: district.title });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Travel to Zone' }));
  expect(map.onEnterZone).toHaveBeenCalledExactlyOnceWith(district.id);

  map.view.rerender(null);
  map.update({ returnPinId: district.id, summariesPending: true, isZoneVisited: id => id === district.id });
  expect(map.transform()).toContain('scale(0.515)');
  const visitedPin = screen.getByRole('button', { name: district.title });
  expect(visitedPin).toHaveFocus();
  expect(visitedPin).not.toHaveAttribute('data-unvisited');
  expect(visitedPin).not.toHaveAccessibleDescription();
});
