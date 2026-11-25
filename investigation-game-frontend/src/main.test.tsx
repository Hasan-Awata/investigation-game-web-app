import type { EchoOptions } from 'laravel-echo';
import { afterEach, expect, it, vi } from 'vitest';

const { echo } = vi.hoisted(() => ({ echo: vi.fn<(options: EchoOptions<'pusher'>) => void>() }));
vi.mock('laravel-echo', () => ({ default: class { constructor(options: EchoOptions<'pusher'>) { echo(options); } } }));
vi.mock('react-dom/client', () => ({ default: { createRoot: () => ({ render: vi.fn() }) } }));
vi.mock('./App.tsx', () => ({ default: () => null }));
vi.mock('./i18n', () => ({}));

afterEach(() => { vi.resetModules(); echo.mockClear(); vi.unstubAllGlobals(); localStorage.clear(); });

it('starts the application without constructing a realtime client', async () => {
  document.body.innerHTML = '<div id="root"></div>';
  await import('./main');
  expect(echo).not.toHaveBeenCalled();
});

it.each(['http', 'https'])('uses the configured Reverb %s transport', async (scheme) => {
  vi.doMock('@/config/env', () => ({ ENV: { API_BASE_URL: 'https://api.example.test', PUSHER_APP_KEY: '', REVERB_APP_KEY: 'public-key', REVERB_HOST: 'socket.example.test', REVERB_PORT: 443, REVERB_SCHEME: scheme } }));
  const { createRoomEcho } = await import('./pages/GameRoom/hooks/createRoomEcho');
  createRoomEcho('test-token', new AbortController().signal);
  expect(echo).toHaveBeenCalledWith(expect.objectContaining({ broadcaster: 'reverb', forceTLS: scheme === 'https' }));
});

it('aborts channel authorization when the room connection is retired', async () => {
  localStorage.setItem('auth_token', 'test-token');
  const controller = new AbortController();
  const request = vi.fn<typeof fetch>((_url, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
  }));
  vi.stubGlobal('fetch', request);
  const { createRoomEcho } = await import('./pages/GameRoom/hooks/createRoomEcho');
  createRoomEcho('test-token', controller.signal);
  const options = echo.mock.calls[0][0];
  const channel = { name: 'private-room.fixture' } as Parameters<NonNullable<typeof options.authorizer>>[0];
  const callback = vi.fn();
  options.authorizer?.(channel, { authTransport: 'ajax', authEndpoint: options.authEndpoint! }).authorize('1.2', callback);
  expect(request).toHaveBeenCalledWith(expect.stringMatching(/\/api\/broadcasting\/auth$/), expect.objectContaining({
    signal: controller.signal,
    headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
  }));
  controller.abort();
  await vi.waitFor(() => expect(callback).toHaveBeenCalledWith(expect.any(Error), null));
});
