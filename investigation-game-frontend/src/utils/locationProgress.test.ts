import { describe, expect, it } from 'vitest';
import type { Question, RoomInspection } from '@/types';
import { getOpenLocationQuestions } from './locationProgress';

const scene = (id: number, nextId?: number): Question => ({
  id, level_id: 1, text: `Scene ${id}`,
  choices: [{ id: id * 10, question_id: id, text: '10,20 | Point', next_question_id: nextId }],
});
const inspection = (choiceId: number, deadEnd = false): RoomInspection => ({ room_id: 1, choice_id: choiceId, is_dead_end: deadEnd });

describe('getOpenLocationQuestions', () => {
  it('opens a linked scene after a successful inspection', () => {
    const questions = [scene(1), scene(2, 3), scene(3)];
    expect(getOpenLocationQuestions(questions, []).map(question => question.id)).toEqual([1, 2]);
    expect(getOpenLocationQuestions(questions, [inspection(20)]).map(question => question.id)).toEqual([1, 2, 3]);
  });
  it('does not open a scene from a dead end', () => {
    expect(getOpenLocationQuestions([scene(1, 2), scene(2)], [inspection(10, true)]).map(question => question.id)).toEqual([1]);
  });
});
