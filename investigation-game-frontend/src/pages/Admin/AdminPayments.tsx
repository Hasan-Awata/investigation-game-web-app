import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  decidePayment, PaymentError, previewPayment, readPayment, readPaymentQueue, recordReturn, recoverTelegram, replyToBuyer,
  type PaymentClaim, type PaymentOrder, type PaymentPreview, type PaymentView, type RefundRecord, type ReviewEvidence,
  type TelegramDeliveryStatus, type TelegramRecoveryAction,
} from '@/services/adminPayments';
import { PaymentAction, PaymentBack, PaymentErrorNotice, PaymentPending } from '../PaymentFeedback';
import ui from '../PaymentWorkspace.module.css';
import dashboard from './AdminDashboard.module.css';
import styles from './AdminPayments.module.css';

const views: PaymentView[] = ['pending', 'refunds', 'settled', 'telegram'];
const queryKey = ['adminPayments'];

function useLabels() {
  const { t, i18n } = useTranslation();
  const format = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  return {
    label: (key: string) => t('adminPayments.' + key),
    time: (value: string) => <time dateTime={value}>{format.format(new Date(value))}</time>,
  };
}

function Money({ amount, currency = 'USD', price }: { amount: string | null; currency?: string; price?: boolean }) {
  const { label } = useLabels();
  return amount === null ? label('none') : <bdi dir="ltr" className={price ? ui.price : ui.identifier}>{amount} {currency}</bdi>;
}

