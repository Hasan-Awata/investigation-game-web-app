/// <reference types="node" />
import { createHash, webcrypto } from 'node:crypto';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import fixture from '@/services/fixtures/player-contract.json';
import { handleUnauthorized } from '@/services/request';
import GameRoom from './GameRoom';
import { roomUpdate } from '@/services/roomContract';

const realtime = vi.hoisted(() => ({ options: undefined as Parameters<typeof import('./hooks/useRoomRealtime').useRoomRealtime>[0] | undefined }));
vi.mock('./hooks/useRoomRealtime', () => ({ useRoomRealtime: (options: typeof realtime.options) => {
  realtime.options = options;
  return false;
} }));

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['en', 'ar'])('defers room content and shows location discovery notifications in %s', async language => {
  const title = 'Harbor archive | \u0623\u0631\u0634\u064a\u0641 \u0627\u0644\u0645\u0631\u0641\u0623';
  const firstEvidence = 'Initial photo | \u0635\u0648\u0631\u0629 \u0623\u0648\u0644\u064a\u0629';
  const nextEvidence = 'Recovered receipt | \u0625\u064a\u0635\u0627\u0644 \u0645\u0633\u062a\u0631\u062f';
  const snapshot = {
    ...fixture.active.room,
    game_case: { ...fixture.active.room.game_case, title },
    available_location_point_ids: [1],
  };
  const path = '/api/rooms/1';
  const asset = '/api/case-media/1/' + 'a'.repeat(64) + '.png';
  const mapAsset = '/api/case-media/1/' + 'b'.repeat(64) + '.webp';
  const contentRequests: string[][] = [];
  const downloads: string[] = [];
  const campaignRecords = {
    'campaign:1': { id: 1, map_url: mapAsset },
    'zone:1': { id: 1, case_id: 1, title: 'Harbor', order_index: 1, lead_slots: [1] },
    'lead:1': { id: 1, zone_id: 1, title: 'Dock', order_index: 1, is_initial: true, slot: 0 },
    'character:1': { id: 1, case_id: 1, zone_id: 1, name: 'Witness', default_status: 'available' },
    'dossier:1': { id: 1, statement: 'The ledger was missing.' },
    'level:1': { id: 1, zone_id: 1, title: 'Dock', details: 'Dock office', order_index: 1, is_initial: true },
    'question:1': { id: 1, level_id: 1, text: 'Sweep the dock office' },
    'point:1': { id: 1, question_id: 1, text: '40,50 | Desk drawer' },
  };
  const discoveredRecords = {
    'zone:2': { id: 2, case_id: 1, title: 'Warehouse district', order_index: 2, lead_slots: [1] },
    'lead:2': { id: 2, zone_id: 2, title: 'Warehouse', order_index: 1, is_initial: false, slot: 0 },
    'character:2': { id: 2, case_id: 1, zone_id: 2, name: 'New witness', default_status: 'available' },
  };
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1600);
  vi.spyOn(HTMLImageElement.prototype, 'offsetWidth', 'get').mockReturnValue(1600);
  vi.spyOn(HTMLImageElement.prototype, 'offsetHeight', 'get').mockReturnValue(900);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(360);
  const stamp = (payload: object) => createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16);
  const evidence = (id: number) => ({
    id, case_id: 1, title: id === 1 ? (edited ? firstEvidence + ' (edited)' : firstEvidence) : nextEvidence,
    img_url: asset, is_initial: id === 1, evidence_type: 'image',
  });
  const campaignStamps = Object.fromEntries(Object.entries(campaignRecords).map(([key, payload]) => [key, stamp(payload)]));
  const inspection = { id: 1, room_id: 1, choice_id: 1, is_dead_end: false };
  const discoveryUpdate = {
    room_id: 1, case_id: 1, room_revision: 4,
    patch: {
      inspections: [inspection],
      released_evidence_ids: [1, 2, 3],
      released_zones: [...snapshot.released_zones, { id: 2 }],
      unlocked_levels: [...snapshot.unlocked_levels, { id: 2, zone_id: 2 }],
      released_characters: [{ ...snapshot.released_characters[0], current_status: 'deceased' as const },
        { id: 2, zone_id: 2, current_status: 'available' as const }],
    },
    content: {
      changed: { 'zone:2': stamp(discoveredRecords['zone:2']), 'lead:2': stamp(discoveredRecords['lead:2']),
        'character:2': stamp(discoveredRecords['character:2']),
        'evidence:3': stamp(evidence(3)) },
      removed: [],
    },
  };
  let finishRefresh = false;
  let edited = false;
  let statusChanged = false;
  let releaseMap!: () => void;
  const mapPending = new Promise<void>(resolve => { releaseMap = resolve; });
  const createUrl = vi.fn((blob: Blob) => blob.type === 'image/webp' ? 'blob:room-test-map' : 'blob:room-test-photo');
  const revokeUrl = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = createUrl;
    static override revokeObjectURL = revokeUrl;
  });
  const fetch = vi.fn(async (input: string, options?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === '/api/rooms/join') return Response.json({
      room: { id: 1, invite_code: 'FIX123' }, departure_generation: 'a0fca9bb-8074-4187-8044-44d39310d451',
    });
    if (url.pathname === path + '/changes') return Response.json({ error: 'snapshot_required' }, { status: 409 });
    if (url.pathname === path + '/inspect') {
      expect(options?.method).toBe('POST');
      expect(JSON.parse(String(options?.body))).toEqual({ choice_id: 1 });
      return Response.json({ ...fixture.inspection, inspection, update: discoveryUpdate });
    }
    if (url.pathname === path) {
      const room = {
        ...snapshot,
        room_revision: edited ? 3 : finishRefresh ? 2 : statusChanged ? 1 : 0,
        management_trust: statusChanged ? 81 : 100,
        released_characters: statusChanged ? [{ ...snapshot.released_characters[0], current_status: 'deceased' }] : snapshot.released_characters,
        users: statusChanged ? [...snapshot.users, { id: 2, room_id: 1, user_id: 2, role: 'participant',
          user: { id: 2, name: 'Backup agent', username: 'backup-agent' } }] : snapshot.users,
        released_evidence_ids: finishRefresh ? [1, 2] : [1],
        content_stamps: {
          ...snapshot.content_stamps,
          ...campaignStamps,
          'evidence:1': stamp(evidence(1)),
          ...(finishRefresh ? { 'evidence:2': stamp(evidence(2)) } : {}),
        },
      };
      return Response.json({ room: url.searchParams.has('state_only') ? { ...room, game_case: undefined } : room });
    }
    if (url.pathname === asset || url.pathname === mapAsset) {
      downloads.push(url.pathname);
      return new Response('image', { headers: { 'Content-Type': url.pathname === mapAsset ? 'image/webp' : 'image/png' } });
    }
    const refs = url.searchParams.getAll('refs[]');
    const records = { ...campaignRecords, ...discoveredRecords };
    if (url.pathname !== path + '/content' || refs.some(ref => !/^evidence:[123]$/.test(ref) && !Object.hasOwn(records, ref))) {
      throw new Error('Unexpected room request');
    }
    contentRequests.push(refs);
    if (refs.includes('campaign:1')) await mapPending;
    return Response.json({ records: refs.map(ref => {
      const campaign = records[ref as keyof typeof records];
      if (campaign) return { kind: ref.split(':')[0], id: campaign.id, payload: campaign };
      const id = Number(ref.split(':')[1]);
      return { kind: 'evidence', id, payload: evidence(id) };
    }) });
  });
  vi.stubGlobal('fetch', fetch);
  localStorage.setItem('auth_token', 'content-token');
  await i18n.changeLanguage(language);

  const mount = () => render(<QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={['/room/FIX123']}>
      <Routes><Route path="/room/:inviteCode" element={<GameRoom accountId={1} verifiedToken="content-token" />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>);
  const tab = (name: string) => screen.getByRole('button', { name: i18n.t('pages.gameRoom.layout.tabs.' + name) });
  const showMap = async () => {
    fireEvent.click(tab('campaign'));
    const map = await screen.findByRole('img', { name: i18n.t('pages.gameRoom.campaign.map.imageAlt') });
    await waitFor(() => expect(map).toHaveAttribute('src', 'blob:room-test-map'));
  };
  const evidenceRequests = () => contentRequests.map(batch => batch.filter(ref => ref.startsWith('evidence:'))).filter(batch => batch.length);
  const view = mount();
  await screen.findByRole('heading', { name: title });
  expect(document.documentElement).toHaveAttribute('dir', language === 'ar' ? 'rtl' : 'ltr');
  await waitFor(() => expect(contentRequests).toEqual([['campaign:1']]));
  expect(downloads).toEqual([]);
  releaseMap();
  await waitFor(() => expect(downloads).toEqual([mapAsset]));

  if (language === 'ar') await showMap();
  fireEvent.click(tab('evidences'));
  const card = await screen.findByRole('button', { name: firstEvidence });
  card.focus();
  fireEvent.keyDown(card, { key: 'Enter' });
  await screen.findByRole('dialog', { name: firstEvidence });
  fireEvent.click(screen.getByRole('button', { name: i18n.t('pages.gameRoom.evidence.modal.close') }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(card).toHaveFocus();
  fireEvent.keyDown(card, { key: 'Enter' });
  await screen.findByRole('dialog', { name: firstEvidence });
  fireEvent.click(screen.getByRole('button', { name: i18n.t('pages.gameRoom.evidence.modal.close') }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  fireEvent.click(tab('caseDetails'));
  fireEvent.click(tab('evidences'));
  expect(await screen.findByRole('button', { name: firstEvidence })).toBeVisible();
  if (language === 'en') {
    await showMap();
    fireEvent.click(tab('evidences'));
  }

  await showMap();
  const zonePin = await screen.findByRole('button', { name: 'Harbor' });
  expect(zonePin).toHaveAccessibleDescription(i18n.t('pages.gameRoom.campaign.map.unvisitedZone'));
  fireEvent.click(zonePin);
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('pages.gameRoom.campaign.map.travelToZone', 'Travel to Zone') }));
  fireEvent.click(await screen.findByRole('button', { name: /Witness/ }));
  const switchDossier = screen.getByRole('button', { name: i18n.t('pages.gameRoom.suspects.card.backgroundIntel') });
  const dossier = await screen.findByText('The ledger was missing.');
  const pin = screen.getByRole('button', { name: i18n.t('pages.gameRoom.campaign.dossier.add') });
  fireEvent.click(pin);
  const pinMessage = i18n.t('pages.gameRoom.campaign.dossier.pinnedMessage', { name: 'Witness' });
  const pinNotice = screen.getByText(pinMessage).closest('[role="status"]');
  expect(pinNotice).toHaveTextContent(i18n.t('pages.gameRoom.campaign.dossier.pinned'));
  expect(pinNotice?.querySelector('[data-notification-icon="pin"]')).toBeInTheDocument();
  expect(pin).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(pin);
  expect(pin).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getAllByText(pinMessage)).toHaveLength(1);
  const readsBeforePatch = contentRequests.length;
  statusChanged = true;
  await act(async () => realtime.options?.applyRoomUpdate(roomUpdate({
    room_id: 1, case_id: 1, room_revision: 1, patch: {
      management_trust: 81,
      released_characters: [{ ...snapshot.released_characters[0], current_status: 'deceased' }],
      users: [...snapshot.users, { id: 2, room_id: 1, user_id: 2, role: 'participant',
        user: { id: 2, name: 'Backup agent', username: 'backup-agent' } }],
    },
  })));
  expect(await screen.findByText(i18n.t('pages.gameRoom.characters.deceased'))).toBeVisible();
  expect(screen.getByText('backup-agent')).toBeVisible();
  expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '81');
  expect(screen.getByText('The ledger was missing.')).toBe(dossier);
  expect(switchDossier).toBeVisible();
  fireEvent.click(tab('caseDetails'));
  fireEvent.click(tab('campaign'));
  expect(screen.getByText('The ledger was missing.')).toBeVisible();
  expect(contentRequests).toHaveLength(readsBeforePatch);
  fireEvent.click(tab('evidences'));

  finishRefresh = true;
  await act(async () => realtime.options?.applyRoomUpdate({
    room_id: 1, case_id: 1, room_revision: 2, patch: { released_evidence_ids: [1, 2] },
    content: { changed: { 'evidence:2': stamp(evidence(2)) }, removed: [] },
  }));
  expect(await screen.findByRole('button', { name: nextEvidence })).toBeVisible();
  expect(evidenceRequests()).toEqual([['evidence:1'], ['evidence:2']]);
  await waitFor(() => expect(downloads).toHaveLength(2));
  edited = true;
  await act(async () => { await realtime.options?.recoverRevision(3); });
  expect(await screen.findByRole('button', { name: firstEvidence + ' (edited)' })).toBeVisible();
  expect(evidenceRequests()).toEqual([['evidence:1'], ['evidence:2'], ['evidence:1']]);
  expect(downloads).toEqual([mapAsset, asset]);
  expect(contentRequests.flat().filter(ref => ref === 'campaign:1')).toHaveLength(1);
  view.unmount();
  await waitFor(() => {
    expect(revokeUrl).toHaveBeenCalledWith('blob:room-test-photo');
    expect(revokeUrl).toHaveBeenCalledWith('blob:room-test-map');
  });

  mount();
  await screen.findByRole('heading', { name: title });
  expect(evidenceRequests()).toHaveLength(3);
  await waitFor(() => expect(contentRequests.flat().filter(ref => ref === 'campaign:1')).toHaveLength(2));
  const stateReads = fetch.mock.calls.filter(([url]) => new URL(url).pathname === path).map(([url]) => new URL(url).search);
  expect(stateReads[0]).toBe('');
  expect(stateReads.at(-1)).toBe('');
  expect(stateReads.slice(1, -1).every(query => query === '?state_only=1')).toBe(true);
  expect(stateReads).toEqual(['', '?state_only=1', '']);
  const replayReads = fetch.mock.calls.filter(([url]) => new URL(url).pathname === path + '/changes');
  expect(replayReads.map(([url]) => new URL(url).search)).toEqual(['?after=2']);
  await showMap();
  const visitedZonePin = await screen.findByRole('button', { name: 'Harbor' });
  expect(visitedZonePin).not.toHaveAttribute('data-unvisited');
  expect(screen.queryByRole('button', { name: 'Warehouse district' })).not.toBeInTheDocument();
  fireEvent.click(visitedZonePin);
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('pages.gameRoom.campaign.map.travelToZone', 'Travel to Zone') }));
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('pages.gameRoom.campaign.showGameplay', 'Show workspace') }));
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('pages.gameRoom.campaign.levels.location.inspectLocation') }));
  fireEvent.click(await screen.findByRole('button', { name: 'Desk drawer' }));
  const noticeKeys = ['evidenceRecovered', 'phaseUnlocked', 'personOfInterest'];
  for (const key of noticeKeys) {
    expect(await screen.findByText(i18n.t('pages.gameRoom.hooks.phase.' + key))).toBeVisible();
  }
  await act(async () => realtime.options?.applyRoomUpdate(roomUpdate(discoveryUpdate)));
  for (const key of noticeKeys) {
    expect(screen.getAllByText(i18n.t('pages.gameRoom.hooks.phase.' + key))).toHaveLength(1);
  }
  fireEvent.click(screen.getByRole('button', { name: i18n.t('pages.gameRoom.campaign.levels.location.closeViewer') }));
  fireEvent.click(screen.getByRole('button', { name: i18n.t('pages.gameRoom.campaign.map.backToMap') }));
  expect(await screen.findByRole('button', { name: 'Warehouse district' })).toBeVisible();
  expect(fetch.mock.calls.filter(([url]) => new URL(url).pathname === path + '/inspect')).toHaveLength(1);
}, 15000);

