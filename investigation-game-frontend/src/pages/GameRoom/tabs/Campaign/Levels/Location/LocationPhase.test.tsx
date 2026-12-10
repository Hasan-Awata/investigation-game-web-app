import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { RoomDataProvider, RoomUIProvider } from '@/context/RoomContext';
import type { Evidence, GameRoom, Level } from '@/types';
import LocationPhase from './LocationPhase';
import { useState } from 'react';
import type { GlobalFeedback } from '@/context/RoomContext';
import type { RoomStateUpdater } from '@/services/roomState';
import { failure, success } from '@/utils/Result';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(complete => { resolve = complete; });
  return { promise, resolve };
}

function FeedbackHarness({ sceneLevel = level }: { sceneLevel?: Level }) {
  const [feedback, setFeedback] = useState<GlobalFeedback | null>(null);
  return <RoomUIProvider viewedEvidences={new Set<number>()} markEvidenceAsViewed={vi.fn()} setGameOverData={vi.fn()} addGlobalToast={vi.fn()} globalFeedback={feedback} setGlobalFeedback={setFeedback}>
    {feedback && <div role="alert">{feedback.message}</div>}
    <LocationPhase level={sceneLevel} />
  </RoomUIProvider>;
}

const { inspectLocationMock } = vi.hoisted(() => ({ inspectLocationMock: vi.fn() }));
vi.mock('@/services/api', () => ({ inspectLocation: inspectLocationMock }));

const room: GameRoom = {
  id: 4,
  invite_code: 'ROOM4',
  case_id: 2,
  host_user_id: 11,
  status: 'active',
  management_trust: 100,
  available_location_point_ids: [501],
  inspections: [],
};

const level: Level = {
  id: 8,
  title: 'Evidence Room',
  presentation_type: 'location',
  questions: [{
    id: 41,
    level_id: 8,
    text: 'A quiet evidence room.',
    choices: [{ id: 501, question_id: 41, text: '10,20 | Evidence cache' }],
  }],
} as Level;

describe('LocationPhase', () => {
  it.each(['This coordinate is still hidden.', 'This investigation has already concluded.'])('shows rejection feedback (%s) and permits a subsequent inspection without a false discovery', async (message) => {
    localStorage.setItem('auth_token', 'valid');
    inspectLocationMock.mockResolvedValueOnce({ isSuccess: false, status: 403, errorMessage: message });
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><RoomDataProvider room={room} accumulatedEvidences={[]} accumulatedCharacters={[]} refreshRoomData={vi.fn()}><FeedbackHarness /></RoomDataProvider></QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: /inspect location/i }));
    fireEvent.click(screen.getByText('Evidence cache'));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(inspectLocationMock).toHaveBeenCalledOnce();
    expect(screen.queryByText(i18n.t('pages.gameRoom.campaign.levels.location.foundUseful'))).not.toBeInTheDocument();
    expect(localStorage.getItem('auth_token')).toBe('valid');
    expect(client.getQueryData(['gameRoom', room.invite_code])).toBeUndefined();
    fireEvent.click(screen.getByText('Evidence cache'));
    await waitFor(() => expect(inspectLocationMock).toHaveBeenCalledTimes(2));
  });
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    localStorage.clear();
    inspectLocationMock.mockReset();
    inspectLocationMock.mockResolvedValue({
      isSuccess: true,
      value: { inspection: { id: 1, room_id: room.id, choice_id: 501, is_dead_end: false } },
    });
  });

  it('inspects a location point and refreshes the room for newly released content', async () => {
    const refreshRoomData = vi.fn().mockResolvedValue(undefined);
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <RoomDataProvider
          room={room}
          accumulatedEvidences={[]}
          accumulatedCharacters={[]}
          refreshRoomData={refreshRoomData}
        >
          <RoomUIProvider viewedEvidences={new Set<number>()} markEvidenceAsViewed={vi.fn()} setGameOverData={vi.fn()} addGlobalToast={vi.fn()} globalFeedback={null} setGlobalFeedback={vi.fn()}><LocationPhase level={level} /></RoomUIProvider>
        </RoomDataProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /inspect location/i }));
    fireEvent.click(screen.getByText('Evidence cache'));

    await waitFor(() => expect(inspectLocationMock).toHaveBeenCalledWith(room.id, 501, expect.any(AbortSignal)));
    expect(inspectLocationMock).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(refreshRoomData).toHaveBeenCalledOnce());
  });
});

