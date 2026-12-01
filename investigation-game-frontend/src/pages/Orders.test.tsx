import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import Orders from './Orders';

beforeEach(async () => { localStorage.setItem('auth_token', 'fixture'); await i18n.changeLanguage('en'); });
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

function page(url: string) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={[url]}>
    <Routes><Route path="/orders/:order?" element={<Orders userId={5} />} /></Routes>
  </MemoryRouter></QueryClientProvider>);
}

it('loads another page of personal orders without dropping the previous page', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ orders: [{ id: 'A', reference: 'First', quoted_usd_cents: 350 }], next_cursor: 'next' }))
    .mockResolvedValueOnce(Response.json({ orders: [{ id: 'B', reference: 'Second', quoted_usd_cents: 800 }], next_cursor: null }));
  vi.stubGlobal('fetch', fetcher);
  page('/orders');
  fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
  expect(await screen.findByText('Second')).toBeVisible();
  expect(screen.getByText('First')).toBeVisible();
  expect(fetcher.mock.calls[1][0]).toContain('cursor=next');
});

it('retains proof after an ambiguous response and retries against the original expired order', async () => {
  const original = { id: 'A', case_id: 1, amount: '3.50', currency: 'USD', reference: 'Original', state: 'expired',
    expires_at: '2026-01-01T00:30:00Z', owned: false, claims: [], history: [], next_before: null, refunds: [], can_pay: false, can_replace: false };
  let submissions = 0;
  let failFirstSubmission!: (response: Response) => void;
  const firstSubmission = new Promise<Response>(resolve => { failFirstSubmission = resolve; });
  const fetcher = vi.fn(async (_url: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      submissions++;
      expect(JSON.parse(String(options.body))).toEqual({ transaction_number: '001', additional_transfer: false });
      return submissions === 1 ? firstSubmission : Response.json({ saved: true });
    }
    return Response.json(original);
  });
  vi.stubGlobal('fetch', fetcher);
  page('/orders/A');
  const input = await screen.findByLabelText('Transaction number');
  fireEvent.change(input, { target: { value: '001' } });
  const submit = screen.getByRole('button', { name: 'Submit proof' });
  fireEvent.click(submit);
  expect(submit).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByRole('button', { name: 'Send reply' })).toHaveAttribute('aria-busy', 'false');
  failFirstSubmission(Response.json({ message: 'Connection lost' }, { status: 503 }));
  await screen.findByText('Connection lost');
  expect(submit).toBeEnabled();
  expect(input).toHaveValue('001');
  fireEvent.click(screen.getByText('Submit proof'));
  await waitFor(() => expect(input).toHaveValue(''));
  expect(submissions).toBe(2);
});

it('downloads the quoted QR and offers manual copying when clipboard access fails', async () => {
  const src = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:wallet');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) } });
  const order = { id: 'A', case_id: 1, amount: '8.00', currency: 'USD', reference: 'OFFER-A', state: 'awaiting_payment',
    expires_at: new Date(Date.now() + 1800000).toISOString(), owned: false, claims: [], history: [], next_before: null,
    refunds: [], can_pay: true, can_replace: false };
  const fetcher = vi.fn(async (url: string) => url.endsWith('/qr') ? new Response(new Blob(['qr'], { type: 'image/png' }),
    { headers: { 'Content-Type': 'image/png' } }) : Response.json(order));
  vi.stubGlobal('fetch', fetcher);
  try {
    const { unmount } = page('/orders/A');
    expect(await screen.findByRole('link', { name: 'Download wallet QR' })).toHaveAttribute('href', 'blob:wallet');
    fireEvent.click(screen.getByText('Copy reference'));
    expect(await screen.findByText('Select the reference and copy it manually.')).toBeVisible();
    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:wallet');
  } finally { src.mockRestore(); revoke.mockRestore(); }
});

it('retries an unavailable wallet QR on the original order without creating or paying again', async () => {
  const original = { id: 'A', case_id: 1, amount: '3.50', reference: 'Original', currency: 'USD', state: 'awaiting_payment',
    expires_at: new Date(Date.now() + 1800000).toISOString(), can_pay: true, can_replace: false, owned: false,
    claims: [], history: [], next_before: null, refunds: [] };
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:wallet');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const requests = vi.fn(async (url: string) => url.endsWith('/qr')
    ? Response.json({ message: 'Wallet QR unavailable.' }, { status: 503 })
    : Response.json(original));
  vi.stubGlobal('fetch', requests);
  try {
    const { unmount } = page('/orders/A');
    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent('Wallet QR unavailable.');
    expect(screen.queryByRole('link', { name: 'Download wallet QR' })).toBeNull();
    requests.mockResolvedValueOnce(new Response(new Blob(['qr'], { type: 'image/png' }),
      { headers: { 'Content-Type': 'image/png' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('link', { name: 'Download wallet QR' })).toHaveAttribute('href', 'blob:wallet');
    expect(requests.mock.calls.filter(([url]) => url.endsWith('/qr'))).toHaveLength(2);
    expect(requests.mock.calls.every(([url]) => /\/orders\/A(?:\/qr)?$/.test(url))).toBe(true);
    unmount();
  } finally {
    createUrl.mockRestore();
    revoke.mockRestore();
  }
});

it('polls under-review claims only while visible and stops after unmount', async () => {
  const order = { id: 'A', case_id: 1, amount: '3.50', currency: 'USD', reference: 'Pending', state: 'under_review',
    expires_at: '2026-01-01T00:30:00Z', can_pay: false, can_replace: false, owned: false,
    claims: [{ id: 2, state: 'under_review', submitted_number: '001', version: 1, due_at: '2026-01-01 02:00:00', reason: null }],
    refunds: [], history: [], next_before: null };
  const fetcher = vi.fn(async () => Response.json(order));
  vi.stubGlobal('fetch', fetcher);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    focusManager.setFocused(true);
    const { unmount } = page('/orders/A');
    await screen.findByText('Pending');
    const initial = fetcher.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(fetcher.mock.calls.length).toBeGreaterThan(initial);
    act(() => focusManager.setFocused(false));
    const hidden = fetcher.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(fetcher).toHaveBeenCalledTimes(hidden);
    unmount();
    focusManager.setFocused(true);
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(fetcher).toHaveBeenCalledTimes(hidden);
  } finally { focusManager.setFocused(undefined); vi.useRealTimers(); }
});
