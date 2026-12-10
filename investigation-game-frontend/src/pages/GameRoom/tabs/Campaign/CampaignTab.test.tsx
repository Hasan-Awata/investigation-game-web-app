/// <reference types="node" />
import { createHash, webcrypto } from 'node:crypto';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, GameRoom, Level } from '@/types';
import CampaignTab from './CampaignTab';
import { RoomContentContext } from '@/context/RoomContentContext';
import { RoomContentCache } from '@/services/roomContentCache';
import deferredFixture from '@/services/fixtures/player-contract.json';
import { roomSnapshot } from '@/services/roomContract';
import { RoomDataProvider } from '@/context/RoomContext';
import { PersonalBoardContext } from '@/context/PersonalBoardContext';

const mocks = vi.hoisted(() => ({ room: {} as GameRoom }));
vi.mock('@/context/RoomContext.shared', async importOriginal => {
  const original = await importOriginal<typeof import('@/context/RoomContext.shared')>();
  const { useContext } = await import('react');
  function useRoomSelection<T>(select: (room: GameRoom) => T) {
    return select((useContext(original.RoomDataContext)?.room ?? mocks.room));
  }
  return { ...original, useRoomSelection, useRoomData: () => useContext(original.RoomDataContext) ?? { room: mocks.room } };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, fallback?: string) => fallback ?? key }) }));
vi.mock('./CampaignMap', () => ({
  default: ({ onEnterZone, isZoneVisited }: {
    onEnterZone: (id: number) => void;
    isZoneVisited: (id: number) => boolean;
  }) => <button data-unvisited={!isZoneVisited(1) || undefined} onClick={() => onEnterZone(1)}>Enter zone</button>,
}));
vi.mock('./Levels/Location/LocationPhase', () => ({ default: () => <div>Location content</div> }));

const level = (): Level => ({ id: 1, zone_id: 1, title: 'The lead', details: 'Lead details', img_url: '/scene.jpg', order_index: 1, is_initial: true, presentation_type: 'location' });
const background = (container: HTMLElement) => container.querySelector('[style*="background-image"]');
const openZone = () => fireEvent.click(screen.getByRole('button', { name: 'Enter zone' }));

