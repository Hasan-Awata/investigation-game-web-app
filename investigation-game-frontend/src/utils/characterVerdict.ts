import type { Character, GameRoom } from '@/types';

export type CharacterPoolId = 'unassigned' | 'guilty';
export type CharacterPoolOrder = Record<CharacterPoolId, readonly number[]>;

export function isVerdictReady(room: Pick<GameRoom, 'accumulated_characters' | 'released_characters'>): boolean {
  return (room.released_characters?.length ?? room.accumulated_characters?.length ?? 0) > 0;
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
