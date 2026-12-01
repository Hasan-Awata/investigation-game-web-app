import { createContext } from 'react';
import type { RegisterFolderPeek } from '@/components/react-bits/Folder';

const PEEK_DELAY = 120;
const passive = { passive: true };
const capture = { passive: true, capture: true };

export const DocumentPeekContext = createContext<RegisterFolderPeek | undefined>(undefined);

export function createDocumentPeekController() {
  const folders = new Map<Element, (active: boolean) => void>();
  let board: HTMLElement | null = null;
  let pointer: { x: number; y: number } | null = null;
  let candidate: Element | null = null;
  let active: Element | null = null;
  let entryDeadline = 0;
  let scrollDeadline = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let windowFocused = true;
  let needsPointerMove = false;

  function clearTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function release() {
    if (active) folders.get(active)?.(false);
    active = null;
  }

  function clearHover() {
    clearTimer();
    release();
    candidate = null;
    pointer = null;
    entryDeadline = 0;
    scrollDeadline = 0;
  }

  function reset() {
    // DOM changes can dispatch pointerover under a stationary pointer.
    needsPointerMove = true;
    clearHover();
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
    timer = setTimeout(resolve, Math.max(entryDeadline, scrollDeadline) - now);
  }

  function resolve() {
    timer = null;
    if (!board || !pointer || !windowFocused || board.ownerDocument.hidden) return;
    const now = performance.now();
    if (now < Math.max(entryDeadline, scrollDeadline)) {
      schedule(now);
      return;
    }

    const target = folderAt(board.ownerDocument.elementFromPoint(pointer.x, pointer.y));
    scrollDeadline = 0;
    entryDeadline = 0;
    candidate = target;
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
    // Scrolling can generate boundary events for a stationary pointer.
    if (scrollDeadline && pointer?.x === x && pointer.y === y) return;
    if (!pointer && event.type === 'pointerover' && performance.now() < scrollDeadline) return;
    pointer = { x, y };

    const target = folderAt(event.target);
    if (target === candidate) return;
    release();
    clearTimer();
    candidate = target;
    const now = performance.now();
    entryDeadline = target ? now + PEEK_DELAY : 0;
    if (target || scrollDeadline) schedule(now);
  }

  function leaveFolder(event: PointerEvent) {
    if (!event.isPrimary || (event.pointerType !== 'mouse' && event.pointerType !== 'pen')) return;
    if (scrollDeadline && pointer?.x === event.clientX && pointer.y === event.clientY) return;
    if (!(event.relatedTarget instanceof Node) || !board?.contains(event.relatedTarget)) {
      clearHover();
      return;
    }
    if (candidate && candidate === folderAt(event.target) && candidate !== folderAt(event.relatedTarget)) {
      release();
      clearTimer();
      candidate = null;
      entryDeadline = 0;
      if (scrollDeadline) schedule(performance.now());
    }
  }

  const register: RegisterFolderPeek = (root, setPeek) => {
    folders.set(root, setPeek);
    return () => {
      if (active === root) release();
      if (candidate === root) {
        candidate = null;
        entryDeadline = 0;
        clearTimer();
      }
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
      scrollDeadline = now + PEEK_DELAY;
      release();
      if (pointer) schedule(now);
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
      board = null;
      reset();
    };
  }

  return { connect, register, reset };
}
