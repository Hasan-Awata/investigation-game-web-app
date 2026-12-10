import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DndContextProps, DragEndEvent } from '@dnd-kit/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RoomDataProvider, RoomUIProvider } from '@/context/RoomContext';
import type { Character, Evidence, GameRoom } from '@/types';
import { failure, success } from '@/utils/Result';
import GameRoomLayout from './GameRoomLayout';
import './tabs/EvidenceBoard/EvidenceBoardTab';
import styles from './GameRoomLayout.module.css';

const handlers = vi.hoisted(() => ({
  changeLanguage: vi.fn(),
  getLocalUser: vi.fn(),
  removeRoomParticipant: vi.fn(),
}));
let dnd: DndContextProps;

vi.mock('@dnd-kit/core', async (importOriginal) => ({
  ...await importOriginal<typeof import('@dnd-kit/core')>(),
  DragOverlay: ({ children }: { children: ReactNode }) => <div data-testid="room-drag-overlay">{children}</div>,
  DndContext: (props: DndContextProps) => {
    dnd = props;
    return props.children;
  },
}));
vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: 'en', changeLanguage: handlers.changeLanguage } }),
}));
vi.mock('@/hooks/useRoomPageHide', () => ({ useRoomPageHide: vi.fn() }));
vi.mock('@/hooks/useLeaveRoom', () => ({ useLeaveRoom: () => ({ isPending: false }) }));
vi.mock('@/utils/userState', () => ({ getLocalUser: handlers.getLocalUser }));
vi.mock('@/services/api', async importOriginal => ({
  ...await importOriginal<typeof import('@/services/api')>(),
  removeRoomParticipant: handlers.removeRoomParticipant,
}));
vi.mock('@/hooks/useSuspectVerdict', () => ({
  useSuspectVerdict: () => ({ canFile: true }),
}));
const room: GameRoom = {
  id: 1, invite_code: 'ABC123', case_id: 1, host_user_id: 1, status: 'active', management_trust: 100,
  game_case: { id: 1, title: 'The case', story: '', XP_on_solve: 10, zones: [
    { id: 1, case_id: 1, title: 'Warehouse district', order_index: 1, levels: [
      { id: 9, zone_id: 1, title: 'Sealed records', details: '', is_initial: true, order_index: 1, presentation_type: 'location' },
    ] },
  ] },
};
const evidence: Evidence = {
  id: 7, case_id: 1, title: 'Recovered recording', evidence_type: 'audio', is_initial: true,
};
const character: Character = {
  id: 9, case_id: 1, zone_id: 1, name: 'Avery', statement: 'I heard the bell.',
  default_status: 'available', current_status: 'available', is_unlocked: true,
};
const noop = () => undefined;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

function LayoutFixture({ accountId }: { accountId: number }) {
  return <RoomUIProvider
    viewedEvidences={new Set()}
    globalFeedback={null}
    markEvidenceAsViewed={noop}
    setGameOverData={noop}
    addGlobalToast={noop}
    setGlobalFeedback={noop}
  >
    <GameRoomLayout accountId={accountId} resolutionMessage={null} finalStats={null} toasts={[]} />
  </RoomUIProvider>;
}

function roomLayout(
  currentRoom: GameRoom,
  refreshRoomData = async () => {},
  accountId = 1,
  releasedCharacters = [character],
) {
  return (
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
      <RoomDataProvider room={currentRoom} accumulatedEvidences={[evidence]} accumulatedCharacters={releasedCharacters} refreshRoomData={refreshRoomData}>
        <LayoutFixture accountId={accountId} />
      </RoomDataProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

const renderLayout = () => render(roomLayout(room));
async function travelFromCampaign() {
  // jsdom cannot load map artwork or measure the viewport for the initial fit.
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1600);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1600);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(900);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(450);
  fireEvent.click(button('pages.gameRoom.layout.tabs.campaign'));
  fireEvent.click(await screen.findByRole('button', { name: 'Warehouse district' }));
  const summary = screen.getByRole('dialog', { name: 'Warehouse district' });
  expect(within(summary).getByText(character.name)).toBeVisible();
  fireEvent.click(within(summary).getByRole('button', { name: 'pages.gameRoom.campaign.map.travelToZone' }));
}
async function selectCharacterFromCampaign() {
  await travelFromCampaign();
  fireEvent.click(button(/Avery.*campaign.types.character/));
}
async function addCharacterFromCampaign() {
  await selectCharacterFromCampaign();
  fireEvent.click(button('pages.gameRoom.campaign.dossier.add'));
}
const guiltPool = () => screen.getByRole('region', { name: 'pages.gameRoom.characterFolio.guilty' });
const suspectsPool = () => screen.getByRole('region', { name: 'pages.gameRoom.characterFolio.unassigned' });

