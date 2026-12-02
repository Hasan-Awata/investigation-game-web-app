import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DndContextProps, DragEndEvent } from '@dnd-kit/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RoomDataProvider, RoomUIProvider } from '@/context/RoomContext';
import { useViewedItems } from '@/hooks/useViewedItems';
import type { Character, Evidence, GameRoom } from '@/types';
import { failure, success } from '@/utils/Result';
import GameRoomLayout from './GameRoomLayout';
import './tabs/EvidenceBoard/EvidenceBoardTab';
import styles from './GameRoomLayout.module.css';

const handlers = vi.hoisted(() => ({
  addEvidenceToTray: vi.fn(),
  addCharacterToTray: vi.fn(),
  selectRequest: vi.fn(),
  changeLanguage: vi.fn(),
  getLocalUser: vi.fn(),
  removeRoomParticipant: vi.fn(),
}));
let dnd: DndContextProps;

vi.mock('@dnd-kit/core', async (importOriginal) => ({
  ...await importOriginal<typeof import('@dnd-kit/core')>(),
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
vi.mock('@/hooks/useInvestigationRequest', () => ({
  useInvestigationRequest: () => {
    const [selectedRequestId, setSelectedRequestId] = useState<number | null>(null);
    return {
      trayEvidences: [], trayCharacters: [], completedRequestIds: [], selectedRequestId,
      proceduralRequests: [{ id: 20, title: 'Required report', request_type: 'search_warrant' }],
      addEvidenceToTray: handlers.addEvidenceToTray,
      addCharacterToTray: handlers.addCharacterToTray,
      clearSelection: () => setSelectedRequestId(null),
      selectRequest: (requestId: number) => {
        handlers.selectRequest(requestId);
        setSelectedRequestId(requestId);
      },
    };
  },
}));
vi.mock('@/hooks/useSuspectVerdict', () => ({
  useSuspectVerdict: () => ({ canFile: true }),
}));
const room: GameRoom = {
  id: 1, invite_code: 'ABC123', case_id: 1, host_user_id: 1, status: 'active', management_trust: 100,
  game_case: { id: 1, title: 'The case', story: '', XP_on_solve: 10, zones: [
    { id: 1, case_id: 1, title: 'Warehouse district', order_index: 1, levels: [
      { id: 9, zone_id: 1, title: 'Sealed records', details: '', is_initial: true, order_index: 1, presentation_type: 'location', required_request_id: 20 },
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
  const { viewedItems, markItemAsViewed } = useViewedItems(accountId, 'characters');
  return <RoomUIProvider
    viewedEvidences={new Set()}
    viewedCharacters={viewedItems}
    globalFeedback={null}
    markEvidenceAsViewed={noop}
    markCharacterAsViewed={markItemAsViewed}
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
const trayButton = () => button('pages.gameRoom.evidence.board.proceduralTrayTitle');
const requestDisclosure = () => button('pages.gameRoom.evidence.board.availableRequests');
const collapsedDragEdge = () => button('gameRoom.expandPanel').parentElement!
  .querySelector(`.${styles.sidebarDragEdge}`)!;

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
    expect(handlers.removeRoomParticipant).toHaveBeenCalledWith(room.id, 11);
    fireEvent.click(button('gameRoom.removePlayer.confirm'));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(refresh).toHaveBeenCalledOnce();
  } finally {
    handlers.getLocalUser.mockReset();
    handlers.removeRoomParticipant.mockReset();
  }
});

it('opens Settings inline and remembers the request disclosure when switching back', () => {
  renderLayout();
  const sidebar = screen.getByRole('complementary');
  const settings = button('gameRoom.settings.title');
  const leave = button('pages.gameRoom.layout.tabs.returnToMenu');
  expect(settings.nextElementSibling).toBe(leave);
  expect(leave).not.toHaveAttribute('aria-pressed');
  expect(leave).toHaveClass(styles.leaveBtn);

  fireEvent.click(trayButton());
  fireEvent.click(requestDisclosure());
  fireEvent.click(settings);
  expect(settings).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(within(sidebar).getByText('gameRoom.settings.language')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'gameRoom.copySessionCode' })).not.toBeInTheDocument();
  fireEvent.click(within(sidebar).getByRole('button', { name: 'التبديل إلى العربية' }));
  expect(handlers.changeLanguage).toHaveBeenCalledWith('ar');
  fireEvent.click(trayButton());
  expect(requestDisclosure()).toHaveAttribute('aria-expanded', 'true');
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

it('remembers both disclosure states while visiting a room and starts collapsed on a fresh visit', () => {
  const view = renderLayout();
  fireEvent.click(trayButton());
  expect(requestDisclosure()).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(requestDisclosure());
  const target = screen.getByRole('button', { name: /Required report/ });
  fireEvent.click(target);
  const handle = button('gameRoom.collapsePanel');
  const sidebar = screen.getByRole('complementary');
  handle.focus();
  fireEvent.click(handle);
  expect(button('gameRoom.expandPanel')).toBe(handle);
  expect(handle).toHaveFocus();
  expect(handle).toHaveAttribute('aria-controls', sidebar.id);
  expect(sidebar).toHaveAttribute('inert');
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'gameRoom.settings.title' })).not.toBeInTheDocument();
  fireEvent.click(handle);
  expect(button('gameRoom.collapsePanel')).toBe(handle);
  expect(handle).toHaveFocus();
  expect(sidebar).not.toHaveAttribute('inert');
  expect(target).toHaveAttribute('aria-pressed', 'true');
  expect(requestDisclosure()).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(button('gameRoom.activeAgents'));
  fireEvent.click(trayButton());
  expect(requestDisclosure()).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(requestDisclosure());
  fireEvent.click(button('gameRoom.activeAgents'));
  fireEvent.click(trayButton());
  expect(requestDisclosure()).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(requestDisclosure());
  view.unmount();

  const freshVisit = renderLayout();
  fireEvent.click(trayButton());
  expect(requestDisclosure()).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(requestDisclosure());
  freshVisit.rerender(roomLayout({ ...room, id: 2, invite_code: 'DEF456' }));
  expect(requestDisclosure()).toHaveAttribute('aria-expanded', 'false');
});

it('expands the sidebar and opens the tray with the required request selected from the map', async () => {
  renderLayout();
  await travelFromCampaign();
  fireEvent.click(button('gameRoom.collapsePanel'));
  fireEvent.click(button('pages.gameRoom.campaign.openRequiredRequest'));
  expect(button('gameRoom.collapsePanel')).toHaveAttribute('aria-expanded', 'true');
  expect(trayButton()).toHaveAttribute('aria-pressed', 'true');
  expect(requestDisclosure()).toHaveAttribute('aria-expanded', 'true');
  const target = screen.getByRole('button', { name: /Required report/ });
  expect(target).toHaveAttribute('aria-pressed', 'true');
  expect(target).toHaveFocus();
  expect(handlers.selectRequest).toHaveBeenCalledWith(20);
  fireEvent.click(requestDisclosure());
  expect(screen.queryByText('Required report')).not.toBeInTheDocument();
  fireEvent.click(requestDisclosure());
  expect(screen.getByRole('button', { name: /Required report/ })).toHaveAttribute('aria-pressed', 'false');
});

function movePointer(x: number, y: number, pointerId = 1) {
  fireEvent(document, new PointerEvent('pointermove', { clientX: x, clientY: y, pointerId }));
}

function touchEvent(type: string, identifier: number, clientX: number, clientY: number) {
  return new TouchEvent(type, { changedTouches: [{ identifier, clientX, clientY } as Touch] });
}

it('opens the procedural tray during a drag and sends evidence and characters to their drop destinations', async () => {
  renderLayout();
  fireEvent.click(button('pages.gameRoom.layout.tabs.evidences'));
  const card = await screen.findByRole('button', { name: evidence.title });
  fireEvent.click(button('gameRoom.collapsePanel'));
  expect(button('gameRoom.expandPanel')).toHaveAttribute('aria-expanded', 'false');
  vi.spyOn(collapsedDragEdge(), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 64, 900));

  expect(card).toHaveAttribute('aria-roledescription', 'draggable');
  const measure = vi.spyOn(card, 'getBoundingClientRect').mockImplementation(() => {
    expect(button('gameRoom.expandPanel')).toHaveAttribute('aria-expanded', 'false');
    return new DOMRect(10, 20, 80, 40);
  });
  const evidenceDrag = startDrag(card, evidence.id, { type: 'EVIDENCE' });
  const dragLayout = (handle: HTMLElement) => handle.closest('[data-sidebar-drop-available]');
  expect(dragLayout(button('gameRoom.expandPanel'))).toHaveAttribute('data-sidebar-drop-available', 'true');
  expect(measure).toHaveBeenCalledOnce();
  expect(dnd.measuring?.draggable?.measure?.(card)).toMatchObject({ left: 10, top: 20, width: 80, height: 40 });
  movePointer(65, 100);
  movePointer(32, 100, 2);
  expect(button('gameRoom.expandPanel')).toBeDisabled();
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  movePointer(32, 100);
  expect(trayButton()).toHaveAttribute('aria-pressed', 'true');
  expect(dragLayout(button('gameRoom.collapsePanel'))).toHaveAttribute('data-sidebar-drop-available', 'false');
  expect(screen.getByText('pages.gameRoom.evidence.board.dragAndDrop')).toBeVisible();
  expect(requestDisclosure()).toHaveAttribute('aria-expanded', 'false');
  expect(button('gameRoom.collapsePanel')).toBeDisabled();
  movePointer(400, 100);
  expect(trayButton()).toHaveAttribute('aria-pressed', 'true');
  dropOn(evidenceDrag, 'procedural-tray');
  expect(handlers.addEvidenceToTray).toHaveBeenCalledWith(evidence.id);
  expect(button('gameRoom.collapsePanel')).toBeEnabled();
  expect(dragLayout(button('gameRoom.collapsePanel'))).toHaveAttribute('data-sidebar-drop-available', 'false');
  fireEvent.click(requestDisclosure());

  await addCharacterFromCampaign();
  fireEvent.click(button('pages.gameRoom.layout.tabs.personsOfInterest'));
  const startCharacterDrag = () => startDrag(screen.getByRole('heading', { name: character.name }), 'character-9', {
    type: 'CHARACTER', characterId: character.id,
  });

  fireEvent.click(button('gameRoom.activeAgents'));
  vi.spyOn(screen.getByRole('complementary'), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 280, 900));
  dropOn(startCharacterDrag(), 'guilty-zone');
  expect(within(guiltPool()).getByText(character.name)).toBeVisible();
  dropOn(startCharacterDrag(), 'unassigned-zone');
  expect(within(suspectsPool()).getByText(character.name)).toBeVisible();
  expect(trayButton()).toHaveAttribute('aria-pressed', 'false');

  const characterDrag = startCharacterDrag();
  expect(dragLayout(button('gameRoom.collapsePanel'))).toHaveAttribute('data-sidebar-drop-available', 'false');
  movePointer(32, 100);
  expect(trayButton()).toHaveAttribute('aria-pressed', 'true');
  expect(requestDisclosure()).toHaveAttribute('aria-expanded', 'true');
  dropOn(characterDrag, 'procedural-tray');
  expect(handlers.addCharacterToTray).toHaveBeenCalledWith(character.id);

  const canceledDrag = startCharacterDrag();
  expect(button('gameRoom.collapsePanel')).toBeDisabled();
  act(() => dnd.onDragCancel?.(canceledDrag));
  expect(button('gameRoom.collapsePanel')).toBeEnabled();
  expect(dragLayout(button('gameRoom.collapsePanel'))).toHaveAttribute('data-sidebar-drop-available', 'false');
  expect(handlers.addCharacterToTray).toHaveBeenCalledOnce();
});

