import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { fetchOrder, fetchOrders, olderHistory, openOrder, saveOrder, unwrap } from '@/services/orders';
import { requestBlob } from '@/services/request';
import { useObjectUrl } from '@/pages/Admin/hooks/useObjectUrl';
import './Orders.css';

function WalletQr({ order, userId }: { order: string; userId: number }) {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ['wallet-qr', userId, order], gcTime: 0, queryFn: ({ signal }) =>
    unwrap(requestBlob('/orders/' + encodeURIComponent(order) + '/qr', { signal }, type => type.startsWith('image/'))) });
  const url = useObjectUrl(query.data);
  if (query.error) return <p role="alert">{query.error.message} <button onClick={() => void query.refetch()}>{t('purchase.retry')}</button></p>;
  return url && <a href={url} download="wallet-qr.png"><img width="160" height="160" alt="" src={url} />{t('purchase.qr')}</a>;
}

function History({ userId }: { userId: number }) {
  const { t } = useTranslation();
  const query = useInfiniteQuery({ queryKey: ['orders', userId, 'history'], initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchOrders(pageParam, signal), getNextPageParam: page => page.next_cursor });
  return <><h1>{t('purchase.history')}</h1>
    {query.isPending && <p role="status">{t('purchase.loading')}</p>}
    {query.error && <p role="alert">{query.error.message} <button onClick={() => void query.refetch()}>{t('purchase.retry')}</button></p>}
    {query.data?.pages[0].orders.length === 0 && <p>{t('purchase.empty')}</p>}
    <ul>{query.data?.pages.flatMap(page => page.orders).map(row =>
      <li key={row.id}><Link to={'/orders/' + row.id}><bdi>{row.reference}</bdi> · <bdi>{(row.quoted_usd_cents / 100).toFixed(2)} USD</bdi></Link></li>)}</ul>
    {query.hasNextPage && <button disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{t('purchase.more')}</button>}</>;
}

function OrderHistory({ userId, order, first }: { userId: number; order: string; first: Awaited<ReturnType<typeof fetchOrder>> }) {
  const { t } = useTranslation();
  const extra = useInfiniteQuery({
    queryKey: ['orders', userId, order, 'history', first.next_before], enabled: false,
    initialPageParam: first.next_before, queryFn: ({ pageParam, signal }) => olderHistory(order, pageParam!, signal),
    getNextPageParam: page => page.next_before,
  });
  const entries = [...first.history, ...(extra.data?.pages.flatMap(p => p.history) ?? [])];
  return <section><ol>{entries.map((entry, index) => <li key={index}>
    {t('purchase.' + entry.action, { defaultValue: entry.action })} {entry.player_message}
  </li>)}</ol>
    {extra.error && <p role="alert">{extra.error.message}</p>}
    {(extra.data ? extra.hasNextPage : first.next_before !== null) && <button disabled={extra.isFetching} onClick={() => void extra.fetchNextPage()}>{t('purchase.more')}</button>}
  </section>;
}

