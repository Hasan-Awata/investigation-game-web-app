import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import fixture from '@/services/fixtures/player-contract.json';
import GameRoom from './GameRoom';

vi.mock('./hooks/useRoomRealtime', () => ({ useRoomRealtime: () => {} }));

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it.each(['en', 'ar'])('defers records across entry, viewers, unlocks, and reload in %s', async language => {
  const title = 'Harbor archive | \u0623\u0631\u0634\u064a\u0641 \u0627\u0644\u0645\u0631\u0641\u0623';
  const firstEvidence = 'Initial photo | \u0635\u0648\u0631\u0629 \u0623\u0648\u0644\u064a\u0629';
  const nextEvidence = 'Recovered receipt | \u0625\u064a\u0635\u0627\u0644 \u0645\u0633\u062a\u0631\u062f';
  const snapshot = {
    ...fixture.active.room,
    game_case: { ...fixture.active.room.game_case, title },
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
  };
  let finishRefresh = false;
  let edited = false;
  const createUrl = vi.fn((blob: Blob) => blob.type === 'image/webp' ? 'blob:room-test-map' : 'blob:room-test-photo');
  const revokeUrl = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = createUrl;
    static override revokeObjectURL = revokeUrl;
  });
  const fetch = vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname === '/api/rooms/join') return Response.json({
      room: { id: 1, invite_code: 'FIX123' }, departure_generation: 'a0fca9bb-8074-4187-8044-44d39310d451',
    });
    if (url.pathname === path) {
      const room = {
        ...snapshot,
        released_evidence_ids: finishRefresh ? [1, 2] : [1],
        content_stamps: {
          ...snapshot.content_stamps,
          ...(finishRefresh ? { 'evidence:2': 'new' } : {}),
          ...(edited ? { 'evidence:1': 'edited' } : {}),
        },
      };
      return Response.json({ room: url.searchParams.has('state_only') ? { ...room, game_case: undefined } : room });
    }
    if (url.pathname === asset || url.pathname === mapAsset) {
      downloads.push(url.pathname);
      return new Response('image', { headers: { 'Content-Type': url.pathname === mapAsset ? 'image/webp' : 'image/png' } });
    }
    const refs = url.searchParams.getAll('refs[]');
    if (url.pathname !== path + '/content' || refs.some(ref => ref !== 'evidence:1' && ref !== 'evidence:2' && !Object.hasOwn(campaignRecords, ref))) {
      throw new Error('Unexpected room request');
    }
    contentRequests.push(refs);
    return Response.json({ records: refs.map(ref => {
      const campaign = campaignRecords[ref as keyof typeof campaignRecords];
      if (campaign) return { kind: ref.split(':')[0], id: campaign.id, payload: campaign };
      const id = ref === 'evidence:1' ? 1 : 2;
      return { kind: 'evidence', id, payload: { id, case_id: 1, title: id === 1 ? (edited ? firstEvidence + ' (edited)' : firstEvidence) : nextEvidence,
        img_url: asset, is_initial: id === 1, evidence_type: 'image' } };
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
  expect(contentRequests).toEqual([]);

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

  finishRefresh = true;
  await act(async () => window.dispatchEvent(new Event('online')));
  expect(await screen.findByRole('button', { name: nextEvidence })).toBeVisible();
  expect(evidenceRequests()).toEqual([['evidence:1'], ['evidence:2']]);
  await waitFor(() => expect(downloads).toHaveLength(2));
  edited = true;
  await act(async () => window.dispatchEvent(new Event('online')));
  expect(await screen.findByRole('button', { name: firstEvidence + ' (edited)' })).toBeVisible();
  expect(evidenceRequests()).toEqual([['evidence:1'], ['evidence:2'], ['evidence:1']]);
  expect(downloads).toEqual(language === 'ar' ? [mapAsset, asset] : [asset, mapAsset]);
  view.unmount();
  await waitFor(() => {
    expect(revokeUrl).toHaveBeenCalledWith('blob:room-test-photo');
    expect(revokeUrl).toHaveBeenCalledWith('blob:room-test-map');
  });

  mount();
  await screen.findByRole('heading', { name: title });
  expect(evidenceRequests()).toHaveLength(3);
  expect(contentRequests.flat().filter(ref => ref === 'campaign:1')).toHaveLength(1);
  expect(fetch.mock.calls.filter(([url]) => new URL(url).pathname === path).map(([url]) => new URL(url).search))
    .toEqual(['', '?state_only=1', '?state_only=1', '']);
});