function Facts({ fields }: { fields: [string, ReactNode][] }) {
  return <dl className={styles.facts}>{fields.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

function Feedback({ error, retry, pending }: { error: Error; retry?: () => void; pending?: boolean }) {
  const { label } = useLabels();
  return <PaymentErrorNotice message={error instanceof PaymentError && error.status === 409 ? label('conflict') : error.message}
    retry={retry} retryLabel={label('retry')} pending={pending} />;
}

function Queue() {
  const { label, time } = useLabels();
  const [params, setParams] = useSearchParams();
  const view = views.find(item => item === params.get('view')) ?? 'pending';
  const query = useInfiniteQuery({
    queryKey: [...queryKey, view], gcTime: 0, initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => readPaymentQueue(view, pageParam, signal),
    getNextPageParam: page => page.next_cursor,
  });
  const rows = [...new Map(query.data?.pages.flatMap(page => page.items)
    .map(item => [item.claim_id ?? item.order_id, item])).values()];

  return <>
    <PaymentBack to="/admin" label={label('dashboard')} />
    <h1>{label('title')}</h1>
    <nav className={ui.actions} aria-label={label('title')}>
      {views.map(item => <PaymentAction type="button" key={item} aria-pressed={view === item}
        onClick={() => setParams(item === 'pending' ? {} : { view: item })}>{label(item)}</PaymentAction>)}
    </nav>
    {query.isPending && <PaymentPending label={label('loading')} />}
    {query.error && <Feedback error={query.error} pending={query.isFetching} retry={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} />}
    {query.isSuccess && rows.length === 0 && <p className={ui.notice}>{label('empty')}</p>}
    {rows.length > 0 && <ul className={styles.queue}>{rows.map(item => {
      const detail = new URLSearchParams();
      if (item.claim_id !== null) detail.set('claim', String(item.claim_id));
      if (view === 'refunds') detail.set('action', 'refund');

      return <li key={item.claim_id ?? item.order_id}>
        <Link to={item.order_id + (detail.size ? '?' + detail : '')}><span dir="auto">{item.title}</span><bdi dir="ltr" className={ui.identifier}>{item.reference}</bdi></Link>
        <Money amount={item.remaining ?? item.amount} currency={item.currency ?? 'USD'} price={item.remaining === null} />
        {view === 'pending' && item.due_at && <span className={item.overdue ? styles.caution : styles.metadata}>{label(item.overdue ? 'overdue' : 'deadline')} {time(item.due_at)}</span>}
        {view === 'telegram' && <div>
          <span className={ui.status} data-tone={item.telegram.failure ? 'caution' : 'info'}>
            {label('telegramState.' + item.telegram.state)}
          </span>
          {item.telegram.failure && <div>{label('telegramFailure.' + item.telegram.failure)}</div>}
          {item.telegram.last_attempt && <div>{label('telegramLastAttempt')} {time(item.telegram.last_attempt)}</div>}
          {item.telegram.actions.length > 0 && <div>
            {item.telegram.actions.map(action => label('telegramAction.' + action)).join(' · ')}
          </div>}
        </div>}
      </li>;
    })}</ul>}
    {query.hasNextPage && <PaymentAction type="button" disabled={query.isFetching} pending={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{label('more')}</PaymentAction>}
  </>;
}

type Refresh = (conflict?: boolean) => Promise<void>;

function useCommand(refresh: Refresh) {
  const cache = useQueryClient();
  const [operation, setOperation] = useState<'preview' | 'submit'>();
  const [error, setError] = useState<Error | null>(null);
  const pending = useRef(false);
  const keys = useRef(new Map<string, string>());
  const requestId = (intent: object) => {
    const signature = JSON.stringify(intent);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    return key;
  };
  async function run(operation: 'preview' | 'submit', job: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setOperation(operation);
    setError(null);
    try {
      await job();
    } catch (exception) {
      const failure = exception instanceof Error ? exception : new Error(String(exception));
      if (failure instanceof PaymentError && failure.status === 409) await refresh(true);
      else setError(failure);
    } finally {
      pending.current = false;
      setOperation(undefined);
    }
  }
  async function committed() {
    await Promise.all([
      refresh(),
      cache.invalidateQueries({ queryKey: ['orders'] }),
      cache.invalidateQueries({ queryKey: ['cases'] }),
    ]);
  }

  return { busy: operation !== undefined, operation, error, run, requestId, committed, forgetRequest: (intent: object) => keys.current.delete(JSON.stringify(intent)) };
}

function DecisionForm({ order, claim, mode, refresh, disabled }: {
  order: PaymentOrder; claim: PaymentClaim; mode: 'approve' | 'decline'; refresh: Refresh; disabled: boolean;
}) {
  const { label, time } = useLabels();
  const command = useCommand(refresh);
  const [method, setMethod] = useState<'settle' | 'needs_correction'>('settle');
  const [review, setReview] = useState<{ evidence: ReviewEvidence; outcome: PaymentPreview }>();
  const [agreement, setAgreement] = useState(false);
  const [badTime, setBadTime] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  const [showResult, setShowResult] = useState(false);
  const correction = mode === 'decline' && method === 'needs_correction';
  const exact = mode === 'approve';
  const previewButton = useRef<HTMLButtonElement>(null);
  const focusedReview = useRef<typeof review>(undefined);
  useEffect(() => {
    if (!review || review.outcome.requires_agreement || command.busy || disabled || focusedReview.current === review) return;
    confirm.current?.focus();
    focusedReview.current = review;
  }, [command.busy, disabled, review]);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(name) ?? '').trim();
    setBadTime(false);
    setShowResult(false);
    setReview(undefined);
    const message = get('message');
    let evidence: ReviewEvidence;
    if (correction) {
      evidence = { action: 'needs_correction', expected_version: claim.version, message };
    } else {
      const date = new Date(get('transferred_at'));
      if (!Number.isFinite(date.getTime())) {
        setBadTime(true);
        return;
      }
      evidence = {
        action: mode, expected_version: claim.version,
        observed: {
          provider: order.provider, receiver_id: get('wallet'), number: get('number'),
          amount: exact ? order.amount : get('amount'), currency: exact ? 'USD' : get('currency').toUpperCase(),
          reference: get('reference') || null, disputed: get('disputed') === 'on',
          transferred_at: date.toISOString().replace('.000Z', '+00:00'),
        },
        ...(message && { message }),
      };
      if (agreement) {
        const [whole, fraction = ''] = get('agreed').split('.');
        evidence.agreed_usd_cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
        evidence.agreement_reason = get('agreement_reason');
      }
    }
    await command.run('preview', async () => {
      const outcome = await previewPayment(order.id, claim.id, evidence);
      setReview({ evidence, outcome });
      setAgreement(outcome.requires_agreement || agreement);
    });
  }

  async function save() {
    if (!review || review.outcome.requires_agreement || disabled) return;
    await command.run('submit', async () => {
      try {
        await decidePayment(order.id, claim.id, review.evidence, review.outcome.confirmation, command.requestId(review));
      } catch (exception) {
        if (exception instanceof PaymentError && exception.status === 409) setReview(undefined);
        throw exception;
      }
      setReview(undefined);
      setShowResult(true);
      await command.committed();
    });
  }

  return <>
    <form onSubmit={event => void check(event)} onChange={() => { setReview(undefined); setShowResult(false); }}>
      <fieldset disabled={disabled || command.busy} className={styles.form}>
        <legend>{label(exact ? 'exactPayment' : 'decline')}</legend>
        {!exact && <label>{label('reviewAction')} <select className={dashboard['admin-input']} value={method} onChange={event => {
          setMethod(event.target.value === 'needs_correction' ? 'needs_correction' : 'settle');
          setAgreement(false);
        }}>
          <option value="settle">{label('mismatch')}</option>
          <option value="needs_correction">{label('correction')}</option>
        </select></label>}
        {!correction && <>
          <label>{label('wallet')} <input className={dashboard['admin-input']} name="wallet" dir="ltr" required defaultValue={order.receiver_id} maxLength={64} /></label>
          <label>{label('walletNumber')} <input className={dashboard['admin-input']} name="number" dir="ltr" inputMode="numeric" required maxLength={255} /></label>
          <label>{label('walletReference')} <input className={dashboard['admin-input']} name="reference" dir="ltr" maxLength={255} required={exact} /></label>
          <label>{label('transferTime')} <bdi dir="ltr">{timezone}</bdi>
            <input className={dashboard['admin-input']} name="transferred_at" dir="ltr" type="datetime-local" step="1" required />
          </label>
          {exact && <label className={styles.check}><input type="checkbox" required />
            <span>{label('verifyExact')} <Money amount={order.amount} price /></span>
          </label>}
          {!exact && <>
            <label>{label('receivedAmount')} <input className={dashboard['admin-input']} name="amount" dir="ltr" inputMode="decimal" pattern="[0-9]{1,12}(\.[0-9]{1,4})?" required /></label>
            <label>{label('currency')} <input className={dashboard['admin-input']} name="currency" dir="ltr" maxLength={3} pattern="[A-Za-z]{3}" required defaultValue="USD" /></label>
            <label className={styles.check}><input name="disputed" type="checkbox" />{label('disputed')}</label>
          </>}
          {agreement && <>
            <label>{label('agreedPrice')} <input className={dashboard['admin-input']} name="agreed" dir="ltr" inputMode="decimal" pattern="[0-9]{1,8}(\.[0-9]{1,2})?" required /></label>
            <label>{label('agreementReason')} <textarea dir="auto" className={dashboard['admin-textarea']} name="agreement_reason" maxLength={500} required /></label>
          </>}
        </>}
        <label>{label('playerMessage')} <textarea dir="auto" className={dashboard['admin-textarea']} name="message" maxLength={500} required={correction} /></label>
        <PaymentAction ref={previewButton} type="submit" primary pending={command.operation === 'preview'}>{label('preview')}</PaymentAction>
      </fieldset>
    </form>
    {badTime && <PaymentErrorNotice message={label('invalidTime')} />}
    {command.error && <Feedback error={command.error} />}
    {showResult && <p role="status" className={styles.success}>{label('saved')}</p>}
    {review && <section className={styles.preview} aria-label={label('preview')}>
      <h3>{label(review.outcome.finding)}</h3>
      <div className={styles.comparison}>
        <div>
          <h4>{label('expected')}</h4>
          <Facts fields={[
            [label('quote'), <Money amount={review.outcome.quoted_price} price />],
            [label('currentPrice'), <Money amount={review.outcome.current_price} price />],
            [label('wallet'), <bdi dir="ltr">{order.receiver_id}</bdi>],
            [label('walletNumber'), <bdi dir="ltr">{claim.submitted_number}</bdi>],
            [label('walletReference'), <bdi dir="ltr">{order.reference}</bdi>],
            [label('expiry'), time(order.expires_at)],
          ]} />
        </div>
        {review.evidence.action !== 'needs_correction' && <div>
          <h4>{label('observed')}</h4>
          <Facts fields={[
            [label('receivedAmount'), <Money amount={review.evidence.observed.amount} currency={review.evidence.observed.currency} />],
            [label('wallet'), <bdi dir="ltr">{review.evidence.observed.receiver_id}</bdi>],
            [label('walletNumber'), <bdi dir="ltr">{review.evidence.observed.number}</bdi>],
            [label('walletReference'), <bdi dir="ltr">{review.evidence.observed.reference ?? label('none')}</bdi>],
            [label('transferTime'), time(review.evidence.observed.transferred_at)],
          ]} />
        </div>}
      </div>
      {review.outcome.requires_agreement ? <p role="status">{label('agreementRequired')}</p> : <>
        <Facts fields={[
          [label('ownership'), label(review.outcome.owned ? 'allowed' : 'locked')],
          [label('settlementPrice'), <Money amount={review.outcome.settlement_price} price />],
          [label('refundOwed'), <Money amount={review.outcome.refund} currency={review.outcome.currency ?? 'USD'} />],
        ]} />
        <div className={ui.actions}>
          <PaymentAction ref={confirm} primary pending={command.operation === 'submit'} disabled={disabled || command.busy} onClick={() => void save()}>{label('confirmDecision')}</PaymentAction>
          <PaymentAction type="button" disabled={command.busy} onClick={() => { setReview(undefined); previewButton.current?.focus(); }}>{label('cancel')}</PaymentAction>
        </div>
      </>}
    </section>}
  </>;
}

function RefundForm({ order, claim, refresh, disabled }: {
  order: PaymentOrder; claim: PaymentClaim; refresh: Refresh; disabled: boolean;
}) {
  const { label } = useLabels();
  const command = useCommand(refresh);
  const [record, setRecord] = useState<RefundRecord>();
  const confirm = useRef<HTMLButtonElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (record) confirm.current?.focus();
  }, [record]);
  const transfer = claim.transfer;
  if (!transfer?.outstanding) return null;

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amount = String(form.get('amount'));
    const outgoing_number = String(form.get('number'));
    if (!transfer) return;
    const draft = { amount, currency: transfer.currency, outgoing_number, expected_version: claim.version };
    setRecord({ ...draft, idempotency_key: command.requestId(draft) });
  }

  async function save() {
    if (!record || disabled) return;
    await command.run('submit', async () => {
      try { await recordReturn(order.id, claim.id, record); }
      catch (exception) {
        if (exception instanceof PaymentError && exception.status === 409) setRecord(undefined);
        throw exception;
      }
      setRecord(undefined);
      await command.committed();
    });
  }

  return <>
    <form onSubmit={prepare} onChange={() => setRecord(undefined)}>
      <fieldset disabled={disabled || command.busy} className={styles.form}>
        <legend>{label('refund')}</legend>
        <p>{label('refundInstructions')}</p>
        <label>{label('refundAmount')} <bdi dir="ltr">{transfer.currency}</bdi>
          <input className={dashboard['admin-input']} name="amount" dir="ltr" inputMode="decimal" required pattern="[0-9]{1,12}(\.[0-9]{1,4})?" />
        </label>
        <label>{label('outgoingNumber')} <input className={dashboard['admin-input']} name="number" dir="ltr" inputMode="numeric" maxLength={255} required /></label>
        <PaymentAction ref={previewButton} type="submit" primary pending={command.operation === 'preview'}>{label('preview')}</PaymentAction>
      </fieldset>
    </form>
    {command.error && <Feedback error={command.error} />}
    {record && <section className={styles.preview} aria-label={label('confirmRefund')}>
      <Facts fields={[
        [label('refundAmount'), <Money amount={record.amount} currency={record.currency} />],
        [label('outgoingNumber'), <bdi dir="ltr">{record.outgoing_number}</bdi>],
      ]} />
      <div className={ui.actions}>
        <PaymentAction ref={confirm} primary pending={command.operation === 'submit'} disabled={disabled || command.busy} onClick={() => void save()}>{label('confirmRefund')}</PaymentAction>
        <PaymentAction type="button" disabled={command.busy} onClick={() => { setRecord(undefined); previewButton.current?.focus(); }}>{label('cancel')}</PaymentAction>
      </div>
    </section>}
  </>;
}

