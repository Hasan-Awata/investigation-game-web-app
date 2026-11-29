import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { login, logout } from './auth';
import { optional, string } from './decode';
import { request, requestBlob } from './request';
import App from '@/App';
import i18n from '@/i18n';

vi.mock('@/pages/Orders', () => ({ default: () => <div>My payment</div> }));
vi.mock('@/pages/Admin/AdminPayments', () => ({ default: () => <div>Payment review workspace</div> }));
vi.mock('@/pages/MainMenu/MainMenu', () => ({ default: () => <div>Investigation menu</div> }));
vi.mock('@/pages/Auth/Auth', () => ({ default: ({ onSuccess }: { onSuccess: (user: object) => void }) => <button onClick={async () => { const result = await login('player@example.test', 'correct'); if (result.isSuccess) onSuccess(result.value.user); }}>Sign in</button> }));
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

it('preserves the selected payment review through sign-in and requires step-up before mounting it', async () => {
  const path = '/admin/payments/synthetic?claim=7&action=decline';
  window.history.replaceState({}, '', path);
  const user = { id: 4, name: 'Operator', username: 'operator', XP: 0, email: 'operator@example.test', is_admin: true };
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/login')) return Response.json({ message: 'Login successful', user, token: 'operator-session' });
    if (url.endsWith('/admin/session')) return Response.json({ grant: 'test-grant', expires_at: new Date(Date.now() + 60000).toISOString() });
    return Response.json(user);
  });
  vi.stubGlobal('fetch', fetchMock);
  const app = render(<App />);
  fireEvent.click(screen.getByText('Sign in'));
  const password = await screen.findByLabelText(i18n.t('pages.adminVerification.password'));
  expect(screen.queryByText('Payment review workspace')).toBeNull();
  fireEvent.change(password, { target: { value: 'synthetic' } });
  fireEvent.change(screen.getByLabelText(i18n.t('pages.adminVerification.code')), { target: { value: '123456' } });
  fireEvent.submit(password.closest('form')!);
  await screen.findByText('Payment review workspace');
  expect(window.location.pathname + window.location.search).toBe(path);
  app.unmount();
  window.history.replaceState({}, '', '/');
});

it.each([['/', 'Investigation menu'], ['/orders/example', 'My payment']])('restores %s after concurrent expiry', async (path, title) => {
  window.history.replaceState({}, '', path);
  localStorage.setItem('auth_token', 'valid');
  const user = { id: 1, name: 'Player', username: 'player', XP: 0, email: 'player@example.test' };
  const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(Response.json(user)));
  vi.stubGlobal('fetch', fetchMock);
  render(<App />);
  await screen.findByText(title);
  fetchMock.mockImplementation(() => Promise.resolve(Response.json({ message: 'Missing prerequisite.' }, { status: 403 })));
  await act(async () => { expect(await request('/rooms/1/inspect', optional(value => value), { method: 'POST' })).toMatchObject({ isSuccess: false, status: 403 }); });
  expect(screen.getByText(title)).toBeInTheDocument();
  expect(localStorage.getItem('auth_token')).toBe('valid');
  fetchMock.mockImplementation(() => Promise.resolve(Response.json({ accepted: true })));
  expect(await request('/rooms/1/inspect', optional(value => value), { method: 'POST' })).toMatchObject({ isSuccess: true });
  fetchMock.mockImplementation(() => Promise.resolve(Response.json({}, { status: 401 })));
  await act(async () => { await Promise.all([request('/rooms/1', optional(string)), requestBlob('/download')]); });
  await screen.findByText('Sign in');
  expect(localStorage.getItem('auth_token')).toBeNull();
  fetchMock.mockImplementation(() => Promise.resolve(Response.json({ message: 'Login successful', user, token: 'replacement' })));
  fireEvent.click(screen.getByText('Sign in'));
  await waitFor(() => expect(screen.getByText(title)).toBeInTheDocument());
  expect(window.location.pathname).toBe(path);
  window.history.replaceState({}, '', '/');
  expect(localStorage.getItem('auth_token')).toBe('replacement');
});

it('does not revoke a replacement token on a late old-session failure or bad login', async () => {
  localStorage.setItem('auth_token', 'old');
  let finish!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise<Response>(resolve => { finish = resolve; })));
  const pending = request('/rooms/1', optional(string));
  localStorage.setItem('auth_token', 'new');
  finish(Response.json({}, { status: 401 }));
  await pending;
  expect(localStorage.getItem('auth_token')).toBe('new');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ message: 'Invalid credentials provided.' }, { status: 401 })));
  expect(await login('player@example.test', 'wrong')).toMatchObject({ isSuccess: false, errorMessage: 'Invalid credentials provided.' });
  expect(localStorage.getItem('auth_token')).toBe('new');
});

it('revokes the current server session before clearing browser authentication', async () => {
  localStorage.setItem('auth_token', 'current-session');
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ message: 'Logged out successfully' }));
  vi.stubGlobal('fetch', fetchMock);

  expect(await logout()).toMatchObject({ isSuccess: true });
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/api\/logout$/), expect.objectContaining({
    method: 'POST',
    headers: expect.objectContaining({ Authorization: 'Bearer current-session' }),
  }));
  expect(localStorage.getItem('auth_token')).toBeNull();
});

it('retains the current session when the server is unavailable for logout', async () => {
  localStorage.setItem('auth_token', 'current-session');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({}, { status: 503 })));

  expect(await logout()).toMatchObject({ isSuccess: false, status: 503 });
  expect(localStorage.getItem('auth_token')).toBe('current-session');
});
