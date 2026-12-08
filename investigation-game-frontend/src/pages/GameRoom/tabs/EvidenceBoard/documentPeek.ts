import { createContext } from 'react';
import type { RegisterFolderPeek } from '@/components/react-bits/Folder';

const SCROLL_SETTLE_DELAY = 120;
const passive = { passive: true };
const capture = { passive: true, capture: true };

export const DocumentPeekContext = createContext<RegisterFolderPeek | undefined>(undefined);

export function createDocumentPeekController() {
  const folders = new Map<Element, (active: boolean) => void>();
  let board: HTMLElement | null = null;
  let pointer: { x: number; y: number } | null = null;
  let active: Element | null = null;
  let scrollDeadline = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let windowFocused = true;
  let needsPointerMove = false;

  function finishScroll() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    scrollDeadline = 0;
    board?.removeAttribute('data-evidence-scroll-settling');
  }

  function release() {
    if (active) folders.get(active)?.(false);
    active = null;
  }

  function reset() {
    // DOM changes can dispatch pointerover under a stationary pointer.
    needsPointerMove = true;
    finishScroll();
    release();
    pointer = null;
  }

  function folderAt(target: EventTarget | null) {
    if (!(target instanceof Element) || !board?.contains(target)) return null;
    for (let element: Element | null = target; element !== board; element = element.parentElement) {
      if (!element) break;
      if (folders.has(element)) return element;
    }
    return null;
  }

  function schedule(now: number) {
    if (timer !== null) return;
    timer = setTimeout(resolve, scrollDeadline - now);
  }

  function resolve() {
    timer = null;
    if (!board) return;
    const now = performance.now();
    if (now < scrollDeadline) {
      schedule(now);
      return;
    }

    finishScroll();
    if (pointer && windowFocused && !board.ownerDocument.hidden) {
      showPeek(folderAt(board.ownerDocument.elementFromPoint(pointer.x, pointer.y)));
    }
  }

  function showPeek(target: Element | null) {
    if (target === active) return;
    release();
    active = target;
    if (active) folders.get(active)?.(true);
  }

  function trackPointer(event: PointerEvent) {
    if (!windowFocused || board?.ownerDocument.hidden || !event.isPrimary) return;
    if (event.buttons !== 0 || (event.pointerType !== 'mouse' && event.pointerType !== 'pen')) {
      reset();
      return;
    }
    if (needsPointerMove && event.type !== 'pointermove') return;
    needsPointerMove = false;

    const { clientX: x, clientY: y } = event;
    const now = performance.now();
    const settling = now < scrollDeadline;
    // Scrolling can generate boundary events for a stationary pointer.
    if (settling && pointer?.x === x && pointer.y === y) return;
    if (settling && !pointer && event.type === 'pointerover') return;
    pointer = { x, y };

    if (settling) {
      schedule(now);
      return;
    }
    finishScroll();
    showPeek(folderAt(event.target));
  }

  function leaveFolder(event: PointerEvent) {
    if (!event.isPrimary || (event.pointerType !== 'mouse' && event.pointerType !== 'pen')) return;
    if (scrollDeadline && pointer?.x === event.clientX && pointer.y === event.clientY) return;
    if (!(event.relatedTarget instanceof Node) || !board?.contains(event.relatedTarget)) {
      release();
      pointer = null;
      return;
    }
    if (active && active === folderAt(event.target) && active !== folderAt(event.relatedTarget)) release();
  }

  const register: RegisterFolderPeek = (root, setPeek) => {
    folders.set(root, setPeek);
    return () => {
      if (active === root) release();
      folders.delete(root);
    };
  };

  function connect(root: HTMLElement) {
    board = root;
    windowFocused = true;
    const document = root.ownerDocument;
    const window = document.defaultView;
    function onScroll(event: Event) {
      const { target } = event;
      if (target !== document && !(target instanceof Element && target.contains(root))) return;
      const now = performance.now();
      scrollDeadline = now + SCROLL_SETTLE_DELAY;
      release();
      root.setAttribute('data-evidence-scroll-settling', '');
      schedule(now);
    }
    function onVisibilityChange() {
      if (document.hidden) reset();
    }
    function onBlur() {
      windowFocused = false;
      reset();
    }
    function onFocus() {
      windowFocused = true;
      reset();
    }

    root.addEventListener('pointerover', trackPointer, passive);
    root.addEventListener('pointermove', trackPointer, passive);
    root.addEventListener('pointerout', leaveFolder, passive);
    document.addEventListener('scroll', onScroll, capture);
    document.addEventListener('pointerdown', reset, capture);
    document.addEventListener('pointerup', reset, capture);
    document.addEventListener('pointercancel', reset, capture);
    document.addEventListener('touchstart', reset, capture);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window?.addEventListener('blur', onBlur);
    window?.addEventListener('focus', onFocus);

    return () => {
      root.removeEventListener('pointerover', trackPointer);
      root.removeEventListener('pointermove', trackPointer);
      root.removeEventListener('pointerout', leaveFolder);
      document.removeEventListener('scroll', onScroll, capture);
      document.removeEventListener('pointerdown', reset, capture);
      document.removeEventListener('pointerup', reset, capture);
      document.removeEventListener('pointercancel', reset, capture);
      document.removeEventListener('touchstart', reset, capture);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window?.removeEventListener('blur', onBlur);
      window?.removeEventListener('focus', onFocus);
      reset();
      board = null;
    };
  }

  return { connect, register, reset };
}