describe('shared level preview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.room = { id: 1, case_id: 1, host_user_id: 1, invite_code: 'TEST', status: 'active', management_trust: 100,
      game_case: { id: 1, title: 'Case', story: '', XP_on_solve: 10,
        zones: [{ id: 1, case_id: 1, title: 'District', order_index: 1, levels: [level()] }] } };
  });

  it('updates memoized zones when the room context receives a new snapshot', () => {
    const refresh = vi.fn();
    const content = (room: GameRoom) => <RoomDataProvider room={room} accumulatedEvidences={[]} accumulatedCharacters={[]} refreshRoomData={refresh}><CampaignTab /></RoomDataProvider>;
    const view = render(content(mocks.room));
    openZone();
    expect(screen.getByRole('heading', { name: 'District' })).toBeInTheDocument();
    const updatedRoom: GameRoom = { ...mocks.room, game_case: { ...mocks.room.game_case!, zones: [
      { ...mocks.room.game_case!.zones![0], title: 'Updated district', levels: [{ ...level(), details: 'Updated lead details' }] },
    ] } };
    view.rerender(content(updatedRoom));
    expect(screen.getByRole('heading', { name: 'Updated district' })).toBeInTheDocument();
    expect(screen.getByText('Updated lead details')).toBeInTheDocument();
    expect(screen.queryByText('Lead details')).not.toBeInTheDocument();
  });

  it('orders released dossiers, preserves the reader on refresh, and resets it on selection changes', () => {
    const character: Character = {
      id: 1, case_id: 1, zone_id: 1, name: 'Deceased witness', current_status: 'deceased',
      default_status: 'available', is_unlocked: true, statement: 'I heard the bell.\n\nThe label read <sealed>.',
      background: 'Worked at the vault.', img_url: '/witness.webp',
    };
    const second = { ...character, id: 2, name: 'Other witness', current_status: 'available' as const, img_url: null };
    const outsideZone = { ...second, id: 3, zone_id: 2, name: 'Different district' };
    const board = { hasAdded: () => false, addSuspect: vi.fn(), removeSuspect: vi.fn() };
    const refresh = vi.fn();
    const content = (characters: Character[]) => (
      <RoomDataProvider room={mocks.room} accumulatedEvidences={[]} accumulatedCharacters={characters} refreshRoomData={refresh}>
        <PersonalBoardContext.Provider value={board}><CampaignTab /></PersonalBoardContext.Provider>
      </RoomDataProvider>
    );
    const view = render(content([second, outsideZone, character]));
    openZone();
    const levelRow = screen.getByRole('button', { name: /The lead/ });
    const witnessRows = screen.getAllByRole('button', { name: /witness/ });
    expect(witnessRows[0]).toHaveTextContent(character.name);
    expect(witnessRows[1]).toHaveTextContent(second.name);
    expect(screen.queryByText(outsideZone.name)).not.toBeInTheDocument();
    expect(levelRow).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(witnessRows[0]);
    expect(witnessRows[0]).toHaveAttribute('aria-pressed', 'true');
    expect(levelRow).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('button', { name: 'Show workspace' })).not.toBeInTheDocument();
    expect(screen.getByText('pages.gameRoom.characters.deceased')).toBeVisible();
    const portrait = view.container.querySelector('img[src="/witness.webp"]')!;

    const switchDossier = screen.getByRole('button', { name: 'pages.gameRoom.suspects.card.backgroundIntel' });
    const reader = screen.getByRole('region', { name: 'pages.gameRoom.campaign.dossier.statement' });
    expect(switchDossier.textContent).toBe('');
    expect(switchDossier).not.toHaveAttribute('aria-pressed');
    expect(portrait).toBeVisible();
    fireEvent.error(portrait);
    expect(portrait).not.toBeInTheDocument();
    expect(view.container.querySelector('[aria-hidden="true"] > svg circle')).toBeInTheDocument();
    expect(within(reader).getByText('The label read <sealed>.')).toBeVisible();
    expect(reader.querySelector('sealed')).toBeNull();
    reader.focus();
    reader.scrollTop = 42;
    view.rerender(content([{ ...character }, second, outsideZone]));
    expect(reader).toHaveFocus();
    expect(reader.scrollTop).toBe(42);

    fireEvent.click(switchDossier);
    expect(screen.getByRole('region', { name: 'pages.gameRoom.suspects.card.backgroundIntel' })).toHaveTextContent('Worked at the vault.');
    expect(switchDossier).toHaveAccessibleName('pages.gameRoom.campaign.dossier.statement');
    expect(switchDossier).not.toHaveAttribute('aria-pressed');
    fireEvent.click(switchDossier);
    expect(screen.getByRole('region', { name: 'pages.gameRoom.campaign.dossier.statement' })).toHaveTextContent('I heard the bell.');
    expect(switchDossier).toHaveAccessibleName('pages.gameRoom.suspects.card.backgroundIntel');
    fireEvent.click(switchDossier);
    fireEvent.click(witnessRows[1]);
    expect(screen.getByRole('region', { name: 'pages.gameRoom.campaign.dossier.statement' })).toBeVisible();
    view.rerender(content([character]));
    expect(levelRow).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    view.rerender(content([character, second]));
    expect(levelRow).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Show workspace' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: /Deceased witness/ }));
    fireEvent.click(screen.getByRole('button', { name: 'pages.gameRoom.campaign.map.backToMap' }));
    openZone();
    expect(screen.getByRole('button', { name: /The lead/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens locations on sharp details and blurs only after swapping to content', () => {
    const { container } = render(<CampaignTab />);
    openZone();
    expect(screen.getByText('Lead details')).toBeInTheDocument();
    expect(screen.queryByText('Location content')).not.toBeInTheDocument();
    expect(background(container)?.className).not.toContain('blurred');
    const switchView = screen.getByRole('button', { name: 'Show workspace' });
    const workspaceIcon = switchView.querySelector('svg');
    expect(workspaceIcon).toBeInTheDocument();
    expect(switchView).not.toHaveAttribute('aria-pressed');
    fireEvent.click(switchView);
    expect(screen.getByText('Location content')).toBeInTheDocument();
    expect(background(container)?.className).toContain('blurred');
    expect(switchView).toHaveAccessibleName('Show details');
    expect(switchView).not.toHaveAttribute('aria-pressed');
    expect(switchView.querySelector('svg')).toBe(workspaceIcon);
    fireEvent.click(switchView);
    expect(screen.getByText('Lead details')).toBeInTheDocument();
    expect(background(container)?.className).not.toContain('blurred');
    expect(switchView).toHaveAccessibleName('Show workspace');
  });

  it('keeps the normal location card after inspecting every open scene', () => {
    const location: Level = { ...level(), questions: [
      { id: 10, level_id: 1, text: 'First scene', choices: [{ id: 101, question_id: 10, text: '10,20 | Point' }] },
      { id: 20, level_id: 1, text: 'Second scene', choices: [{ id: 201, question_id: 20, text: '10,20 | Point' }] },
    ] };
    mocks.room.game_case!.zones![0].levels = [location];
    mocks.room.inspections = [{ room_id: 1, choice_id: 101, is_dead_end: false }];
    const content = (room: GameRoom) => <RoomDataProvider room={room} accumulatedEvidences={[]} accumulatedCharacters={[]} refreshRoomData={vi.fn()}><CampaignTab /></RoomDataProvider>;
    const view = render(content(mocks.room));
    openZone();
    const accessibleName = /^The lead\s*pages\.gameRoom\.campaign\.types\.location$/;
    const card = screen.getByRole('button', { name: accessibleName, pressed: true });
    const initialClassName = card.className;
    view.rerender(content({ ...mocks.room, inspections: [...mocks.room.inspections, { room_id: 1, choice_id: 201, is_dead_end: true }] }));
    expect(card).toBeEnabled();
    expect(card).toHaveAccessibleName(accessibleName);
    expect(card).toHaveAttribute('aria-pressed', 'true');
    expect(card.className).toBe(initialClassName);
    fireEvent.click(screen.getByRole('button', { name: 'Show workspace' }));
    expect(screen.getByText('Location content')).toBeInTheDocument();
  });

});

