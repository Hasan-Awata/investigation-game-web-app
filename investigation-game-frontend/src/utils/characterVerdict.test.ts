import { expect, it } from 'vitest';
import type { Character, GameCase, Level } from '@/types';
import { groupCharacters, isVerdictReady } from './characterVerdict';

it('displays only added characters, once each, in their saved pool order', () => {
  const characters = Object.freeze([1, 2, 3, 4, 5, 6].map(id => ({ id, name: String(id) } as Character)));
  const order = { guilty: [3, 99, 1, 3], unassigned: [6, 2, 1, 99, 6] };
  const result = groupCharacters(characters, order);
  expect(result.guilty).toEqual([characters[2], characters[0]]);
  expect(result.unassigned).toEqual([characters[5], characters[1]]);
  expect(groupCharacters([], order)).toEqual({ guilty: [], unassigned: [] });
});

it('requires only initial interrogations across every zone', () => {
  const game_case = { zones: [
    { levels: [{ id: 1, is_initial: true, presentation_type: 'location' }] },
    { levels: [
      { id: 2, is_initial: true, presentation_type: 'interrogation' },
      { id: 3, is_initial: false, presentation_type: 'interrogation' },
    ] },
    {},
  ] } as GameCase;
  expect(isVerdictReady({ game_case })).toBe(false);
  expect(isVerdictReady({ game_case, completed_levels: [{ id: 2 }] as Level[] })).toBe(true);
  expect(isVerdictReady({})).toBe(true);
  expect(isVerdictReady({ game_case: { zones: [] } as unknown as GameCase })).toBe(true);
});
