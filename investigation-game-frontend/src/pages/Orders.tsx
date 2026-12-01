import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CaretRightIcon, DownloadSimpleIcon } from '@phosphor-icons/react';
import { fetchOrder, fetchOrders, olderHistory, openOrder, saveOrder, unwrap } from '@/services/orders';
import { requestBlob } from '@/services/request';
import { useObjectUrl } from '@/pages/Admin/hooks/useObjectUrl';
import { PaymentAction, PaymentBack, PaymentErrorNotice, PaymentPending } from './PaymentFeedback';
import ui from './PaymentWorkspace.module.css';
import styles from './Orders.module.css';

type Order = Awaited<ReturnType<typeof fetchOrder>>;
type BuyerAction = 'copy' | 'submit' | 'replace' | 'reply' | `correction:${number}`;

function Status({ state }: { state: string }) {
  const { t } = useTranslation();
  const tone = state === 'purchased' || state === 'approved' ? 'success'
    : state === 'expired' || state === 'declined' || state === 'needs_correction' ? 'caution' : 'info';
  return <span className={ui.status} data-tone={tone}>{t('purchase.' + state)}</span>;
}

function WalletQr({ order, userId }: { order: string; userId: number }) {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ['wallet-qr', userId, order], gcTime: 0, queryFn: ({ signal }) =>
    unwrap(requestBlob('/orders/' + encodeURIComponent(order) + '/qr', { signal }, type => type.startsWith('image/'))) });
  const url = useObjectUrl(query.data);
  return <div className={styles.qr}>
    {query.error ? <PaymentErrorNotice message={query.error.message} retry={() => void query.refetch()}
      retryLabel={t('purchase.retry')} pending={query.isFetching} />
      : url ? <a href={url} download="wallet-qr.png">
        <img width="160" height="160" alt="" src={url} />
        <span><DownloadSimpleIcon aria-hidden="true" />{t('purchase.qr')}</span>
      </a> : <PaymentPending label={t('purchase.loadingQr')} />}
  </div>;
}

