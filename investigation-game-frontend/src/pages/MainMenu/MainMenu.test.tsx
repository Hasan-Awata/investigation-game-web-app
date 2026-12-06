import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useGameRoom } from '@/hooks/useGameRoom';
import i18n from '@/i18n';
import MainMenu from './MainMenu';
import fixture from '@/services/fixtures/player-contract.json';

const user = { ...fixture.discovery.user, id: 2, username: 'agent' };
const session = { id: 30, case_title: 'Unpublished case', created_at: '2026-11-24T09:00:00Z', invite_code: 'FIXTURE' };

function RoomProbe() {
  const { inviteCode } = useParams();
  const { room } = useGameRoom(inviteCode, 'fixture-token');
  return room ? <p>Resumed room {room.id}</p> : null;
}

function renderMenu(resumeResponse: (url: URL) => Response, catalogResponse: (url: URL) => Response = () => Response.json({ cases: [], user, next_cursor: null }), entry = '/') {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/cases' || /^\/api\/cases\/\d+$/.test(url.pathname)) return catalogResponse(url);
    if (url.pathname === '/api/rooms/resumable') return resumeResponse(url);
    if (url.pathname === '/api/rooms/join' || url.pathname === '/api/rooms/30') {
      return Response.json({
        room: { ...fixture.active.room, id: 30, invite_code: 'FIXTURE',
          users: fixture.active.room.users.map(member => ({ ...member, room_id: 30 })) },
        ...(url.pathname.endsWith('/join') && { departure_generation: 'fae11a71-38d9-4910-860f-454f237c4416' }),
      });
    }
    throw new Error(`Unexpected route ${url.pathname}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/" element={<MainMenu userId={user.id} />} />
          <Route path="/room/:inviteCode" element={<RoomProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

beforeEach(async () => {
  sessionStorage.clear();
  localStorage.setItem('auth_token', 'fixture-token');
  await i18n.changeLanguage('en');
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('resumes the original room through the normal join flow with empty tab storage', async () => {
  const fetchMock = renderMenu(() => Response.json({ sessions: [session], next_before_id: null }));
  const link = await screen.findByRole('link', { name: 'Continue investigation: Unpublished case' });
  expect(link).toHaveAttribute('href', '/room/FIXTURE');
  fireEvent.click(link);

  expect(await screen.findByText('Resumed room 30')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/rooms\/join$/), expect.objectContaining({
    method: 'POST', body: JSON.stringify({ invite_code: session.invite_code, register_page: true }),
  }));
});

it('hides the recovery section when discovery returns no rooms', async () => {
  renderMenu(() => Response.json({ sessions: [], next_before_id: null }));

  await screen.findByText('agent');
  expect(screen.queryByRole('heading', { name: 'Continue investigations' })).not.toBeInTheDocument();
});

it('keeps the catalog visible when discovery fails and can retry', async () => {
  let attempts = 0;
  renderMenu(
    () => ++attempts === 1 ? Response.json({}, { status: 503 }) : Response.json({ sessions: [session], next_before_id: null }),
    () => Response.json({ cases: [{ ...fixture.discovery.cases[0], title: 'Published case', tags: [] }], user, next_cursor: null }),
  );

  expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load investigations.');
  expect(await screen.findByText('Published case')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('link', { name: 'Continue investigation: Unpublished case' })).toBeVisible();
});

it('loads the next page even when the catalog is unavailable', async () => {
  renderMenu(url => {
    if (url.searchParams.get('before_id') === '30') {
      return Response.json({ sessions: [{ ...session, id: 29, case_title: 'Earlier case', invite_code: 'EARLIER' }], next_before_id: null });
    }
    return Response.json({ sessions: [session], next_before_id: 30 });
  }, () => Response.json({ message: 'Catalog unavailable.' }, { status: 503 }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Catalog unavailable.');
  fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
  expect(await screen.findByRole('link', { name: 'Continue investigation: Earlier case' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Continue investigation: Unpublished case' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
});

it('retains published cases and retries a failed subsequent catalog page', async () => {
  const row = fixture.discovery.cases[0];
  let nextAttempts = 0;
  renderMenu(
    () => Response.json({ sessions: [], next_before_id: null }),
    url => {
      if (!url.searchParams.has('cursor')) return Response.json({ cases: [row], user, next_cursor: 'next' });
      if (++nextAttempts === 1) return Response.json({ message: 'Page unavailable.' }, { status: 503 });
      return Response.json({ cases: [{ ...row, id: 2, title: 'Second case' }], user, next_cursor: null });
    },
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Page unavailable.');
  expect(screen.getByRole('button', { name: row.title })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('button', { name: 'Second case' })).toBeVisible();
  expect(screen.getByRole('button', { name: row.title })).toBeVisible();
});

it('renders the saved price of each published case from one catalog response', async () => {
  const cases = [350, 800].map((price, index) => ({
    ...fixture.discovery.cases[0], id: index + 1, title: `Priced case ${index + 1}`, price_usd_cents: price,
  }));
  renderMenu(() => Response.json({ sessions: [], next_before_id: null }),
    () => Response.json({ cases, user, next_cursor: null }));
  expect(await screen.findByText(/USD\s*3\.50/)).toBeVisible();
  expect(screen.getByText(/USD\s*8\.00/)).toBeVisible();
});

it('loads the saved USD price from a direct briefing link outside the first catalog page', async () => {
  const selected = { ...fixture.discovery.cases[0], id: 42, title: 'Linked case', price_usd_cents: 425 };
  renderMenu(() => Response.json({ sessions: [], next_before_id: null }),
    url => Response.json(url.pathname.endsWith('/42') ? { case: selected } : { cases: [], user, next_cursor: null }), '/?case=42');
  expect(await screen.findByRole('dialog')).toBeVisible();
  expect(screen.getByText(/USD\s*4\.25/)).toBeVisible();
});