it('reveals the collapsed top sidebar only for the touch that is dragging', async () => {
  renderLayout();
  await addCharacterFromCampaign();
  fireEvent.click(button('pages.gameRoom.layout.tabs.personsOfInterest'));
  fireEvent.click(button('gameRoom.collapsePanel'));
  vi.spyOn(collapsedDragEdge(), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 56));

  const source = screen.getByRole('heading', { name: character.name });
  const start = () => startDrag(source, 'character-9', { type: 'CHARACTER', characterId: character.id },
    touchEvent('touchstart', 1, 200, 200));
  const canceled = start();
  const dragLayout = button('gameRoom.expandPanel').closest('[data-sidebar-drop-available]');
  expect(dragLayout).toHaveAttribute('data-sidebar-drop-available', 'true');
  fireEvent(document, touchEvent('touchmove', 1, 200, 57));
  fireEvent(document, touchEvent('touchmove', 2, 200, 20));
  act(() => dnd.onDragCancel?.(canceled));
  expect(dragLayout).toHaveAttribute('data-sidebar-drop-available', 'false');
  fireEvent(document, touchEvent('touchmove', 1, 200, 20));
  expect(button('gameRoom.expandPanel')).toBeEnabled();
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();

  const revealed = start();
  fireEvent(document, touchEvent('touchmove', 1, 200, 20));
  act(() => dnd.onDragCancel?.(revealed));
  expect(button('gameRoom.collapsePanel')).toBeEnabled();
  expect(trayButton()).toHaveAttribute('aria-pressed', 'true');
  expect(handlers.addCharacterToTray).not.toHaveBeenCalled();
});

