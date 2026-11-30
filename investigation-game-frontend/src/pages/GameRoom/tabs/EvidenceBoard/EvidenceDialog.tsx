import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './EvidenceDialog.module.css';

const EXIT_DURATION_MS = 160;

interface EvidenceDialogProps {
  children: (dismiss: () => void) => ReactNode;
  className: string;
  titleId: string;
  isVisible?: boolean;
  descriptionId?: string;
  onClose: () => void;
}

export default function EvidenceDialog({
  children, className, titleId, descriptionId, isVisible = true, onClose,
}: EvidenceDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const backdropPressed = useRef(false);
  const [closing, setClosing] = useState(false);
  const finishClose = useEffectEvent(onClose);

  useEffect(() => {
    if (!isVisible || !closing) return;
    const timer = setTimeout(() => finishClose(), EXIT_DURATION_MS);
    return () => clearTimeout(timer);
  }, [closing, isVisible]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!isVisible || !dialog) return;

    const opener = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    dialog.querySelector<HTMLButtonElement>('[data-evidence-close]')?.focus();

    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [isVisible]);

  const dismiss = () => {
    if (closing) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      onClose();
      return;
    }
    setClosing(true);
  };

  return isVisible ? createPortal(
    <dialog
      ref={dialogRef}
      className={`${styles.dialog} ${className}`}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      data-closing={closing || undefined}
      onCancel={event => {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }}
      onPointerDown={event => {
        backdropPressed.current = event.button === 0 && event.target === event.currentTarget;
      }}
      onPointerCancel={() => { backdropPressed.current = false; }}
      onClick={event => {
        const pressedOutside = backdropPressed.current;
        backdropPressed.current = false;
        if (pressedOutside && event.target === event.currentTarget) dismiss();
      }}
    >
      {children(dismiss)}
    </dialog>,
    document.body,
  ) : null;
}
