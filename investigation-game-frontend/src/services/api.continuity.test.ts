import { expect, it, vi, afterEach } from 'vitest';
import { createRoom, joinRoom, leaveRoomBeacon, registerRoomPage, restartRoom } from './api';

const generation = 'fae11a71-38d9-4910-860f-454f237c4416';

afterEach(() => vi.unstubAllGlobals());

it.each([() => createRoom(7), () => restartRoom(7, 'OLD123')])('preserves typed purchase-required details for a denied fresh room', async start => {
  localStorage.setItem('auth_token', 'test-token');
  const forbidden = vi.fn();
  window.addEventListener('api:forbidden', forbidden);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    error: 'PURCHASE_REQUIRED', case_id: 7, message: 'Purchase this case before starting a new room.',
  }, { status: 403 })));
  try {
    expect(await start()).toMatchObject({
      isSuccess: false, status: 403, purchaseRequired: { code: 'PURCHASE_REQUIRED', caseId: 7 },
    });
    expect(forbidden).not.toHaveBeenCalled();
  } finally {
    localStorage.removeItem('auth_token');
    window.removeEventListener('api:forbidden', forbidden);
  }
});
it('labels authenticated keepalive requests as browser departure', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response());
  vi.stubGlobal('fetch', fetch);
  localStorage.setItem('auth_token', 'test-token');
  await leaveRoomBeacon(1, generation, 'test-token');
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rooms/1/leave'), expect.objectContaining({
    keepalive: true, body: JSON.stringify({ reason: 'pagehide', departure_generation: generation }),
    headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
  }));
  localStorage.removeItem('auth_token');
});

it('registers a page through the authorized join and requires its UUID in the acknowledgement', async () => {
  const room = { id: 1, invite_code: 'ABC123' };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ room, departure_generation: generation }))
    .mockResolvedValueOnce(Response.json({ room }));
  vi.stubGlobal('fetch', fetch);
  localStorage.setItem('auth_token', 'test-token');
  try {
    const signal = new AbortController().signal;
    expect(await registerRoomPage('ABC123', signal)).toMatchObject({ isSuccess: true, value: { room, departure_generation: generation } });
    expect(fetch).toHaveBeenLastCalledWith(expect.stringContaining('/rooms/join'), expect.objectContaining({
      method: 'POST', body: JSON.stringify({ invite_code: 'ABC123', register_page: true }),
      headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
    }));
    expect(await registerRoomPage('ABC123', signal)).toMatchObject({ isSuccess: false, kind: 'invalid-response' });
  } finally {
    localStorage.removeItem('auth_token');
  }
});

it('restarts using server discovery and a bounded request without tab storage', async () => {
  sessionStorage.clear();
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ room: { id: 2, invite_code: 'NEW123' } })));
  vi.stubGlobal('fetch', fetch);
  localStorage.setItem('auth_token', 'test-token');
  const result = await restartRoom(7, 'OLD123');
  expect(result.isSuccess).toBe(true);
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rooms/restart'), expect.objectContaining({
    method: 'POST', body: JSON.stringify({ case_id: 7, invite_code: 'OLD123' }),
    signal: expect.any(AbortSignal),
    headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
  }));
  localStorage.removeItem('auth_token');
});

it('bounds joins and propagates cancellation to the membership request', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ room: { id: 1 } }));
  vi.stubGlobal('fetch', fetch);
  localStorage.setItem('auth_token', 'test-token');
  const controller = new AbortController();
  try {
    await joinRoom('ABC123', controller.signal);
    const options = fetch.mock.calls[0][1] as RequestInit;
    expect(options.signal?.aborted).toBe(false);
    controller.abort();
    expect(options.signal?.aborted).toBe(true);
  } finally {
    localStorage.removeItem('auth_token');
  }
});
