import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { useAuth, useAuthSession } from './useAuth';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

it('holds the new session empty until the new token’s account is verified', async () => {
  const firstUser = { id: 1, username: 'first', name: 'First', email: 'first@example.test', XP: 0 };
  const secondUser = { ...firstUser, id: 2, username: 'second', name: 'Second' };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(firstUser));
  let resolveSecond!: (response: Response) => void;
  fetch.mockReturnValueOnce(new Promise<Response>(resolve => { resolveSecond = resolve; }));
  vi.stubGlobal('fetch', fetch);
  localStorage.setItem('auth_token', 'first-token');
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(({ token }) => useAuthSession(token), { wrapper, initialProps: { token: 'first-token' } });
  await waitFor(() => expect(hook.result.current.data?.id).toBe(1));
  localStorage.setItem('auth_token', 'second-token');
  hook.rerender({ token: 'second-token' });
  expect(hook.result.current.data).toBeUndefined();
  await act(async () => resolveSecond(Response.json(secondUser)));
  await waitFor(() => expect(hook.result.current.data?.id).toBe(2));
  hook.unmount();
  client.clear();
});

it('preserves tokens, prevents retries and duplicate submissions, and recovers each mode independently', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ message: 'Wait', retry_after: 2 }, { status: 429 }));
  vi.stubGlobal('fetch', fetch);
  localStorage.setItem('auth_token', 'valid');
  const client = new QueryClient({ defaultOptions: { mutations: { retry: 3 } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result, unmount } = renderHook(() => useAuth(vi.fn()), { wrapper });
  const event = { preventDefault: vi.fn() } as unknown as React.FormEvent;
  act(() => { result.current.setEmail('player@example.test'); result.current.setPassword('secret'); });
  act(() => { result.current.handleSubmit(event); result.current.handleSubmit(event); });
  await waitFor(() => expect(result.current.retryAfterSeconds).toBe(2));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem('auth_token')).toBe('valid');
  act(() => result.current.handleSubmit(event));
  expect(fetch).toHaveBeenCalledTimes(1);
  act(() => result.current.toggleAuthMode());
  expect(result.current.retryAfterSeconds).toBe(0);
  act(() => result.current.toggleAuthMode());
  expect(result.current.retryAfterSeconds).toBe(2);
  expect(result.current.email).toBe('player@example.test');
  await waitFor(() => expect(result.current.retryAfterSeconds).toBe(0), { timeout: 3500 });
  expect(fetch).toHaveBeenCalledTimes(1);
  act(() => result.current.handleSubmit(event));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  unmount();
  client.clear();
});