describe('lead navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.room = { id: 1, case_id: 1, host_user_id: 1, invite_code: 'TEST', status: 'active', management_trust: 100,
      game_case: { id: 1, title: 'Case', story: '', XP_on_solve: 10,
        zones: [{ id: 1, case_id: 1, title: 'District', order_index: 1, levels: [level(), { ...level(), id: 2, title: 'Second lead', details: 'Second details', order_index: 2 }] }] } };
  });
  it('switches leads, resets workspace, and returns to the map', () => {
    render(<CampaignTab />);
    openZone();
    fireEvent.click(screen.getByRole('button', { name: 'Show workspace' }));
    fireEvent.click(screen.getByRole('button', { name: /Second lead/ }));
    expect(screen.getByText('Second details')).toBeInTheDocument();
    expect(screen.queryByText('Location content')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Second lead/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /backToMap/ }));
    expect(screen.getByRole('button', { name: 'Enter zone' })).toBeInTheDocument();
  });
  it('shows an empty zone with a working return action', () => {
    mocks.room.game_case!.zones![0].levels = [];
    render(<CampaignTab />);
    openZone();
    expect(screen.getByText('No leads are currently available in this zone.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /backToMap/ }));
    expect(screen.getByRole('button', { name: 'Enter zone' })).toBeInTheDocument();
  });

  it('remembers travel across remounts for the same player and room', () => {
    const visitKey = 'inv_zone_visited_v1:10:1:1';
    const pin = () => screen.getByRole('button', { name: 'Enter zone' });
    const returnToMap = () => fireEvent.click(screen.getByRole('button', { name: /backToMap/ }));
    localStorage.removeItem(visitKey);

    const firstView = render(<CampaignTab accountId={10} />);
    expect(pin()).toHaveAttribute('data-unvisited');
    expect(localStorage.getItem(visitKey)).toBeNull();
    openZone();
    expect(screen.getByRole('heading', { name: 'District' })).toBeInTheDocument();
    returnToMap();
    expect(pin()).not.toHaveAttribute('data-unvisited');
    expect(localStorage.getItem(visitKey)).toBe('1');
    firstView.unmount();

    const secondView = render(<CampaignTab accountId={10} />);
    expect(pin()).not.toHaveAttribute('data-unvisited');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    openZone();
    returnToMap();
    expect(write.mock.calls.some(([key]) => key === visitKey)).toBe(false);
    write.mockRestore();
    secondView.unmount();

    const otherPlayer = render(<CampaignTab accountId={11} />);
    expect(pin()).toHaveAttribute('data-unvisited');
    otherPlayer.unmount();

    mocks.room = { ...mocks.room, id: 2 };
    render(<CampaignTab accountId={10} />);
    expect(pin()).toHaveAttribute('data-unvisited');
    localStorage.removeItem(visitKey);
  });
});