it('fills the trust ring in proportion to the current room value', () => {
  const view = renderLayout();
  const meter = () => screen.getByRole('meter', { name: 'gameRoom.managementTrust' });
  const arc = () => meter().querySelector('circle[pathLength]');

  expect(meter()).toHaveAttribute('aria-valuetext', '100%');
  expect(meter()).toHaveAttribute('data-trust-band', 'success');
  expect(meter()).toHaveTextContent(/^100%gameRoom\.managementTrust$/);
  expect(arc()).toBeInTheDocument();
  expect(arc()).not.toHaveAttribute('stroke-dasharray');

  view.rerender(roomLayout({ ...room, management_trust: 35 }));
  expect(meter()).toHaveAttribute('aria-valuenow', '35');
  expect(meter()).toHaveAttribute('aria-valuetext', '35%');
  expect(arc()).toHaveAttribute('stroke-dasharray', '35 100');

  view.rerender(roomLayout({ ...room, management_trust: 0 }));
  expect(meter()).toHaveAttribute('aria-valuetext', '0%');
  expect(meter()).toHaveAttribute('data-trust-band', 'crimson');
  expect(arc()).not.toBeInTheDocument();
});

it.each([
  [76, 'success'],
  [75, 'olive'],
  [51, 'olive'],
  [50, 'amber'],
  [26, 'amber'],
  [25, 'crimson'],
])('uses the expected color band at %i%% trust', (trust, band) => {
  render(roomLayout({ ...room, management_trust: trust }));

  expect(screen.getByRole('meter', { name: 'gameRoom.managementTrust' }))
    .toHaveAttribute('data-trust-band', band);
});

function startDrag(source: HTMLElement, id: number | string, data: Record<string, unknown>,
  activatorEvent: Event = new PointerEvent('pointerdown', { pointerId: 1 })) {
  source.dispatchEvent(activatorEvent);
  const event: DragEndEvent = {
    active: { id, data: { current: data }, rect: { current: { initial: null, translated: null } } },
    activatorEvent,
    collisions: null,
    delta: { x: 0, y: 0 },
    over: null,
  };
  act(() => dnd.onDragStart?.(event));
  return event;
}