function Reply({ order, refresh, disabled }: { order: string; refresh: Refresh; disabled: boolean }) {
  const { label } = useLabels();
  const command = useCommand(refresh);
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState('');

  return <section className={styles.section} aria-label={label('reply')}>
    <form onSubmit={event => {
      event.preventDefault();
      if (!message.trim()) return;
      void command.run('submit', async () => {
        await replyToBuyer(order, message, command.requestId({ message }));
        command.forgetRequest({ message });
        setMessage('');
        setSent(true);
        await command.committed();
      });
    }}>
      <fieldset disabled={disabled || command.busy} className={styles.form}>
        <legend>{label('reply')}</legend>
        <label>{label('playerMessage')} <textarea dir="auto" className={dashboard['admin-textarea']} value={message} onChange={event => { setMessage(event.target.value); setSent(false); }}
          maxLength={2000} required /></label>
        <PaymentAction type="submit" pending={command.busy}>{label('sendReply')}</PaymentAction>
      </fieldset>
    </form>
    {sent && <p role="status" className={styles.success}>{label('saved')}</p>}
    {command.error && <Feedback error={command.error} />}
  </section>;
}

function TelegramRecovery({ order, delivery, refresh, disabled }: {
  order: string; delivery: TelegramDeliveryStatus; refresh: Refresh; disabled: boolean;
}) {
  const { label, time } = useLabels();
  const command = useCommand(refresh);
  const [selection, setSelection] = useState<{ action: TelegramRecoveryAction; version: number } | null>(null);
  const [saved, setSaved] = useState(false);
  const action = selection?.version === delivery.version && delivery.actions.includes(selection.action) ? selection.action : null;
  const fields: [string, ReactNode][] = [[label('telegramStatus'), label('telegramState.' + delivery.state)]];
  if (delivery.last_attempt) fields.push([label('telegramLastAttempt'), time(delivery.last_attempt)]);
  if (delivery.failure) fields.push([label('telegramReason'), label('telegramFailure.' + delivery.failure)]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || disabled) return;
    const message = String(new FormData(event.currentTarget).get('message_id') ?? '');
    void command.run('submit', async () => {
      await recoverTelegram(order, action, delivery.version, message);
      setSelection(null);
      setSaved(true);
      await refresh();
    });
  }

  return <section className={styles.section} aria-labelledby="telegram-delivery">
    <h2 id="telegram-delivery">{label('telegram')}</h2>
    <Facts fields={fields} />
    {delivery.actions.length > 0 && <div className={ui.actions}>
      {delivery.actions.map(item => <PaymentAction key={item} type="button" aria-pressed={item === action}
        disabled={disabled || command.busy} onClick={() => { setSelection({ action: item, version: delivery.version }); setSaved(false); }}>
        {label('telegramAction.' + item)}
      </PaymentAction>)}
    </div>}
    {action && <form key={action} onSubmit={submit}>
      <fieldset className={styles.form} disabled={disabled || command.busy}>
        <legend>{label('telegramAction.' + action)}</legend>
        {action === 'reconcile' && <label>{label('telegramMessageId')}
          <input className={dashboard['admin-input']} name="message_id" dir="ltr" inputMode="numeric" required pattern="[1-9][0-9]{0,9}" />
        </label>}
        {action !== 'retry' && <label className={styles.check}>
          <input type="checkbox" required /> {label('telegramConfirm.' + action)}
        </label>}
        <div className={ui.actions}>
          <PaymentAction type="submit" primary pending={command.busy}>{label('telegramConfirmAction')}</PaymentAction>
          <PaymentAction type="button" onClick={() => setSelection(null)}>{label('cancel')}</PaymentAction>
        </div>
      </fieldset>
    </form>}
    {saved && <p role="status" className={styles.success}>{label('telegramQueued')}</p>}
    {command.error && <Feedback error={command.error} />}
  </section>;
}

