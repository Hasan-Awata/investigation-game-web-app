import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Character, GameRoom } from '@/types';
import { groupCharacters } from '@/utils/characterVerdict';
import CharactersTab from './CharactersTab';

let room: GameRoom;
let characters: Character[] = [];
const submit = vi.fn();
const acknowledge = vi.fn();
vi.mock('@/context/RoomContext.shared', () => ({
  useRoomSelection: (select: (state: GameRoom) => unknown) => select(room),
}));
vi.mock('./CharacterCard', () => ({ default: ({ character }: { character: Character }) => <article>{character.name}</article> }));
vi.mock('../../components/RoomDialogs/RoomFeedbackDialog', () => ({ default: ({ message, onAcknowledge }: { message: string; onAcknowledge: () => void }) => <button onClick={onAcknowledge}>{message}</button> }));
vi.mock('@dnd-kit/core', () => ({ useDroppable: () => ({ isOver: false, setNodeRef: vi.fn() }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const key = (name: string) => `pages.gameRoom.characterFolio.${name}`;
const witness = { id: 1, name: 'Witness' } as Character;

beforeEach(() => {
  vi.clearAllMocks();
  characters = [];
  room = { id: 1, case_id: 1, host_user_id: 1, invite_code: 'TEST', status: 'active', management_trust: 100, accumulated_characters: [] };
});
function tab(guilty: number[] = [], isSubmitting = false, feedback: { type: 'error'; message: string } | null = null, unassigned: number[] = []) {
  return <CharactersTab pools={groupCharacters(characters, { guilty, unassigned })} canFile unseenIds={new Set()} markCharacterSeen={vi.fn()} isSubmitting={isSubmitting} feedback={feedback} submitVerdict={submit} clearFeedback={acknowledge} removeCharacter={vi.fn()} />;
}
it('blocks filing when no character has been discovered', () => {
  render(tab());
  expect(screen.getByRole('button', { name: key('submit') })).toBeDisabled();
});
it('allows filing with a discovered character and an empty Guilty pool', () => {
  room.accumulated_characters = [witness];
  characters = [witness];
  render(tab([], false, null, [witness.id]));
  fireEvent.click(screen.getByRole('button', { name: key('submit') }));
  expect(submit).toHaveBeenCalledOnce();
});
it('renders both pools in drop order alongside the shared filing action', () => {
  characters = [1, 2, 3, 4].map(id => ({ id, name: String(id) } as Character));
  room.accumulated_characters = characters;
  render(tab([2, 1], false, null, [4, 3]));
  const suspects = screen.getByRole('region', { name: key('guilty') });
  const suspectsPool = screen.getByRole('region', { name: key('unassigned') });
  expect(within(suspects).getAllByRole('article').map(node => node.textContent)).toEqual(['2', '1']);
  expect(within(suspectsPool).getAllByRole('article').map(node => node.textContent)).toEqual(['4', '3']);
  expect(screen.getByRole('button', { name: key('submit') })).toBeInTheDocument();
});
it('shows busy feedback and blocks duplicate submission', () => {
  room.accumulated_characters = [witness];
  render(tab([], true));
  const button = screen.getByRole('button', { name: key('filingPending') });
  expect(button).toHaveAttribute('aria-busy', 'true');
  expect(button.textContent).toBe('');
  fireEvent.click(button);
  expect(submit).not.toHaveBeenCalled();
});
it('preserves acknowledgment of rejected verdicts', () => {
  render(tab([], false, { type: 'error', message: 'Rejected' }));
  fireEvent.click(screen.getByRole('button', { name: 'Rejected' }));
  expect(acknowledge).toHaveBeenCalledOnce();
});

it('removes the locked notice and its button description when a character is discovered', () => {
  const view = render(tab());
  const button = screen.getByRole('button', { name: key('submit') });
  expect(screen.getByText(key('locked'))).toBeInTheDocument();
  expect(button).toHaveAccessibleDescription(key('locked'));
  room.accumulated_characters = [witness];
  view.rerender(tab());
  expect(button).toBeEnabled();
  expect(screen.queryByText(key('locked'))).not.toBeInTheDocument();
  expect(button).not.toHaveAttribute('aria-describedby');
});