function dropOn(event: DragEndEvent, id: string) {
  const over = { id, rect: new DOMRect(), disabled: false, data: { current: undefined } };
  act(() => dnd.onDragEnd?.({ ...event, over }));
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
it('shows the session code and copy action above the agents list', async () => {
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Clipboard denied'));
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    renderLayout();
    const sidebar = screen.getByRole('complementary');
    const code = within(sidebar).getByText('ABC123');
    const agents = within(sidebar).getByRole('list');
    expect(code.compareDocumentPosition(agents) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const copy = button('gameRoom.copySessionCode');
    const codeHeading = within(sidebar).getByRole('heading', { name: 'gameRoom.sessionCode' });
    expect(copy.parentElement).toBe(codeHeading.parentElement);
    expect(agents).toHaveAccessibleName('gameRoom.activeAgents');
    expect(within(sidebar).queryByRole('heading', { name: 'gameRoom.activeAgents' })).not.toBeInTheDocument();
    fireEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith('ABC123');
    expect(await within(sidebar).findByText('gameRoom.sessionCodeCopied')).toBeInTheDocument();
    expect(copy).toHaveAttribute('data-copied', 'true');
    fireEvent.click(copy);
    expect(await within(sidebar).findByText('gameRoom.sessionCodeCopyFailed')).toBeVisible();
  } finally {
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('lets only the host confirm removal of a member and retry a failed removal', async () => {
  const multiplayerRoom: GameRoom = { ...room, users: [
    { id: 10, room_id: room.id, user_id: 1, role: 'host' },
    { id: 11, room_id: room.id, user_id: 2, role: 'participant' },
  ] };
  const removeButton = 'gameRoom.removePlayer.button';
  handlers.getLocalUser.mockReturnValue({ id: 2 });
  const memberView = render(roomLayout(multiplayerRoom));
  expect(screen.queryByRole('button', { name: removeButton })).not.toBeInTheDocument();
  memberView.unmount();

  handlers.getLocalUser.mockReturnValue({ id: 1 });
  handlers.removeRoomParticipant.mockResolvedValueOnce(failure('Denied')).mockResolvedValueOnce(success({ message: 'Removed' }));
  const refresh = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  try {
    render(roomLayout(multiplayerRoom, refresh));
    const remove = button(removeButton);
    fireEvent.click(remove);
    const dialog = screen.getByRole('dialog', { name: 'gameRoom.removePlayer.title' });
    expect(button('gameRoom.removePlayer.cancel')).toHaveFocus();
    expect(handlers.removeRoomParticipant).not.toHaveBeenCalled();
    fireEvent.click(button('gameRoom.removePlayer.confirm'));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('gameRoom.removePlayer.failed');
    expect(handlers.removeRoomParticipant).toHaveBeenCalledWith(room.id, 11, undefined);
    fireEvent.click(button('gameRoom.removePlayer.confirm'));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(refresh).toHaveBeenCalledOnce();
  } finally {
    handlers.getLocalUser.mockReset();
    handlers.removeRoomParticipant.mockReset();
  }
});

it('opens Settings inline and returns to Agents', () => {
  renderLayout();
  const sidebar = screen.getByRole('complementary');
  const settings = button('gameRoom.settings.title');
  const leave = button('pages.gameRoom.layout.tabs.returnToMenu');
  expect(settings.nextElementSibling).toBe(leave);
  expect(leave).not.toHaveAttribute('aria-pressed');
  expect(leave).toHaveClass(styles.leaveBtn);

  fireEvent.click(settings);
  expect(settings).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(within(sidebar).getByText('gameRoom.settings.language')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'gameRoom.copySessionCode' })).not.toBeInTheDocument();
  fireEvent.click(within(sidebar).getByRole('button', { name: 'التبديل إلى العربية' }));
  expect(handlers.changeLanguage).toHaveBeenCalledWith('ar');
  fireEvent.click(button('gameRoom.activeAgents'));
  expect(button('gameRoom.copySessionCode')).toBeVisible();
});

it('opens the leave confirmation and returns focus to the exit button on cancel', () => {
  renderLayout();
  const leave = button('pages.gameRoom.layout.tabs.returnToMenu');
  fireEvent.click(leave);
  const confirmation = screen.getByRole('dialog', { name: 'pages.gameRoom.layout.exitWarningTitle' });
  fireEvent.click(within(confirmation).getByRole('button', { name: 'pages.gameRoom.layout.stay' }));
  expect(confirmation).not.toBeInTheDocument();
  expect(leave).toHaveFocus();
});

it('collapses the sidebar without losing keyboard focus', () => {
  renderLayout();
  const handle = button('gameRoom.collapsePanel');
  const sidebar = screen.getByRole('complementary');
  handle.focus();
  fireEvent.click(handle);
  expect(button('gameRoom.expandPanel')).toBe(handle);
  expect(handle).toHaveFocus();
  expect(handle).toHaveAttribute('aria-controls', sidebar.id);
  expect(sidebar).toHaveAttribute('inert');
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  fireEvent.click(handle);
  expect(button('gameRoom.collapsePanel')).toBe(handle);
  expect(handle).toHaveFocus();
  expect(sidebar).not.toHaveAttribute('inert');
});

it('previews dragged cards and moves characters between the verdict pools', async () => {
  renderLayout();
  const overlay = screen.getByTestId('room-drag-overlay');
  fireEvent.click(button('pages.gameRoom.layout.tabs.evidences'));
  const card = await screen.findByRole('button', { name: evidence.title });
  fireEvent.click(button('gameRoom.collapsePanel'));
  const collapsedHandle = button('gameRoom.expandPanel');
  const evidenceDrag = startDrag(card, evidence.id, { type: 'EVIDENCE' });
  expect(overlay).toHaveTextContent(evidence.title);
  expect(collapsedHandle).toBeDisabled();
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  act(() => dnd.onDragEnd?.(evidenceDrag));
  expect(overlay).toBeEmptyDOMElement();
  expect(collapsedHandle).toBeEnabled();

  fireEvent.click(collapsedHandle);
  await addCharacterFromCampaign();
  fireEvent.click(button('pages.gameRoom.layout.tabs.personsOfInterest'));
  const startCharacterDrag = () => startDrag(
    screen.getByRole('heading', { name: character.name }), 'character-9',
    { type: 'CHARACTER', characterId: character.id },
  );

  const characterDrag = startCharacterDrag();
  expect(overlay).toHaveTextContent(character.name);
  dropOn(characterDrag, 'guilty-zone');
  expect(within(guiltPool()).getByText(character.name)).toBeVisible();
  expect(overlay).toBeEmptyDOMElement();
  dropOn(startCharacterDrag(), 'unassigned-zone');
  expect(within(suspectsPool()).getByText(character.name)).toBeVisible();

  const canceledDrag = startCharacterDrag();
  expect(button('gameRoom.collapsePanel')).toBeDisabled();
  act(() => dnd.onDragCancel?.(canceledDrag));
  expect(button('gameRoom.collapsePanel')).toBeEnabled();
  expect(overlay).toBeEmptyDOMElement();
});

it.each(['unassigned', 'guilty'] as const)('removes a character from the %s pool using the card button', async pool => {
  renderLayout();
  await addCharacterFromCampaign();
  fireEvent.click(button('pages.gameRoom.layout.tabs.personsOfInterest'));
  if (pool === 'guilty') {
    dropOn(startDrag(screen.getByRole('heading', { name: character.name }), `character-${character.id}`,
      { type: 'CHARACTER', characterId: character.id }), 'guilty-zone');
  }
  const region = pool === 'guilty' ? guiltPool() : suspectsPool();
  fireEvent.click(within(region).getByRole('button', { name: 'pages.gameRoom.characterFolio.removeFromBoard' }));
  expect(within(region).getByRole('heading', { level: 3 })).toHaveFocus();
  expect(screen.queryByRole('heading', { name: character.name })).not.toBeInTheDocument();
  fireEvent.click(button('pages.gameRoom.layout.tabs.campaign'));
  expect(button('pages.gameRoom.campaign.dossier.add')).toHaveAttribute('aria-pressed', 'false');
});

it('keeps new pins highlighted until each card is hovered, independently of the Campaign reader', async () => {
  const second = { ...character, id: 10, name: 'Morgan' };
  render(roomLayout(room, undefined, 1, [character, second]));
  const navigation = within(screen.getByRole('navigation'));
  const unreadTitle = 'pages.gameRoom.layout.tabs.unreadIntel';
  expect(within(navigation.getByRole('button', { name: 'pages.gameRoom.layout.tabs.evidences' })).getByTitle(unreadTitle)).toBeVisible();
  const boardTab = navigation.getByRole('button', { name: 'pages.gameRoom.layout.tabs.personsOfInterest' });
  const unseenTitle = 'pages.gameRoom.layout.tabs.unseenCharacters';
  const unseenDot = () => within(boardTab).queryByTitle(unseenTitle);
  expect(unseenDot()).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Warehouse district' })).not.toBeInTheDocument();

  await selectCharacterFromCampaign();
  expect(screen.getByText('I heard the bell.')).toBeVisible();
  const pin = button('pages.gameRoom.campaign.dossier.add');
  fireEvent.click(pin);
  expect(pin).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('I heard the bell.')).toBeVisible();
  expect(unseenDot()).toBeVisible();
  expect(boardTab).toHaveAccessibleDescription(unseenTitle);
  fireEvent.click(button('pages.gameRoom.suspects.card.backgroundIntel'));
  expect(screen.getByText('pages.gameRoom.suspects.card.noBackground')).toBeVisible();
  expect(screen.queryByText('I heard the bell.')).not.toBeInTheDocument();
  fireEvent.click(boardTab);
  expect(within(suspectsPool()).getByRole('heading', { name: 'Avery' }).closest('[data-unseen]')).toBeVisible();
  expect(unseenDot()).toBeVisible();
  fireEvent.click(button('pages.gameRoom.layout.tabs.campaign'));
  expect(button('pages.gameRoom.campaign.dossier.statement')).toBeVisible();
  fireEvent.click(button(/Morgan.*campaign.types.character/));
  fireEvent.click(button('pages.gameRoom.campaign.dossier.add'));
  fireEvent.click(boardTab);
  const cardFace = (name: string) => within(suspectsPool()).getByRole('heading', { name });
  const marker = (name: string) => cardFace(name).closest('[data-unseen]');
  expect(marker('Avery')).toBeVisible();
  expect(marker('Morgan')).toBeVisible();
  fireEvent.pointerOver(cardFace('Avery'));
  expect(marker('Avery')).toBeNull();
  expect(marker('Morgan')).toBeVisible();
  expect(unseenDot()).toBeVisible();
  fireEvent.pointerOver(cardFace('Morgan'));
  expect(unseenDot()).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'pages.gameRoom.campaign.dossier.statement' })).not.toBeInTheDocument();
  fireEvent.click(button('pages.gameRoom.layout.tabs.campaign'));
  fireEvent.click(button(/Avery.*campaign.types.character/));
  const repin = button('pages.gameRoom.campaign.dossier.add');
  fireEvent.click(repin);
  expect(repin).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(repin);
  fireEvent.click(boardTab);
  expect(marker('Avery')).toBeVisible();
  expect(unseenDot()).toBeVisible();
});

