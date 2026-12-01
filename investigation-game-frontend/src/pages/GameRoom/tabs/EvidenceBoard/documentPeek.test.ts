import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocumentPeekController } from './documentPeek';

const hover = { pointerType: 'mouse', isPrimary: true, clientX: 20, clientY: 30 };

describe('Evidence Board document peek controller', () => {
  const hitTest = vi.fn<() => Element | null>();
  const originalHitTest = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  let room: HTMLElement;
  let scrollArea: HTMLElement;
  let board: HTMLElement;
  let a: HTMLElement;
  let b: HTMLElement;
  let cover: HTMLElement;
  let paper: HTMLElement;
  let sidebar: HTMLElement;
  let peekA: ReturnType<typeof vi.fn<(active: boolean) => void>>;
  let peekB: ReturnType<typeof vi.fn<(active: boolean) => void>>;
  let removeA: () => void;
  let disconnect: () => void;
  let controller: ReturnType<typeof createDocumentPeekController>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: hitTest });
    room = document.createElement('main');
    room.innerHTML = '<aside></aside><section><div><article><span></span><i></i></article><article></article></div></section>';
    document.body.append(room);
    sidebar = room.querySelector('aside')!;
    scrollArea = room.querySelector('section')!;
    board = scrollArea.querySelector('div')!;
    [a, b] = Array.from(board.querySelectorAll('article'));
    cover = a.querySelector('span')!;
    paper = a.querySelector('i')!;
    peekA = vi.fn<(active: boolean) => void>();
    peekB = vi.fn<(active: boolean) => void>();
    controller = createDocumentPeekController();
    removeA = controller.register(a, peekA);
    controller.register(b, peekB);
    disconnect = controller.connect(board);
    hitTest.mockReturnValue(cover);
  });

  afterEach(() => {
    disconnect();
    room.remove();
    if (originalHitTest) Object.defineProperty(document, 'elementFromPoint', originalHitTest);
    else Reflect.deleteProperty(document, 'elementFromPoint');
    vi.useRealTimers();
  });

  const advance = (ms: number) => vi.advanceTimersByTime(ms);

  it('keeps the original deadline across child boundaries and updates the hit-test coordinates', () => {
    fireEvent.pointerOver(cover, hover);
    advance(100);
    fireEvent.pointerOut(cover, { ...hover, relatedTarget: paper });
    fireEvent.pointerOver(paper, { ...hover, relatedTarget: cover });
    fireEvent.pointerMove(paper, { ...hover, clientX: 25 });
    hitTest.mockReturnValue(paper);
    advance(19);
    expect(peekA).not.toHaveBeenCalled();
    advance(1);
    expect(peekA).toHaveBeenCalledExactlyOnceWith(true);
    expect(hitTest).toHaveBeenCalledExactlyOnceWith(25, 30);
    fireEvent.pointerMove(cover, hover);
    advance(120);
    expect(peekA).toHaveBeenCalledTimes(1);
  });

  it('cancels a folder at 119 ms and starts a fresh dwell for its neighbor', () => {
    fireEvent.pointerOver(cover, hover);
    advance(119);
    fireEvent.pointerOut(cover, { ...hover, relatedTarget: b });
    fireEvent.pointerOver(b, { ...hover, relatedTarget: cover });
    hitTest.mockReturnValue(b);
    advance(119);
    expect(peekA).not.toHaveBeenCalled();
    expect(peekB).not.toHaveBeenCalled();
    advance(1);
    expect(peekB).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('releases an active folder once and requires a fresh dwell on re-entry', () => {
    fireEvent.pointerOver(cover, hover);
    advance(120);
    fireEvent.pointerOut(cover, { ...hover, relatedTarget: board });
    fireEvent.pointerOver(paper, hover);
    advance(119);
    expect(peekA.mock.calls).toEqual([[true], [false]]);
    advance(1);
    expect(peekA.mock.calls).toEqual([[true], [false], [true]]);
  });

  it('opens the folder under a stationary pointer at 290 ms after scroll events at 90 and 170 ms', () => {
    fireEvent.pointerOver(cover, hover);
    advance(90);
    fireEvent.scroll(scrollArea);
    advance(80);
    fireEvent.scroll(room);
    fireEvent.pointerOut(cover, { ...hover, relatedTarget: b });
    fireEvent.pointerOver(b, { ...hover, relatedTarget: cover });
    hitTest.mockReturnValue(b);
    advance(119);
    expect(peekA).not.toHaveBeenCalled();
    expect(peekB).not.toHaveBeenCalled();
    expect(hitTest).not.toHaveBeenCalled();
    advance(1);
    expect(peekB).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('honors a genuine pen entry after the last scroll', () => {
    fireEvent.pointerOver(cover, hover);
    advance(90);
    fireEvent.scroll(document);
    advance(20);
    fireEvent.pointerOver(b, { ...hover, pointerType: 'pen', clientX: 50 });
    hitTest.mockReturnValue(b);
    advance(119);
    expect(peekA).not.toHaveBeenCalled();
    expect(peekB).not.toHaveBeenCalled();
    advance(1);
    expect(peekB).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('releases once during scroll and stays at rest over a margin or an outside panel', () => {
    fireEvent.pointerOver(cover, hover);
    advance(120);
    fireEvent.scroll(scrollArea);
    fireEvent.scroll(room);
    expect(peekA.mock.calls).toEqual([[true], [false]]);
    hitTest.mockReturnValue(board);
    advance(120);
    fireEvent.scroll(room);
    hitTest.mockReturnValue(sidebar);
    advance(120);
    expect(peekA).toHaveBeenCalledTimes(2);
    expect(peekB).not.toHaveBeenCalled();
  });

  it('ignores unrelated scrolling and never guesses a pointer position', () => {
    fireEvent.scroll(scrollArea);
    fireEvent.pointerOver(cover, hover);
    advance(120);
    expect(hitTest).not.toHaveBeenCalled();
    fireEvent.pointerMove(cover, hover);
    advance(90);
    fireEvent.scroll(sidebar);
    fireEvent.wheel(scrollArea);
    advance(30);
    expect(peekA).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('tracks movement across the margin for stationary scroll recovery', () => {
    fireEvent.pointerMove(board, hover);
    fireEvent.scroll(scrollArea);
    hitTest.mockReturnValue(b);
    advance(120);
    expect(peekB).toHaveBeenCalledExactlyOnceWith(true);
  });

  it.each([
    ['pointer down', (target: HTMLElement) => fireEvent.pointerDown(target, { ...hover, buttons: 1 })],
    ['touch start', (target: HTMLElement) => fireEvent.touchStart(target)],
    ['button-held movement', (target: HTMLElement) => fireEvent.pointerMove(target, { ...hover, buttons: 1 })],
    ['hidden document', () => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValueOnce(true);
      fireEvent(document, new Event('visibilitychange'));
    }],
  ])('clears pending coordinates on %s and requires fresh input', (_name, interrupt) => {
    fireEvent.pointerOver(cover, hover);
    advance(119);
    interrupt(cover);
    advance(1);
    expect(peekA).not.toHaveBeenCalled();
    fireEvent.pointerUp(cover, hover);
    fireEvent.scroll(scrollArea);
    advance(120);
    expect(peekA).not.toHaveBeenCalled();
    fireEvent.pointerMove(cover, hover);
    advance(120);
    expect(peekA).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('clears hover on blur and requires new input after focus returns', () => {
    fireEvent.pointerOver(cover, hover);
    advance(119);
    fireEvent.blur(window);
    fireEvent.pointerMove(cover, hover);
    advance(120);
    fireEvent.focus(window);
    fireEvent.pointerOver(cover, hover);
    advance(120);
    expect(peekA).not.toHaveBeenCalled();
    fireEvent.pointerMove(cover, hover);
    advance(120);
    expect(peekA).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('does not rearm a released peek during a press or from scroll after release', () => {
    fireEvent.pointerOver(cover, hover);
    advance(120);
    fireEvent.pointerDown(cover, { ...hover, buttons: 1 });
    fireEvent.pointerMove(b, { ...hover, buttons: 1 });
    advance(120);
    fireEvent.pointerUp(b, hover);
    fireEvent.pointerOver(b, hover);
    hitTest.mockReturnValue(b);
    fireEvent.scroll(scrollArea);
    advance(120);
    expect(peekA.mock.calls).toEqual([[true], [false]]);
    expect(peekB).not.toHaveBeenCalled();
  });

  it('clears pending and active ownership when a folder unregisters', () => {
    fireEvent.pointerOver(cover, hover);
    removeA();
    const replacementPeek = vi.fn();
    const removeReplacement = controller.register(a, replacementPeek);
    advance(120);
    expect(peekA).not.toHaveBeenCalled();
    expect(replacementPeek).not.toHaveBeenCalled();
    fireEvent.pointerMove(cover, hover);
    advance(120);
    removeReplacement();
    expect(replacementPeek.mock.calls).toEqual([[true], [false]]);
  });

  it('disconnects and reconnects without reviving pending work or duplicating listeners', () => {
    fireEvent.pointerOver(cover, hover);
    advance(119);
    disconnect();
    disconnect = controller.connect(board);
    fireEvent.scroll(scrollArea);
    advance(120);
    expect(peekA).not.toHaveBeenCalled();
    fireEvent.pointerMove(cover, hover);
    advance(120);
    expect(peekA).toHaveBeenCalledExactlyOnceWith(true);
    expect(hitTest).toHaveBeenCalledTimes(1);
  });

  it('isolates two boards sharing a scroll ancestor', () => {
    const anotherBoard = document.createElement('div');
    scrollArea.append(anotherBoard);
    const anotherFolder = document.createElement('article');
    anotherBoard.append(anotherFolder);
    const anotherPeek = vi.fn();
    const another = createDocumentPeekController();
    another.register(anotherFolder, anotherPeek);
    const disconnectAnother = another.connect(anotherBoard);
    try {
      fireEvent.pointerOver(cover, hover);
      fireEvent.scroll(scrollArea);
      advance(120);
      expect(peekA).toHaveBeenCalledExactlyOnceWith(true);
      expect(anotherPeek).not.toHaveBeenCalled();
    } finally {
      disconnectAnother();
    }
  });
});