function History({ userId }: { userId: number }) {
  const { t } = useTranslation();
  const query = useInfiniteQuery({ queryKey: ['orders', userId, 'history'], initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchOrders(pageParam, signal), getNextPageParam: page => page.next_cursor });
  const orders = query.data?.pages.flatMap(page => page.orders) ?? [];
  return <div className={styles.historyPage}>
    <h1>{t('purchase.history')}</h1>
    {query.isPending && <PaymentPending label={t('purchase.loading')} />}
    {query.error && <PaymentErrorNotice message={query.error.message} retryLabel={t('purchase.retry')} pending={query.isFetching}
      retry={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} />}
    {query.isSuccess && orders.length === 0 && <p className={ui.notice}>{t('purchase.empty')}</p>}
    {orders.length > 0 && <ul className={styles.orders}>
      {orders.map(row => <li key={row.id}><Link to={'/orders/' + row.id}>
        <bdi dir="ltr" className={ui.identifier}>{row.reference}</bdi>
        <bdi dir="ltr" className={ui.price}>{(row.quoted_usd_cents / 100).toFixed(2)} USD</bdi>
        <CaretRightIcon aria-hidden="true" />
      </Link></li>)}
    </ul>}
    {query.hasNextPage && <PaymentAction pending={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
      {t('purchase.more')}
    </PaymentAction>}
  </div>;
}

function OrderHistory({ userId, order, first }: { userId: number; order: string; first: Order }) {
  const { t, i18n } = useTranslation();
  const extra = useInfiniteQuery({
    queryKey: ['orders', userId, order, 'history', first.next_before], enabled: false,
    initialPageParam: first.next_before, queryFn: ({ pageParam, signal }) => olderHistory(order, pageParam!, signal),
    getNextPageParam: page => page.next_before,
  });
  const entries = [...first.history, ...(extra.data?.pages.flatMap(p => p.history) ?? [])];
  return <section className={styles.section}>
    <h2>{t('purchase.activity')}</h2>
    {entries.length === 0 ? <p className={styles.meta}>{t('purchase.noActivity')}</p> : <ol className={styles.activity}>
      {entries.map((entry, index) => <li key={index}>
        <strong>{t('purchase.' + entry.action, { defaultValue: entry.action })}</strong>
        <OrderTime value={entry.recorded_at} language={i18n.language} />
        {entry.player_message && <p dir="auto">{entry.player_message}</p>}
      </li>)}
    </ol>}
    {extra.error && <PaymentErrorNotice message={extra.error.message} />}
    {(extra.data ? extra.hasNextPage : first.next_before !== null) && <PaymentAction pending={extra.isFetching}
      onClick={() => void extra.fetchNextPage()}>{t(extra.error ? 'purchase.retry' : 'purchase.more')}</PaymentAction>}
  </section>;
}

function OrderTime({ value, language }: { value: string; language: string }) {
  const date = new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z');
  return <time dateTime={Number.isNaN(date.getTime()) ? undefined : date.toISOString()}>{date.toLocaleString(language)}</time>;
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
  const [feedback, setFeedback] = useState<{ action: BuyerAction; message: string; error?: boolean }>();
  const [pending, setPending] = useState<BuyerAction>();
  const actionInProgress = useRef(false);
  const additionalInput = useRef<HTMLInputElement>(null);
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
  useEffect(() => {
    if (additional) additionalInput.current?.focus();
  }, [additional]);

  function requestId(intent: string) {
    const id = intents.current.get(intent) ?? crypto.randomUUID();
    intents.current.set(intent, id);
    return id;
  }
  async function run(action: BuyerAction, job: () => Promise<string | void>) {
    if (actionInProgress.current) return;
    actionInProgress.current = true;
    setPending(action);
    setFeedback(undefined);
    try {
      const result = await job();
      if (result) setFeedback({ action, message: result });
    } catch (error) {
      setFeedback({ action, message: error instanceof Error ? error.message : t('purchase.retry'), error: true });
      void refetch();
    } finally {
      actionInProgress.current = false;
      setPending(undefined);
    }
  }
  async function save(path: string, body: object) {
    await saveOrder(order, path, body);
    await Promise.all([cache.invalidateQueries({ queryKey: ['orders', userId] }), cache.invalidateQueries({ queryKey: ['cases'] })]);
  }
  function feedbackFor(action: BuyerAction) {
    if (feedback?.action !== action) return null;
    return feedback.error ? <PaymentErrorNotice message={feedback.message} />
      : <p className={styles.success} role="status">{feedback.message}</p>;
  }

  const queryError = query.error && <PaymentErrorNotice message={query.error.message} retry={() => void refetch()}
    pending={query.isFetching} retryLabel={t('purchase.retry')} />;
  if (!data) return queryError || <PaymentPending label={t('purchase.loading')} />;

  const busy = pending !== undefined;
  return <>
    <header className={styles.orderHeader}>
      <div>
        <h1><bdi dir="ltr" className={ui.identifier}>{data.reference}</bdi></h1>
        <p className={styles.meta}>{t('purchase.expires')} <OrderTime value={data.expires_at} language={i18n.language} /></p>
      </div>
      <div className={styles.headerStatus}>
        <span role="status"><Status state={data.state} /></span>
        <bdi dir="ltr" className={ui.price}>{data.amount} {data.currency}</bdi>
      </div>
    </header>
    {queryError}
    <div className={styles.columns}>
      <div className={styles.column}>
        {data.can_pay ? <section className={styles.transfer}>
          <div className={styles.section}>
            <h2>{t('purchase.paymentDetails')}</h2>
            <p>{t('purchase.instructions')}</p>
            <div className={ui.actions}>
              <PaymentAction pending={pending === 'copy'} disabled={busy} onClick={() => void run('copy', async () => {
                try { await navigator.clipboard.writeText(data.reference); return t('purchase.copied'); }
                catch { return t('purchase.manual'); }
              })}>{t('purchase.copy')}</PaymentAction>
            </div>
            {feedbackFor('copy')}
          </div>
          <WalletQr order={order} userId={userId} />
        </section> : awaiting && <p className={ui.notice}>{t('purchase.noInstructions')}</p>}
        <section className={styles.section}>
          <h2>{t('purchase.transfers')}</h2>
          {data.claims.map(claim => {
            const action = `correction:${claim.id}` as const;
            return <div className={styles.claim} key={claim.id}>
              <div className={ui.actions}><bdi dir="ltr" className={ui.identifier}>{claim.submitted_number}</bdi><Status state={claim.state} /></div>
              {claim.state === 'under_review' && <p className={styles.meta}>{t('purchase.due')} <OrderTime value={claim.due_at} language={i18n.language} /></p>}
              {claim.reason && <p dir="auto">{claim.reason}</p>}
              {claim.state === 'needs_correction' && <form onSubmit={event => {
                event.preventDefault();
                const intent = [claim.id, claim.version, number].join(':');
                void run(action, async () => {
                  await save('claims/' + claim.id + '/corrections', { transaction_number: number, expected_version: claim.version, request_id: requestId(intent) });
                  setNumber('');
                  return t('purchase.saved');
                });
              }}>
                <label>{t('purchase.number')}<input dir="ltr" required value={number} disabled={busy} onChange={event => setNumber(event.target.value)} /></label>
                <PaymentAction type="submit" primary pending={pending === action} disabled={busy}>{t('purchase.correction')}</PaymentAction>
              </form>}
              {feedbackFor(action)}
            </div>;
          })}
          {!!data.claims.length && !additional && <PaymentAction disabled={busy} onClick={() => setAdditional(true)}>{t('purchase.additional')}</PaymentAction>}
          {(!data.claims.length || additional) && <form onSubmit={event => {
            event.preventDefault();
            void run('submit', async () => {
              await save('claims', { transaction_number: number, additional_transfer: additional });
              setNumber('');
              setAdditional(false);
              return t('purchase.saved');
            });
          }}>
            {data.state === 'expired' && <h3>{t('purchase.already')}</h3>}
            <label>{t('purchase.number')}<input ref={additionalInput} required maxLength={255} dir="ltr" inputMode="numeric"
              value={number} disabled={busy} onChange={event => setNumber(event.target.value)} /></label>
            <PaymentAction type="submit" primary pending={pending === 'submit'} disabled={busy}>{t('purchase.submit')}</PaymentAction>
          </form>}
          {feedbackFor('submit')}
          {data.can_replace && <PaymentAction pending={pending === 'replace'} disabled={busy}
            onClick={() => void run('replace', async () => navigate('/orders/' + (await openOrder(data.case_id, order)).order_id))}>
            {t('purchase.replace')}
          </PaymentAction>}
          {feedbackFor('replace')}
        </section>
      </div>
      <div className={styles.column}>
        {data.refunds.length > 0 && <section className={styles.section}>
          <h2>{t('purchase.refunds')}</h2>
          {data.refunds.map(refund => <dl className={styles.refund} key={refund.claim_id}>
            <div><dt>{t('purchase.refund')}</dt><dd><bdi dir="ltr">{refund.remaining} {refund.currency}</bdi></dd></div>
            <div><dt>{t('purchase.returned')}</dt><dd><bdi dir="ltr">{refund.returned} {refund.currency}</bdi></dd></div>
          </dl>)}
        </section>}
        <OrderHistory userId={userId} order={order} first={data} />
        <form className={styles.reply} onSubmit={event => {
          event.preventDefault();
          const intent = 'reply:' + message;
          void run('reply', async () => {
            await save('messages', { message, request_id: requestId(intent) });
            intents.current.delete(intent);
            setMessage('');
            return t('purchase.saved');
          });
        }}>
          <label>{t('purchase.message')}<textarea dir="auto" required maxLength={2000}
            value={message} disabled={busy} onChange={event => setMessage(event.target.value)} /></label>
          <PaymentAction type="submit" pending={pending === 'reply'} disabled={busy}>{t('purchase.send')}</PaymentAction>
          {feedbackFor('reply')}
        </form>
      </div>
    </div>
  </>;
}

export default function Orders({ userId }: { userId: number }) {
  const { order } = useParams();
  const { t } = useTranslation();
  return <main className={`${ui.surface} ${styles.workspace}`}>
    {order ? <nav className={styles.orderNavigation} aria-label={t('purchase.history')}>
      <PaymentBack to="/orders" label={t('purchase.history')} />
      <Link to="/">{t('purchase.home')}</Link>
    </nav> : <PaymentBack to="/" label={t('purchase.home')} />}
    {order ? <Detail key={userId + order} userId={userId} order={order} /> : <History userId={userId} />}
  </main>;
}