it('routes a touch-dragged evidence card to the tray using its numeric ID', async () => {
  renderLayout();
  fireEvent.click(button('pages.gameRoom.layout.tabs.evidences'));
  const card = await screen.findByRole('button', { name: evidence.title });
  fireEvent.click(button('gameRoom.collapsePanel'));
  vi.spyOn(collapsedDragEdge(), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 56));

  const active = startDrag(card, evidence.id, { type: 'EVIDENCE' }, touchEvent('touchstart', 1, 200, 200));
  fireEvent(document, touchEvent('touchmove', 1, 200, 20));
  expect(trayButton()).toHaveAttribute('aria-pressed', 'true');

  dropOn(active, 'procedural-tray');
  expect(handlers.addEvidenceToTray).toHaveBeenCalledExactlyOnceWith(evidence.id);
});

it('handles a pointer move that reaches the sidebar as the drag activates', async () => {
  renderLayout();
  fireEvent.click(button('pages.gameRoom.layout.tabs.evidences'));
  const source = await screen.findByRole('button', { name: evidence.title });
  fireEvent.click(button('gameRoom.collapsePanel'));
  vi.spyOn(collapsedDragEdge(), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 64, 900));
  const down = new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent(source, down);
  movePointer(32, 100);
  expect(button('gameRoom.expandPanel')).toBeEnabled();

  act(() => dnd.onDragStart?.({
    activatorEvent: down,
    active: { id: evidence.id, data: { current: { type: 'EVIDENCE' } }, rect: { current: { initial: null, translated: null } } },
  }));
  expect(trayButton()).toHaveAttribute('aria-pressed', 'true');
});