it('keeps evidence previews mounted between tab visits in the same room', async () => {
  const view = renderLayout();
  const card = () => button(evidence.title);
  const handle = button('gameRoom.collapsePanel');
  const layout = handle.closest('[data-workspace-tab]');
  expect(layout).toHaveAttribute('data-workspace-tab', 'details');
  expect(screen.queryByText(evidence.title)).not.toBeInTheDocument();

  fireEvent.click(button('pages.gameRoom.layout.tabs.evidences'));
  expect(layout).toHaveAttribute('data-workspace-tab', 'evidences');
  expect(layout).not.toHaveAttribute('data-evidence-sidebar-motion');
  const original = await screen.findByRole('button', { name: evidence.title });
  handle.focus();
  fireEvent.click(handle);
  expect(handle).toHaveAttribute('aria-expanded', 'false');
  expect(layout).toHaveAttribute('data-evidence-sidebar-motion');
  expect(handle).toHaveFocus();
  expect(card()).toBe(original);
  fireEvent.click(handle);
  expect(handle).toHaveAttribute('aria-expanded', 'true');
  expect(card()).toBe(original);
  fireEvent.click(button('pages.gameRoom.layout.tabs.caseDetails'));
  expect(layout).toHaveAttribute('data-workspace-tab', 'details');
  expect(layout).not.toHaveAttribute('data-evidence-sidebar-motion');
  expect(original).toBeInTheDocument();
  expect(original).not.toBeVisible();

  fireEvent.click(button('pages.gameRoom.layout.tabs.evidences'));
  expect(card()).toBe(original);
  expect(card()).toBeVisible();

  view.rerender(roomLayout({ ...room, id: 2 }));
  expect(layout).toHaveAttribute('data-workspace-tab', 'details');
  expect(original).not.toBeInTheDocument();
  fireEvent.click(button('pages.gameRoom.layout.tabs.evidences'));
  const nextRoomCard = card();
  expect(nextRoomCard).not.toBe(original);
  fireEvent.click(button('pages.gameRoom.layout.tabs.caseDetails'));
  fireEvent.click(button('pages.gameRoom.layout.tabs.evidences'));
  expect(card()).toBe(nextRoomCard);
});

