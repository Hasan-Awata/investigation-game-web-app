import type { Character, GameRoom } from '@/types';

export type CharacterPoolId = 'unassigned' | 'guilty';
export type CharacterPoolOrder = Record<CharacterPoolId, readonly number[]>;

export function isVerdictReady(room: Pick<GameRoom, 'game_case' | 'completed_levels'>): boolean {
  const completed = new Set(room.completed_levels?.map(level => level.id));
  // Location inspections do not produce completed-level records.
  return (room.game_case?.zones ?? []).every(zone => (zone.levels ?? []).every(level =>
    !level.is_initial || level.presentation_type !== 'interrogation' || completed.has(level.id)));
}

export function groupCharacters(characters: readonly Character[], order: CharacterPoolOrder) {
  const remaining = new Map(characters.map(character => [character.id, character]));
  const takeInOrder = (ids: readonly number[]) => {
    const ordered: Character[] = [];
    for (const id of ids) {
      const character = remaining.get(id);
      if (!character) continue;
      remaining.delete(id);
      ordered.push(character);
    }
    return ordered;
  };

  const guilty = takeInOrder(order.guilty);
  return { guilty, unassigned: takeInOrder(order.unassigned) };
}