it.each(['logout', 'removal', 'room switch'])('aborts a late content response after %s', async departure => {
  const snapshot = fixture.active.room;
  let signal: AbortSignal | undefined;
  let complete!: (response: Response) => void;
  const lateBody = vi.fn(async () => '{"records":[]}');
  const fetch = vi.fn(async (input: string, options?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === '/api/rooms/join') {
      const code = JSON.parse(String(options?.body)).invite_code;
      return Response.json({ room: { id: code === 'OTHER' ? 2 : 1, invite_code: code },
        departure_generation: 'a0fca9bb-8074-4187-8044-44d39310d451' });
    }
    if (url.pathname === '/api/rooms/1') return Response.json({ room: snapshot });
    if (url.pathname === '/api/rooms/2') return Response.json({ room: {
      ...snapshot, id: 2, invite_code: 'OTHER', content_stamps: {},
      users: snapshot.users.map(member => ({ ...member, room_id: 2 })),
      game_case: { ...snapshot.game_case, title: 'Second room' },
    } });
    if (url.pathname === '/api/rooms/1/content') {
      signal = options?.signal ?? undefined;
      return new Promise<Response>(resolve => { complete = resolve; });
    }
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('fetch', fetch);
  localStorage.setItem('auth_token', 'content-token');
  const client = new QueryClient();
  function SwitchRoom() {
    const navigate = useNavigate();
    return <button onClick={() => navigate('/room/OTHER')}>Switch test room</button>;
  }
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/room/FIX123']}>
    <SwitchRoom />
    <Routes><Route path="/room/:inviteCode" element={<GameRoom accountId={1} verifiedToken="content-token" />} /></Routes>
  </MemoryRouter></QueryClientProvider>);
  await screen.findByRole('heading', { name: snapshot.game_case.title });
  await waitFor(() => expect(signal).toBeDefined());
  if (departure === 'logout') act(() => handleUnauthorized());
  if (departure === 'removal') {
    act(() => realtime.options?.denyAccess('Room access ended'));
    await screen.findByText('Room access ended');
  }
  if (departure === 'room switch') {
    fireEvent.click(screen.getByRole('button', { name: 'Switch test room' }));
    await screen.findByRole('heading', { name: 'Second room' });
  }
  await waitFor(() => expect(signal?.aborted).toBe(true));
  await act(async () => {
    const response = Response.json({ records: [] });
    response.text = lateBody;
    complete(response);
  });
  expect(lateBody).not.toHaveBeenCalled();
  expect(screen.queryByRole('heading', { name: snapshot.game_case.title })).not.toBeInTheDocument();
  expect(client.getQueriesData({ queryKey: ['gameRoom', 'FIX123'] }).every(([, data]) => data === undefined)).toBe(true);
});
