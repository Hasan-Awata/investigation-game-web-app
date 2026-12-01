import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { clearAdminGrant, rememberAdminGrant } from '@/services/adminGrant';
import AdminGuard from './components/AdminGuard';
import AdminPayments from './AdminPayments';

vi.mock('@/hooks/useAuth', () => ({ useAuthSession: () => ({ data: { id: 1, is_admin: true } }) }));

const order = '01M8KRZBDFTW2FRFQW4MFGJHPM';
const date = '2026-11-29T12:45:00+00:00';
const expiresAt = () => new Date(Date.now() + 60000).toISOString();
const confirmation = 'a'.repeat(64);
const quote = {
  id: order, title: 'Synthetic case', reference: 'SYNTHETICREF0001', provider: 'sham_cash_manual',
  receiver_id: 'test-wallet', receiver_version: 'v1', amount: '10.00', current_price: '14.00', owned: false,
  issued_at: date, expires_at: date, next_before: null, history: [], next_history_before: null,
  telegram: { state: 'idle', last_attempt: null, failure: null, version: 1, actions: [] },
};
const claim = { id: 1, state: 'under_review', version: 1, submitted_number: '000123', due_at: date, overdue: false, reason: null, transfer: null };
const preview = {
  state: 'approved', owned: true, refund: '2.00', currency: 'USD', quoted_price: '10.00', current_price: '14.00',
  settlement_price: '10.00', requires_agreement: false, version: 1, finding: 'payment_accepted', confirmation,
};
const labels = (name: string) => i18n.t('adminPayments.' + name);
const calls = () => vi.mocked(fetch).mock.calls;
const posts = () => calls().filter(([, options]) => options?.method === 'POST');

beforeEach(async () => {
  await i18n.changeLanguage('en');
  localStorage.setItem('auth_token', 'fixture-token');
  rememberAdminGrant('grant', 'fixture-token', expiresAt());
});

afterEach(() => {
  clearAdminGrant();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function setup(path = '/admin/payments/' + order + '?claim=1&action=decline') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/admin" element={<AdminGuard />}>
        <Route path="payments" element={<AdminPayments />} />
        <Route path="payments/:order" element={<AdminPayments />} />
      </Route></Routes>
    </MemoryRouter>
  </QueryClientProvider>);
  return client;
}

async function fillWallet() {
  const form = await screen.findByRole('group', { name: labels('decline') });
  fireEvent.change(within(form).getByLabelText(labels('walletNumber')), { target: { value: '000123' } });
  fireEvent.change(within(form).getByLabelText(labels('walletReference')), { target: { value: quote.reference } });
  fireEvent.change(within(form).getByLabelText(labels('receivedAmount')), { target: { value: '12.00' } });
  fireEvent.change(within(form).getByLabelText(/Wallet transfer time/), { target: { value: '2026-11-29T12:28' } });
  return form;
}

it('reads a deep link without a command, previews exact access and balance, then clears stale confirmation', async () => {
  let current = claim;
  vi.stubGlobal('fetch', vi.fn(async (path: string, options?: RequestInit) => {
    if (path.endsWith('/preview')) return Response.json({ ...preview, version: current.version });
    if (path.endsWith('/decision')) {
      current = { ...claim, version: 2 };
      return Response.json({ message: 'Conflict' }, { status: 409 });
    }
    expect(options?.headers).toMatchObject({ 'X-Admin-Grant': 'grant' });
    expect(path).toContain('?claim=1');
    return Response.json({ ...quote, claims: [current] });
  }));
  setup();
  const form = await fillWallet();
  expect(posts()).toHaveLength(0);

  fireEvent.click(within(form).getByRole('button', { name: labels('preview') }));
  const confirm = await screen.findByRole('button', { name: labels('confirmDecision') });
  expect(screen.getByText('2.00 USD')).toHaveAttribute('dir', 'ltr');
  expect(screen.getByText('Permanently unlocked')).toBeInTheDocument();
  await waitFor(() => expect(confirm).toHaveFocus());
  expect(posts().map(([url]) => url)).toEqual([expect.stringMatching(/\/preview$/)]);

  fireEvent.click(confirm);
  await screen.findByText(labels('conflict'));
  await waitFor(() => expect(screen.queryByRole('button', { name: labels('confirmDecision') })).toBeNull());
  expect(JSON.parse(String(posts()[1][1]?.body))).toMatchObject({ expected_version: 1, confirmation });
  const fresh = await fillWallet();
  fireEvent.click(within(fresh).getByRole('button', { name: labels('preview') }));
  await screen.findByRole('button', { name: labels('confirmDecision') });
  expect(JSON.parse(String(posts()[2][1]?.body))).toMatchObject({ expected_version: 2 });
});