function SelectedClaim({ order, claim, mode, setMode, refresh, disabled }: {
  order: PaymentOrder; claim: PaymentClaim; mode: string | null; setMode: (action: string) => void; refresh: Refresh; disabled: boolean;
}) {
  const { label, time } = useLabels();
  const transfer = claim.transfer;
  return <section className={styles.claim}>
    <div className={ui.actions}>
      <h3><bdi dir="ltr" className={ui.identifier}>{claim.submitted_number}</bdi></h3>
      <span className={ui.status} data-tone={claim.state === 'approved' ? 'success'
        : claim.state === 'declined' || claim.state === 'needs_correction' ? 'caution' : 'info'}>{label(claim.state)}</span>
    </div>
    <p className={claim.overdue ? styles.caution : styles.metadata}>{label(claim.overdue ? 'overdue' : 'deadline')} {time(claim.due_at)}</p>
    {claim.reason && <p dir="auto">{claim.reason}</p>}
    {transfer && <Facts fields={[
      [label('receivedAmount'), <Money amount={transfer.amount} currency={transfer.currency} />],
      [label('walletNumber'), <bdi dir="ltr">{transfer.number}</bdi>],
      [label('transferTime'), time(transfer.transferred_at)],
      [label('refundOwed'), <Money amount={transfer.due} currency={transfer.currency} />],
      [label('refunded'), <Money amount={transfer.returned} currency={transfer.currency} />],
      [label('remaining'), <Money amount={transfer.remaining} currency={transfer.currency} />],
    ]} />}
    {claim.state === 'under_review' && <div className={ui.actions}>
      <PaymentAction type="button" aria-pressed={mode === 'approve'} onClick={() => setMode('approve')}>{label('approve')}</PaymentAction>
      <PaymentAction type="button" aria-pressed={mode === 'decline'} onClick={() => setMode('decline')}>{label('decline')}</PaymentAction>
    </div>}
    {claim.state === 'under_review' && (mode === 'approve' || mode === 'decline') &&
      <DecisionForm key={claim.version + mode} order={order} claim={claim} mode={mode} refresh={refresh} disabled={disabled} />}
    {transfer?.outstanding && (mode === 'refund'
      ? <RefundForm key={transfer.remaining} order={order} claim={claim} refresh={refresh} disabled={disabled} />
      : <PaymentAction type="button" onClick={() => setMode('refund')}>{label('refund')}</PaymentAction>)}
  </section>;
}

