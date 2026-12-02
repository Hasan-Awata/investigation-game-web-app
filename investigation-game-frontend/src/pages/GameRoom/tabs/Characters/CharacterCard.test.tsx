import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Character } from '@/types';
import CharacterCard, { CharacterCardOverlay } from './CharacterCard';

const drag = vi.hoisted(() => ({ pointerDown: vi.fn(), touchStart: vi.fn(), register: vi.fn() }));
vi.mock('@dnd-kit/core', () => ({
  useDraggable: (options: unknown) => {
    drag.register(options);
    return {
      attributes: { 'aria-roledescription': 'draggable' },
      listeners: { onPointerDown: drag.pointerDown, onTouchStart: drag.touchStart },
      setNodeRef: vi.fn(),
      isDragging: false,
    };
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const character = { id: 9, name: 'Avery', background: 'Filed witness statement.' } as Character;
const unread = 'pages.gameRoom.characterFolio.unreadIntel';

beforeEach(() => vi.clearAllMocks());

it('preserves the portrait, name, deceased stamp and accessible unread indicator without an Intel reader', () => {
  const view = render(<CharacterCard character={{ ...character, current_status: 'deceased' }} isUnread />);
  const draggable = screen.getByRole('heading', { name: character.name }).closest('[aria-roledescription="draggable"]');
  expect(draggable).toHaveAccessibleDescription(unread);
  expect(screen.getByText('pages.gameRoom.characters.deceased')).toBeVisible();
  expect(screen.queryByText(character.background!)).not.toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  view.rerender(<CharacterCard character={character} isUnread={false} />);
  expect(draggable).not.toHaveAttribute('aria-describedby');
});

it('preserves pointer and touch drag activation on the card face', () => {
  render(<CharacterCard character={character} isUnread={false} />);
  const name = screen.getByRole('heading', { name: character.name });
  fireEvent.pointerDown(name);
  fireEvent.touchStart(name);
  expect(drag.pointerDown).toHaveBeenCalledOnce();
  expect(drag.touchStart).toHaveBeenCalledOnce();
  expect(drag.register).toHaveBeenLastCalledWith({
    id: 'character-9', data: { type: 'CHARACTER', characterId: 9 },
  });
});

it('keeps the drag preview visual only', () => {
  render(<CharacterCardOverlay character={character} />);
  expect(screen.getByText(character.name)).toBeVisible();
  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { hidden: true })).not.toBeInTheDocument();
  expect(drag.register).not.toHaveBeenCalled();
});

it('falls back from a broken portrait and retries when the portrait URL changes', () => {
  const view = render(<CharacterCard character={{ ...character, img_url: '/missing.jpg' }} isUnread={false} />);
  const portrait = screen.getByAltText('');
  fireEvent.error(portrait);
  expect(portrait).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: character.name })).toBeVisible();
  view.rerender(<CharacterCard character={{ ...character, img_url: '/replacement.jpg' }} isUnread={false} />);
  expect(screen.getByAltText('')).toHaveAttribute('src', '/replacement.jpg');
});