it('drops financial data and previews when the grant expires, then reloads the same Arabic deep link', async () => {
  await i18n.changeLanguage('ar');
  let current = claim;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path.endsWith('/admin/session')) return Response.json({ grant: 'renewed', expires_at: expiresAt() });
    return Response.json({ ...quote, claims: [current] });
  }));
  const client = setup('/admin/payments/' + order + '?claim=1&version=1&action=approve');
  await screen.findByRole('group', { name: labels('exactPayment') });
  expect(document.documentElement).toHaveAttribute('dir', 'rtl');
  for (const amount of screen.getAllByText('10.00 USD')) expect(amount).toHaveAttribute('dir', 'ltr');

  act(() => clearAdminGrant());
  expect(screen.queryByText(quote.title)).toBeNull();
  expect(client.getQueriesData({ queryKey: ['adminPayments'] })).toEqual([]);
  current = { ...claim, version: 2, submitted_number: '000124' };
  const pass = await screen.findByLabelText(i18n.t('pages.adminVerification.password'));
  fireEvent.change(pass, { target: { value: 'test password' } });
  fireEvent.change(screen.getByLabelText(i18n.t('pages.adminVerification.code')), { target: { value: '123456' } });
  fireEvent.submit(pass.closest('form')!);
  await screen.findByRole('heading', { name: '000124' });
  expect(screen.getByText(labels('under_review'))).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent(labels('staleTelegramLink'));
  expect(screen.queryByRole('group', { name: labels('exactPayment') })).toBeNull();
  expect(screen.queryByRole('button', { name: labels('confirmDecision') })).toBeNull();
  expect(calls().at(-1)?.[1]?.headers).toMatchObject({ 'X-Admin-Grant': 'renewed' });
  expect(posts().map(([url]) => url)).toEqual([expect.stringMatching(/\/admin\/session$/)]);
});

it('returns keyboard focus to Preview when a decision preview is cancelled', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/preview')
    ? Response.json(preview) : Response.json({ ...quote, claims: [claim] })));
  setup();
  const form = await fillWallet();
  const previewButton = within(form).getByRole('button', { name: labels('preview') });
  fireEvent.click(previewButton);
  const confirm = await screen.findByRole('button', { name: labels('confirmDecision') });
  expect(confirm).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: labels('cancel') }));
  expect(previewButton).toHaveFocus();
  expect(confirm).not.toBeInTheDocument();
  expect(posts()).toHaveLength(1);
});

it('records a partial return only after confirmation and uses the observed transfer currency', async () => {
  let remaining = '12000';
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path.endsWith('/refunds')) {
      remaining = '11000';
      return Response.json({ id: 1, remaining });
    }
    return Response.json({ ...quote, claims: [{ ...claim, state: 'declined', version: 2,
      transfer: { number: '000123', amount: '12000', currency: 'SYP', transferred_at: date,
        due: '12000', returned: remaining === '12000' ? '0' : '1000', remaining, outstanding: true } }] });
  }));
  setup('/admin/payments/' + order + '?claim=1&action=refund');
  const form = await screen.findByRole('group', { name: labels('refund') });
  fireEvent.change(within(form).getByLabelText(/Amount returned/), { target: { value: '1000' } });
  fireEvent.change(within(form).getByLabelText(labels('outgoingNumber')), { target: { value: '000231' } });
  fireEvent.click(within(form).getByRole('button', { name: labels('preview') }));
  expect(posts()).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: labels('confirmRefund') }));
  await screen.findByText('11000 SYP');
  expect(JSON.parse(String(posts()[0][1]?.body))).toMatchObject({ amount: '1000', currency: 'SYP', outgoing_number: '000231', expected_version: 2 });
});

it('opens stale refund links read-only and requires the current action to be selected', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    ...quote, claims: [{ ...claim, state: 'approved', version: 3,
      transfer: { number: '000123', amount: '12.00', currency: 'USD', transferred_at: date,
        due: '2.00', returned: '0.75', remaining: '1.25', outstanding: true } }],
  })));
  setup('/admin/payments/' + order + '?claim=1&version=2&action=refund');
  expect(await screen.findByRole('alert')).toHaveTextContent(labels('staleTelegramLink'));
  expect(screen.queryByRole('group', { name: labels('refund') })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: labels('refund') }));
  await screen.findByRole('group', { name: labels('refund') });
  expect(posts()).toHaveLength(0);
});

it('shows uncertain orders in the Telegram queue and posts a single confirmed recovery', async () => {
  const uncertain = { state: 'uncertain', last_attempt: date, failure: 'response_lost', version: 3,
    actions: ['reconcile', 'resend'] };
  let telegram = uncertain;
  vi.stubGlobal('fetch', vi.fn(async (path: string, options?: RequestInit) => {
    if (path.includes('view=telegram')) return Response.json({ next_cursor: null, items: [{
      order_id: order, claim_id: null, reference: quote.reference, title: quote.title,
      amount: '10.00', due_at: null, overdue: false, remaining: null, currency: null, telegram,
    }] });
    if (options?.method === 'POST') {
      telegram = { ...uncertain, state: 'pending', actions: [], version: 4 };
      return Response.json({ saved: true });
    }
    return Response.json({ ...quote, telegram, claims: [claim] });
  }));
  setup('/admin/payments?view=telegram');
  expect(await screen.findByText(labels('telegramState.uncertain'))).toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: /Synthetic case/ }));
  const link = await screen.findByRole('button', { name: labels('telegramAction.reconcile') });
  expect(screen.getByRole('button', { name: labels('approve') })).toBeEnabled();
  fireEvent.click(link);
  const form = screen.getByRole('group', { name: labels('telegramAction.reconcile') });
  expect(posts()).toHaveLength(0);
  fireEvent.change(within(form).getByLabelText(labels('telegramMessageId')), { target: { value: '314' } });
  fireEvent.click(within(form).getByRole('checkbox'));
  const confirm = within(form).getByRole('button', { name: labels('telegramConfirmAction') });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(await screen.findByRole('status')).toHaveTextContent(labels('telegramQueued'));
  expect(posts()).toHaveLength(1);
  expect(posts()[0][0]).toMatch(/\/telegram\/reconcile$/);
  expect(JSON.parse(String(posts()[0][1]?.body))).toEqual({ message_id: '314', confirmed: true, expected_version: 3 });
});