function Detail({ orderId }: { orderId: string }) {
  const { label, time } = useLabels();
  const cache = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [conflict, setConflict] = useState(false);
  const selected = params.get('claim');
  const before = params.get('before');
  const beforeHistory = params.get('before_history');
  const requestedMode = params.get('action');
  const expectedVersion = params.get('version');
  const query = useQuery({
    queryKey: [...queryKey, 'detail', orderId, selected, before, beforeHistory],
    gcTime: 0, retry: false, refetchOnWindowFocus: true,
    queryFn: ({ signal }) => {
      const filters = new URLSearchParams();
      if (selected) filters.set('claim', selected);
      if (before) filters.set('before', before);
      if (beforeHistory) filters.set('before_history', beforeHistory);
      return readPayment(orderId, filters, signal);
    },
  });

  const refresh: Refresh = async (conflicted = false) => {
    setConflict(conflicted);
    if (conflicted && expectedVersion !== null) updateParam('action', null);
    await cache.invalidateQueries({ queryKey });
  };
  function updateParam(name: string, value: string | number | null) {
    const next = new URLSearchParams(params);
    if (name === 'claim') next.delete('action');
    if (name === 'claim' || name === 'action') next.delete('version');
    if (value === null) next.delete(name);
    else next.set(name, String(value));
    setParams(next);
  }

  const order = query.data;
  const claim = order?.claims.find(item => String(item.id) === selected) ?? order?.claims[0];
  const staleLink = !!claim && expectedVersion !== null &&
    (selected !== String(claim.id) || expectedVersion !== String(claim.version));
  const mode = staleLink ? null : requestedMode;

  return <>
    <PaymentBack to="/admin/payments" label={label('title')} />
    {query.isPending && <PaymentPending label={label('loading')} />}
    {query.error && <Feedback error={query.error} pending={query.isFetching} retry={() => void query.refetch()} />}
    {conflict && <PaymentErrorNotice message={label('conflict')} />}
    {order && <>
      <header className={styles.orderHeader}>
        <h1 dir="auto">{order.title}</h1>
        <bdi dir="ltr" className={ui.identifier}>{order.reference}</bdi>
        <Facts fields={[
          [label('quote'), <Money amount={order.amount} price />],
          [label('currentPrice'), <Money amount={order.current_price} price />],
          [label('wallet'), <bdi dir="ltr">{order.receiver_id} · {order.receiver_version}</bdi>],
          [label('expiry'), time(order.expires_at)],
          [label('ownership'), label(order.owned ? 'allowed' : 'locked')],
        ]} />
      </header>
      <div className={styles.detailColumns}>
        <section className={styles.section}>
          <h2>{label('claims')}</h2>
          {staleLink && <PaymentErrorNotice message={label('staleTelegramLink')} />}
          {claim ? <>
            <label className={styles.claimSelect}>{label('selectedClaim')} <select className={dashboard['admin-input']} value={claim.id} onChange={event => updateParam('claim', event.target.value)}>
              {order.claims.map(item => <option key={item.id} value={item.id}>{item.submitted_number} · {label(item.state)}</option>)}
            </select></label>
            <SelectedClaim key={claim.id} order={order} claim={claim} mode={mode} setMode={action => updateParam('action', action)}
              refresh={refresh} disabled={query.isFetching || query.isError} />
          </> : <p>{label('noClaims')}</p>}
          {(before || order.next_before) && <div className={ui.actions}>
            {before && <PaymentAction type="button" onClick={() => updateParam('before', null)}>{label('latestClaims')}</PaymentAction>}
            {order.next_before && <PaymentAction type="button" onClick={() => updateParam('before', order.next_before)}>{label('olderClaims')}</PaymentAction>}
          </div>}
        </section>
        <div className={styles.detailAside}>
          <TelegramRecovery order={orderId} delivery={order.telegram} refresh={refresh} disabled={query.isFetching || query.isError} />
          <Reply order={orderId} refresh={refresh} disabled={query.isFetching || query.isError} />
          <section className={styles.section}>
            <h2>{label('history')}</h2>
            {order.history.length === 0 && <p>{label('empty')}</p>}
            <ol className={styles.history}>{order.history.map(entry => <li key={entry.id}>
              {time(entry.recorded_at)} · {label(entry.action)}
              {entry.player_message && <p dir="auto">{entry.player_message}</p>}
              {entry.observation && <details>
                <summary>{label('observed')}</summary>
                <Facts fields={[
                  [label('receivedAmount'), <Money amount={entry.observation.amount} currency={entry.observation.currency} />],
                  [label('wallet'), <bdi dir="ltr">{entry.observation.receiver_id}</bdi>],
                  [label('walletNumber'), <bdi dir="ltr">{entry.observation.number}</bdi>],
                  [label('walletReference'), <bdi dir="ltr">{entry.observation.reference ?? label('none')}</bdi>],
                  [label('transferTime'), time(entry.observation.transferred_at)],
                ]} />
              </details>}
            </li>)}</ol>
            {(beforeHistory || order.next_history_before) && <div className={ui.actions}>
              {beforeHistory && <PaymentAction type="button" onClick={() => updateParam('before_history', null)}>{label('latestHistory')}</PaymentAction>}
              {order.next_history_before && <PaymentAction type="button" onClick={() => updateParam('before_history', order.next_history_before)}>{label('olderHistory')}</PaymentAction>}
            </div>}
          </section>
        </div>
      </div>
    </>}
  </>;
}

export default function AdminPayments() {
  const { order } = useParams();
  return <div className={`${ui.surface} ${styles.workspace}`}>{order ? <Detail key={order} orderId={order} /> : <Queue />}</div>;
}
