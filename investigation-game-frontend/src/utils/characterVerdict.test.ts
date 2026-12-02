import { expect, it } from 'vitest';
import type { Character } from '@/types';
import { groupCharacters, isVerdictReady } from './characterVerdict';

it('displays only added characters, once each, in their saved pool order', () => {
  const characters = Object.freeze([1, 2, 3, 4, 5, 6].map(id => ({ id, name: String(id) } as Character)));
  const order = { guilty: [3, 99, 1, 3], unassigned: [6, 2, 1, 99, 6] };
  const result = groupCharacters(characters, order);
  expect(result.guilty).toEqual([characters[2], characters[0]]);
  expect(result.unassigned).toEqual([characters[5], characters[1]]);
  expect(groupCharacters([], order)).toEqual({ guilty: [], unassigned: [] });
});

it('requires at least one released character', () => {
  expect(isVerdictReady({})).toBe(false);
  expect(isVerdictReady({ accumulated_characters: [] })).toBe(false);
  expect(isVerdictReady({ accumulated_characters: [{ id: 1, name: 'Witness' } as Character] })).toBe(true);
});