it('keeps an empty board until Add and preserves visited tabs and the saved board on reentry', async () => {
  const view = renderLayout();
  const details = screen.getByRole('heading', { level: 1 });
  const boardTab = () => button('pages.gameRoom.layout.tabs.personsOfInterest');
  fireEvent.click(boardTab());
  expect(within(suspectsPool()).getByText('pages.gameRoom.characterFolio.empty')).toBeVisible();
  expect(screen.queryByText(character.name)).not.toBeInTheDocument();
  expect(details).toBeInTheDocument();
  expect(details).not.toBeVisible();

  await addCharacterFromCampaign();
  fireEvent.click(boardTab());
  const card = within(suspectsPool()).getByText(character.name);
  expect(card).toBeVisible();
  expect(screen.queryByRole('button', { name: 'pages.gameRoom.suspects.card.viewIntel' })).toBeNull();

  fireEvent.click(button('pages.gameRoom.layout.tabs.caseDetails'));
  expect(screen.getByRole('heading', { level: 1 })).toBe(details);
  expect(card).not.toBeVisible();
  fireEvent.click(boardTab());
  expect(within(suspectsPool()).getByText(character.name)).toBe(card);
  view.unmount();

  const guest = render(roomLayout(room, undefined, 2));
  fireEvent.click(boardTab());
  expect(screen.queryByText(character.name)).not.toBeInTheDocument();
  guest.unmount();
  renderLayout();
  fireEvent.click(boardTab());
  expect(within(suspectsPool()).getByText(character.name)).toBeVisible();
});