function Detail({ userId, order }: { userId: number; order: string }) {
  const { t, i18n } = useTranslation();
  const cache = useQueryClient();
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ['orders', userId, order], queryFn: ({ signal }) => fetchOrder(order, signal),
    refetchOnWindowFocus: 'always', refetchIntervalInBackground: false,
    refetchInterval: q => q.state.data?.claims.some(c => c.state === 'under_review') ? 15000 : false });
  const [number, setNumber] = useState('');
  const [message, setMessage] = useState('');
  const [additional, setAdditional] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const intents = useRef(new Map<string, string>());
  const data = query.data;
  const expires = data?.expires_at;
  const awaiting = data?.state === 'awaiting_payment';
  const { refetch } = query;
  useEffect(() => {
    if (!expires || !awaiting) return;
    const timer = window.setTimeout(() => void refetch(), Math.max(0, Date.parse(expires) - Date.now()) + 1000);
    return () => window.clearTimeout(timer);
  }, [expires, awaiting, refetch]);
  useEffect(() => {
    if (data?.owned) {
      void cache.invalidateQueries({ queryKey: ['cases'] });
      void cache.invalidateQueries({ queryKey: ['orders', userId, 'history'] });
    }
  }, [data?.owned, cache, userId]);
  const key = (intent: string) => {
    const id = intents.current.get(intent) ?? crypto.randomUUID();
    intents.current.set(intent, id);
    return id;
  };
  async function run(job: () => Promise<void>) {
    setBusy(true);
    setFeedback('');
    try { await job(); }
    catch (error) { setFeedback(error instanceof Error ? error.message : t('purchase.retry')); void query.refetch(); }
    finally { setBusy(false); }
  }
  async function save(path: string, body: object) {
    await saveOrder(order, path, body);
    await Promise.all([cache.invalidateQueries({ queryKey: ['orders', userId] }), cache.invalidateQueries({ queryKey: ['cases'] })]);
    setFeedback(t('purchase.saved'));
  }
  if (!data) return query.error ? <p role="alert">{query.error.message} <button onClick={() => void query.refetch()}>{t('purchase.retry')}</button></p> : <p>{t('purchase.loading')}</p>;
  const time = (value: string) => new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z').toLocaleString(i18n.language);
  return <><Link to="/orders">{t('purchase.history')}</Link><h1><bdi>{data.reference}</bdi></h1>
    <p role="status">{t('purchase.' + data.state)}</p><strong><bdi>{data.amount} USD</bdi></strong>
    <p>{t('purchase.expires')} · {time(data.expires_at)}</p>
    {data.can_pay ? <section><p>{t('purchase.instructions')}</p>
      <button onClick={() => void run(async () => { try { await navigator.clipboard.writeText(data.reference); setFeedback(t('purchase.copied')); }
        catch { setFeedback(t('purchase.manual')); } })}>{t('purchase.copy')}</button>
      <WalletQr order={order} userId={userId} />
    </section> : data.state === 'awaiting_payment' && <p>{t('purchase.noInstructions')}</p>}
    <fieldset disabled={busy}>
      {data.claims.map(claim => <section key={claim.id}><bdi>{claim.submitted_number}</bdi> · {t('purchase.' + claim.state)}
        {claim.state === 'under_review' && <p>{t('purchase.due')} · {time(claim.due_at)}</p>}{claim.reason && <p>{claim.reason}</p>}
        {claim.state === 'needs_correction' && <form onSubmit={e => { e.preventDefault(); const intent = [claim.id, claim.version, number].join(':');
          void run(async () => { await save('claims/' + claim.id + '/corrections', { transaction_number: number, expected_version: claim.version, request_id: key(intent) }); setNumber(''); }); }}>
          <label>{t('purchase.number')}<input dir="ltr" required value={number} onChange={e => setNumber(e.target.value)} /></label><button>{t('purchase.correction')}</button></form>}</section>)}
      {!!data.claims.length && !additional && <button onClick={() => setAdditional(true)}>{t('purchase.additional')}</button>}
      {(!data.claims.length || additional) && <form onSubmit={e => { e.preventDefault(); void run(async () => {
        await save('claims', { transaction_number: number, additional_transfer: additional }); setNumber(''); setAdditional(false); }); }}>
        {data.state === 'expired' && <h2>{t('purchase.already')}</h2>}
        <label>{t('purchase.number')}<input required maxLength={255} dir="ltr" inputMode="numeric" value={number} onChange={e => setNumber(e.target.value)} /></label>
        <button>{t('purchase.submit')}</button></form>}
      {data.can_replace && <button onClick={() => void run(async () => navigate('/orders/' + (await openOrder(data.case_id, order)).order_id))}>{t('purchase.replace')}</button>}
      {data.refunds.map(refund => <p key={refund.claim_id}>{t('purchase.refund')} · <bdi>{refund.remaining} {refund.currency}</bdi> · {t('purchase.returned')} <bdi>{refund.returned} {refund.currency}</bdi></p>)}
      <OrderHistory userId={userId} order={order} first={data} />
      <form onSubmit={e => { e.preventDefault(); const intent = 'reply:' + message; void run(async () => {
        await save('messages', { message, request_id: key(intent) }); intents.current.delete(intent); setMessage(''); }); }}>
        <label>{t('purchase.message')}<textarea required maxLength={2000} value={message} onChange={e => setMessage(e.target.value)} /></label><button>{t('purchase.send')}</button>
      </form></fieldset><p role="status">{feedback}</p></>;
}

export default function Orders({ userId }: { userId: number }) {
  const { order } = useParams();
  const { t } = useTranslation();
  return <main className="purchase-page"><Link to="/">{t('purchase.home')}</Link>
    {order ? <Detail key={userId + order} userId={userId} order={order} /> : <History userId={userId} />}</main>;
}
