import { ArrowLeftIcon } from '@phosphor-icons/react';
import type { ComponentProps } from 'react';
import { Link } from 'react-router-dom';
import { PendingIndicator } from '@/components/ChunkPending';
import styles from './PaymentWorkspace.module.css';

export function PaymentBack({ to, label }: { to: string; label: string }) {
  return <Link className={styles.back} to={to}><ArrowLeftIcon aria-hidden="true" />{label}</Link>;
}

export function PaymentPending({ label }: { label: string }) {
  return <p className={styles.pending} role="status"><PendingIndicator inline />{label}</p>;
}

export function PaymentAction({ pending, primary, disabled, children, type = 'button', ...props }:
  Omit<ComponentProps<'button'>, 'className' | 'aria-busy'> & { pending?: boolean; primary?: boolean }) {
  return <button {...props} className={primary ? 'btn-primary' : 'btn-secondary'} type={type}
    disabled={disabled || pending} aria-busy={pending}>
    {pending && <PendingIndicator inline />}{children}
  </button>;
}

export function PaymentErrorNotice({ message, retry, retryLabel, pending }: {
  message: string; retry?: () => void; retryLabel?: string; pending?: boolean;
}) {
  return <div className={styles.notice} role="alert">
    <p>{message}</p>
    {retry && <PaymentAction onClick={retry} pending={pending}>{retryLabel}</PaymentAction>}
  </div>;
}