it('keeps the personal board empty across a room refresh, a story reveal and dossier reads', async () => {
  const revealedCharacter: Character = {
    ...character,
    id: 10,
    name: 'Morgan',
    background: 'Worked the night shift.',
    statement: 'The loading door was open.',
  };
  const releasedRoster = [character, revealedCharacter];
  const openBoard = () => fireEvent.click(button('pages.gameRoom.layout.tabs.personsOfInterest'));
  const expectEmptyBoard = () => {
    openBoard();
    for (const pool of [suspectsPool(), guiltPool()]) {
      expect(within(pool).queryAllByRole('heading', { level: 4 })).toHaveLength(0);
      expect(within(pool).queryByText(character.name)).not.toBeInTheDocument();
      expect(within(pool).queryByText(revealedCharacter.name)).not.toBeInTheDocument();
    }
  };
  const expectOnlyMorganInSuspects = () => {
    openBoard();
    expect(within(suspectsPool()).getAllByRole('heading', { level: 4 })).toHaveLength(1);
    expect(within(suspectsPool()).getByText(revealedCharacter.name)).toBeVisible();
    expect(within(guiltPool()).queryAllByRole('heading', { level: 4 })).toHaveLength(0);
  };

  const firstVisit = renderLayout();
  expectEmptyBoard();
  firstVisit.unmount();

  const refreshed = renderLayout();
  expectEmptyBoard();
  refreshed.rerender(roomLayout(room, undefined, 1, releasedRoster));
  expectEmptyBoard();

  await travelFromCampaign();
  fireEvent.click(button(/Morgan.*campaign.types.character/));
  fireEvent.click(button('pages.gameRoom.suspects.card.backgroundIntel'));
  expect(screen.getByText('Worked the night shift.')).toBeVisible();
  fireEvent.click(button('pages.gameRoom.campaign.dossier.statement'));
  expect(screen.getByText('The loading door was open.')).toBeVisible();
  expectEmptyBoard();

  fireEvent.click(button('pages.gameRoom.layout.tabs.campaign'));
  fireEvent.click(button('pages.gameRoom.campaign.dossier.add'));
  expectOnlyMorganInSuspects();
  refreshed.unmount();

  render(roomLayout(room, undefined, 1, releasedRoster));
  expectOnlyMorganInSuspects();
});
