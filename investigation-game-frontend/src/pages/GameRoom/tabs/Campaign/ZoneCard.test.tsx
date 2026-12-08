import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Zone } from '@/types';
import CampaignMap from './CampaignMap';
import ZoneCard from './ZoneCard';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback: string) => fallback,
  }),
}));

const zone: Zone = {
  id: 42,
  case_id: 1,
  order_index: 1,
  title: 'Warehouse district',
  levels: [
    { id: 3, zone_id: 42, title: 'Hidden office', order_index: 3, presentation_type: 'location', is_initial: false, details: '' },
    { id: 2, zone_id: 42, title: 'Sealed records', order_index: 2, presentation_type: 'location', is_initial: false, details: '' },
    { id: 1, zone_id: 42, title: 'Guard station', order_index: 1, presentation_type: 'location', is_initial: true, details: '' },
  ],
};

function openZone(currentZone = zone) {
  const onClose = vi.fn();
  const onEnter = vi.fn();
  render(<ZoneCard zone={currentZone} unlockedLevelIds={new Set([2])} onClose={onClose} onEnter={onEnter} />);
  const dialog = screen.getByRole('dialog', { name: currentZone.title });
  return { dialog, onClose, onEnter };
}

it('fits already-loaded artwork when the map remounts on return from a zone', () => {
  const measurements = [
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true),
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1600),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1600),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(900),
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800),
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(360),
  ];

  try {
    const map = <CampaignMap zones={[zone]} unlockedLevelIds={new Set()} charactersByZone={new Map()}
      onEnterZone={vi.fn()} returnPinId={zone.id} mapImageUrl="/map.png" />;
    const { container, rerender } = render(map);
    rerender(null);
    rerender(map);

    const artwork = container.querySelector('img');
    expect(artwork?.parentElement?.parentElement?.style.transform).toContain('scale(0.515)');
    expect(screen.getByRole('button', { name: zone.title })).toHaveFocus();
  } finally {
    measurements.forEach(measurement => measurement.mockRestore());
  }
});

it('sorts lead previews and hides undiscovered titles', () => {
  const { dialog } = openZone();
  const rows = within(dialog).getAllByRole('listitem');

  expect(rows[0]).toHaveTextContent(/^Guard station$/);
  expect(within(rows[1]).getByText('Sealed records')).toBeInTheDocument();
  expect(rows[1]).toHaveAttribute('data-state', 'available');
  expect(within(rows[1]).queryByRole('img', { name: 'Warrant required' })).not.toBeInTheDocument();
  expect(within(rows[2]).getByRole('img', { name: 'Restricted access' })).toBeInTheDocument();
  expect(within(dialog).queryByText('Hidden office')).not.toBeInTheDocument();
});

it('shows readable fallbacks for a zone with no description or leads', () => {
  openZone({ ...zone, levels: undefined });
  expect(screen.getByText('No leads are currently available in this zone.')).toBeInTheDocument();
  expect(screen.getByText('No description is available for this zone.')).toBeInTheDocument();
});

it('dismisses through the close button and ignores clicks originating inside', () => {
  const { dialog, onClose } = openZone();
  const title = within(dialog).getByRole('heading', { name: zone.title });

  fireEvent.pointerDown(title);
  fireEvent.click(dialog);
  fireEvent.click(title);
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.click(within(dialog).getByRole('button', { name: 'Close (Esc)' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('dismisses through Escape', () => {
  const { dialog, onClose } = openZone();
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('dismisses after a click on the backdrop', () => {
  const { dialog, onClose } = openZone();
  fireEvent.pointerDown(dialog);
  fireEvent.click(dialog);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('passes the selected zone ID to Travel', () => {
  const { onEnter, onClose } = openZone();
  fireEvent.click(screen.getByRole('button', { name: 'Travel to Zone' }));
  expect(onEnter).toHaveBeenCalledExactlyOnceWith(42);
  expect(onClose).not.toHaveBeenCalled();
});

it('waits for the exit animation and accepts only the first exit action', async () => {
  const { dialog, onClose, onEnter } = openZone();
  let finishExit!: () => void;
  const finished = new Promise<void>(resolve => { finishExit = resolve; });
  Object.defineProperty(dialog, 'getAnimations', { value: () => [{ finished }] });

  fireEvent.click(within(dialog).getByRole('button', { name: 'Close (Esc)' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Travel to Zone' }));
  expect(dialog).toHaveAttribute('open');
  expect(onClose).not.toHaveBeenCalled();
  expect(onEnter).not.toHaveBeenCalled();

  finishExit();
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});

it('opens a discovered zone from the map and omits zones with no discovered leads', () => {
  const onEnterZone = vi.fn();
  const hiddenZone: Zone = { ...zone, id: 43, title: 'Undiscovered district', levels: [] };
  render(<CampaignMap zones={[hiddenZone, zone]} unlockedLevelIds={new Set([2])} charactersByZone={new Map()} returnPinId={null} onEnterZone={onEnterZone} />);

  expect(screen.queryByText(hiddenZone.title)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: zone.title }));

  const dialog = screen.getByRole('dialog', { name: zone.title });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Travel to Zone' }));
  expect(onEnterZone).toHaveBeenCalledExactlyOnceWith(zone.id);
});