it('shows unread indicators and preserves Campaign state when switching workspace tabs', async () => {
  renderLayout();
  const navigation = within(screen.getByRole('navigation'));
  const unreadTitle = 'pages.gameRoom.layout.tabs.unreadIntel';
  expect(within(navigation.getByRole('button', { name: 'pages.gameRoom.layout.tabs.evidences' })).getByTitle(unreadTitle)).toBeVisible();
  const boardTab = within(navigation.getByRole('button', { name: 'pages.gameRoom.layout.tabs.personsOfInterest' }));
  const boardUnreadTitle = 'pages.gameRoom.characterFolio.unreadCharacters';
  expect(boardTab.queryByTitle(boardUnreadTitle)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Warehouse district' })).not.toBeInTheDocument();

  await selectCharacterFromCampaign();
  const statement = button('pages.gameRoom.campaign.dossier.statement');
  fireEvent.click(statement);
  expect(screen.getByText('I heard the bell.')).toBeVisible();
  expect(boardTab.queryByTitle(boardUnreadTitle)).not.toBeInTheDocument();
  fireEvent.click(button('pages.gameRoom.campaign.dossier.add'));
  const added = button('pages.gameRoom.campaign.dossier.added');
  expect(added).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(added);
  expect(screen.getByText('I heard the bell.')).toBeVisible();
  expect(boardTab.getByTitle(boardUnreadTitle)).toBeVisible();
  fireEvent.click(button('pages.gameRoom.suspects.card.backgroundIntel'));
  expect(screen.getByText('pages.gameRoom.suspects.card.noBackground')).toBeVisible();
  expect(screen.queryByText('I heard the bell.')).not.toBeInTheDocument();
  expect(boardTab.queryByTitle(boardUnreadTitle)).not.toBeInTheDocument();
  fireEvent.click(button('pages.gameRoom.layout.tabs.personsOfInterest'));
  expect(within(suspectsPool()).getAllByText('Avery')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'pages.gameRoom.suspects.card.backgroundIntel' })).not.toBeInTheDocument();
  fireEvent.click(button('pages.gameRoom.layout.tabs.campaign'));
  expect(button('pages.gameRoom.suspects.card.backgroundIntel')).toHaveAttribute('aria-pressed', 'true');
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
