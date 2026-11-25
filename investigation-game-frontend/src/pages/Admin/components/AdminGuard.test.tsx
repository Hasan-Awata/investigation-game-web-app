import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import AdminGuard from './AdminGuard';
import { requestBlob } from '@/services/request';
import { rememberAdminGrant, clearAdminGrant } from '@/services/adminGrant';
import i18n from '@/i18n';

vi.mock('@/hooks/useAuth', () => ({ useAuthSession: () => ({ data: { id: 1, is_admin: true } }) }));
afterEach(() => { vi.unstubAllGlobals(); clearAdminGrant(); localStorage.clear(); });

it('removes loaded admin content on download denial while retaining login', async () => {
  localStorage.setItem('auth_token', 'valid');
  rememberAdminGrant('fixture', 'valid', new Date(Date.now() + 60000).toISOString());
  const client = new QueryClient();
  client.setQueryData(['adminCases'], [{ id: 1 }]);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/admin']}><Routes><Route path="/admin" element={<AdminGuard />}><Route index element={<button>Edit protected case</button>} /></Route></Routes></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText('Edit protected case')).toBeInTheDocument();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ message: 'Admin access required.' }, { status: 403 })));
  await act(async () => { await requestBlob('/admin/cases/1/export'); });
  expect(screen.getByRole('alert')).toHaveTextContent('Admin access required.');
  expect(screen.queryByText('Edit protected case')).toBeNull();
  expect(client.getQueryData(['adminCases'])).toBeUndefined();
  expect(localStorage.getItem('auth_token')).toBe('valid');
});

it.each(['en', 'ar'])('unlocks the editor and preserves the draft when verification expires in %s', async locale => {
  await i18n.changeLanguage(locale);
  localStorage.setItem('auth_token', 'valid');
  const expiry = new Date(Date.now() + 60000).toISOString();
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ grant: 'fixture', expires_at: expiry }));
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/admin']}><Routes><Route path="/admin" element={<AdminGuard />}><Route index element={<input aria-label="Draft" />} /></Route></Routes></MemoryRouter></QueryClientProvider>);
  expect(screen.queryByRole('textbox', { name: 'Draft' })).not.toBeInTheDocument();
  const password = await screen.findByLabelText(i18n.t('pages.adminVerification.password'));
  fireEvent.change(password, { target: { value: 'fixture-password' } });
  fireEvent.change(screen.getByLabelText(i18n.t('pages.adminVerification.code')), { target: { value: '123456' } });
  fireEvent.submit(password.closest('form')!);
  const draft = await screen.findByRole('textbox', { name: 'Draft' });
  fireEvent.change(draft, { target: { value: 'Unsaved text' } });

  act(() => clearAdminGrant());

  expect(draft).toHaveValue('Unsaved text');
  expect(draft).not.toBeVisible();
  expect(screen.getByLabelText(i18n.t('pages.adminVerification.password'))).toBeVisible();
});