it('loads campaign summaries, the selected lead, workspace records, and dossier text at their first use', async () => {
  localStorage.setItem('auth_token', 'campaign-test');
  const requested: string[][] = [];
  vi.stubGlobal('crypto', webcrypto);
  const records = {
    'campaign:1': { id: 1, map_url: null },
    'zone:1': { id: 1, case_id: 1, title: 'Pinned district', order_index: 1, lead_slots: [1] },
    'lead:1': { id: 1, zone_id: 1, title: 'Warehouse', is_initial: true, order_index: 1, slot: 0 },
    'character:1': { id: 1, case_id: 1, zone_id: 1, name: 'Witness', default_status: 'available' },
    'level:1': { id: 1, zone_id: 1, title: 'Warehouse', details: 'Look for the ledger.', is_initial: true, order_index: 1 },
    'question:1': { id: 1, level_id: 1, text: 'Desk' },
    'point:1': { id: 1, question_id: 1, text: '40,50 | Open the ledger' },
    'dossier:1': { id: 1, statement: 'The ledger was missing.' },
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const refs = new URL(url).searchParams.getAll('refs[]');
    requested.push(refs);
    return Response.json({ records: refs.map(ref => {
      const payload = records[ref as keyof typeof records];
      return { kind: ref.split(':')[0], id: payload.id, payload };
    }) });
  }));
  const room: GameRoom = {
    ...roomSnapshot(deferredFixture.active).room,
    content_stamps: Object.fromEntries(Object.entries(records).map(([key, payload]) => [key, createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16)])), released_characters: [{ id: 1, zone_id: 1, current_status: 'available' }],
  };
  const board = { hasAdded: () => false, addSuspect: vi.fn(), removeSuspect: vi.fn() };
  const cache = new RoomContentCache(1, "campaign-test", room.content_stamps ?? {});
  const content = (snapshot: GameRoom) => <RoomDataProvider room={snapshot} accumulatedEvidences={[]} accumulatedCharacters={[]} refreshRoomData={vi.fn()}>
    <RoomContentContext value={cache}>
      <PersonalBoardContext.Provider value={board}><CampaignTab /></PersonalBoardContext.Provider>
    </RoomContentContext>
  </RoomDataProvider>;
  const view = render(content(room));
  await waitFor(() => expect(requested.flat()).toEqual(['campaign:1', 'zone:1', 'lead:1', 'character:1']));
  await waitFor(() => expect(screen.queryByText('pages.gameRoom.content.loading')).not.toBeInTheDocument());
  openZone();
  expect(await screen.findByText('Look for the ledger.')).toBeVisible();
  expect(requested.at(-1)).toEqual(['level:1']);
  const accessibleName = /^Warehouse\s*pages\.gameRoom\.campaign\.types\.location$/;
  const card = screen.getByRole('button', { name: accessibleName, pressed: true });
  const initialClassName = card.className;
  view.rerender(content({ ...room, inspections: [{ room_id: room.id, choice_id: 1, is_dead_end: false }] }));
  expect(card).toBeEnabled();
  expect(card).toHaveAccessibleName(accessibleName);
  expect(card).toHaveAttribute('aria-pressed', 'true');
  expect(card.className).toBe(initialClassName);
  fireEvent.click(screen.getByRole('button', { name: 'Show workspace' }));
  await waitFor(() => expect(requested.at(-1)).toEqual(['question:1', 'point:1']));
  fireEvent.click(screen.getByRole('button', { name: /Witness/ }));
  const reader = screen.getByRole('button', { name: 'pages.gameRoom.suspects.card.backgroundIntel' });
  expect(await screen.findByText('The ledger was missing.')).toBeVisible();
  fireEvent.click(reader);
  expect(screen.getByText('pages.gameRoom.suspects.card.noBackground')).toBeVisible();
  fireEvent.click(reader);
  expect(await screen.findByText('The ledger was missing.')).toBeVisible();
  expect(requested.flat().filter(ref => ref === 'dossier:1')).toHaveLength(1);
  view.unmount();
  vi.unstubAllGlobals();
  localStorage.clear();
});