function renderLocation(sceneRoom = room, sceneLevel = level, evidence: Evidence[] = [], signal?: AbortSignal, refreshRoomData = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><RoomDataProvider room={sceneRoom} accumulatedEvidences={evidence} accumulatedCharacters={[]} refreshRoomData={refreshRoomData} signal={signal}><FeedbackHarness sceneLevel={sceneLevel} /></RoomDataProvider></QueryClientProvider>);
}

describe('location workspace controls', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    localStorage.clear();
    inspectLocationMock.mockReset();
  });

  it('focuses Close, contains tab navigation, and restores focus after Escape', () => {
    renderLocation();
    const opener = screen.getByRole('button', { name: 'Inspect location' });
    opener.focus();
    fireEvent.click(opener);
    const close = screen.getByRole('button', { name: 'Close viewer' });
    expect(close).toHaveFocus();
    const point = screen.getByRole('button', { name: 'Evidence cache' });
    point.focus();
    fireEvent.keyDown(point, { key: 'Tab' });
    expect(screen.getByRole('button', { name: 'Zoom in' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('bounds zoom and resets to the initial view', () => {
    renderLocation();
    fireEvent.click(screen.getByRole('button', { name: 'Inspect location' }));
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
    const zoom = screen.getByRole('button', { name: 'Zoom in' });
    for (let i = 0; i < 8; i++) fireEvent.click(zoom);
    expect(zoom).toBeDisabled();
    expect(screen.getByText('500%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }));
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toBeDisabled();
  });

  it('opens a pending bubble immediately and allows another point to be inspected', async () => {
    inspectLocationMock.mockReturnValue(new Promise(() => {}));
    const scene = level.questions![0];
    renderLocation({ ...room, available_location_point_ids: [501, 502] }, { ...level, questions: [{
      ...scene, choices: [...scene.choices!, { id: 502, question_id: scene.id, text: '30,40 | Desk' }],
    }] });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect location' }));
    const point = screen.getByRole('button', { name: 'Evidence cache' });
    point.focus();
    fireEvent.click(point);
    expect(within(point).getByRole('status')).toHaveTextContent('Inspecting…');
    expect(point).toHaveFocus();
    expect(point).toHaveAttribute('aria-disabled', 'true');
    expect(point).toHaveAttribute('aria-expanded', 'true');
    expect(point).toHaveAttribute('data-discovered', 'false');
    fireEvent.click(point);
    const second = screen.getByRole('button', { name: 'Desk' });
    fireEvent.click(second);
    expect(within(second).getByRole('status')).toHaveTextContent('Inspecting…');
    await waitFor(() => expect(inspectLocationMock.mock.calls.map(([, id]) => id)).toEqual([501, 502]));
  });

  it.each(['duplicate', 'exhausted', 'cancelled'] as const)('handles a transient failure followed by %s', async outcome => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const refreshRoomData = vi.fn().mockResolvedValue(undefined);
      inspectLocationMock.mockResolvedValue({ isSuccess: false, errorMessage: 'Network error' });
      if (outcome === 'duplicate') {
        inspectLocationMock.mockResolvedValueOnce({ isSuccess: false, status: 503, errorMessage: 'Unavailable' });
        inspectLocationMock.mockResolvedValueOnce({ isSuccess: true, value: {
          duplicate: true, inspection: { room_id: room.id, choice_id: 501, is_dead_end: false },
        } });
      }
      renderLocation(room, level, [], controller.signal, refreshRoomData);
      fireEvent.click(screen.getByRole('button', { name: 'Inspect location' }));
      const point = screen.getByRole('button', { name: 'Evidence cache' });
      fireEvent.click(point);
      await act(() => vi.advanceTimersByTimeAsync(299));
      expect(inspectLocationMock).toHaveBeenCalledOnce();
      if (outcome === 'cancelled') controller.abort();
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(inspectLocationMock).toHaveBeenCalledTimes(outcome === 'duplicate' ? 2 : outcome === 'exhausted' ? 3 : 1);
      expect(refreshRoomData).toHaveBeenCalledTimes(outcome === 'cancelled' ? 0 : 1);
      expect(point).not.toHaveAttribute('aria-disabled');
      if (outcome === 'exhausted') expect(screen.getByRole('alert')).toHaveTextContent('Network error');
      else expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])('replaces pending feedback with the confirmed outcome (dead end: %s)', async isDeadEnd => {
    const inspection = { room_id: room.id, choice_id: 501, is_dead_end: isDeadEnd };
    const result = success({ inspection });
    const response = deferred<typeof result>();
    inspectLocationMock.mockReturnValueOnce(response.promise);
    const client = new QueryClient();
    const key = ['location-test'];
    client.setQueryData(key, room);
    const patchRoomData = (update: RoomStateUpdater) => client.setQueryData(key, update);
    render(<QueryClientProvider client={client}><RoomDataProvider room={room} queryClient={client} queryKey={key}
      accumulatedEvidences={[]} accumulatedCharacters={[]} refreshRoomData={vi.fn()} patchRoomData={patchRoomData}>
      <FeedbackHarness />
    </RoomDataProvider></QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Inspect location' }));
    const point = screen.getByRole('button', { name: 'Evidence cache' });
    fireEvent.click(point);
    expect(point).toHaveAttribute('data-discovered', 'false');
    expect(within(point).getByRole('status')).toHaveTextContent('Inspecting…');

    await act(async () => response.resolve(result));

    const message = i18n.t('pages.gameRoom.campaign.levels.location.' + (isDeadEnd ? 'nothingFound' : 'foundUseful'));
    await waitFor(() => expect(within(point).getByRole('status')).toHaveTextContent(message));
    expect(point).toHaveAttribute('data-discovered', 'true');
  });

  it('keeps a teammate’s confirmed discovery when the local request fails', async () => {
    const rejection = failure('Point is unavailable', undefined, { status: 422 });
    const response = deferred<typeof rejection>();
    inspectLocationMock.mockReturnValueOnce(response.promise);
    const client = new QueryClient();
    const key = ['location-test'];
    client.setQueryData(key, room);
    render(<QueryClientProvider client={client}><RoomDataProvider room={room} queryClient={client} queryKey={key}
      accumulatedEvidences={[]} accumulatedCharacters={[]} refreshRoomData={vi.fn()}>
      <FeedbackHarness />
    </RoomDataProvider></QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Inspect location' }));
    const point = screen.getByRole('button', { name: 'Evidence cache' });
    fireEvent.click(point);

    await act(async () => {
      client.setQueryData(key, { ...room, inspections: [{ room_id: room.id, choice_id: 501, is_dead_end: false }] });
      response.resolve(rejection);
    });

    const message = i18n.t('pages.gameRoom.campaign.levels.location.foundUseful');
    await waitFor(() => expect(within(point).getByRole('status')).toHaveTextContent(message));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([true, false])('toggles saved inspection results without a request (dead end: %s)', deadEnd => {
    renderLocation({ ...room, inspections: [{ room_id: room.id, choice_id: 501, is_dead_end: deadEnd }] });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect location' }));
    const point = screen.getByRole('button', { name: 'Evidence cache' });
    fireEvent.click(point);
    expect(within(point).getByRole('status')).toHaveTextContent(i18n.t('pages.gameRoom.campaign.levels.location.' + (deadEnd ? 'nothingFound' : 'foundUseful')));
    fireEvent.click(point);
    expect(point).toHaveAttribute('aria-expanded', 'false');
    expect(point).toHaveAttribute('data-discovered', 'true');
    expect(inspectLocationMock).not.toHaveBeenCalled();
  });

  it('omits unavailable points and handles missing scene data', () => {
    const view = renderLocation({ ...room, available_location_point_ids: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect location' }));
    expect(screen.queryByRole('button', { name: 'Evidence cache' })).not.toBeInTheDocument();
    view.unmount();
    renderLocation(room, { ...level, questions: undefined });
    expect(screen.getByText('No scenes are open for inspection yet.')).toBeInTheDocument();
  });

  it.each(['en', 'ar'])('shows an evidence-gated point only after its evidence is available (%s)', async language => {
    await i18n.changeLanguage(language);
    const scene = level.questions![0];
    const gated = { ...level, questions: [{ ...scene, choices: [
      { ...scene.choices![0], requirements: { required_evidence: [7] } },
    ] }] };
    const inspect = i18n.t('pages.gameRoom.campaign.levels.location.inspectLocation');

    const view = renderLocation(room, gated);
    fireEvent.click(screen.getByRole('button', { name: inspect }));
    expect(screen.queryByRole('button', { name: 'Evidence cache' })).not.toBeInTheDocument();
    view.unmount();

    renderLocation(room, gated, [{ id: 7, case_id: room.case_id, title: 'Key', is_initial: false, evidence_type: 'image' }]);
    fireEvent.click(screen.getByRole('button', { name: inspect }));
    expect(screen.getByRole('button', { name: 'Evidence cache' })).toBeEnabled();
  });
});
