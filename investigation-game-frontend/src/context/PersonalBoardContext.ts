import { createContext, useContext } from 'react';
import type { Character } from '@/types';

interface PersonalBoardActions {
  hasAdded: (id: number) => boolean;
  addSuspect: (character: Pick<Character, 'id' | 'name'>) => void;
  removeSuspect: (id: number) => void;
  markIntelRead: (id: number) => void;
}

export const PersonalBoardContext = createContext<PersonalBoardActions | null>(null);

export function usePersonalBoardActions() {
  const actions = useContext(PersonalBoardContext);
  if (!actions) throw new Error('usePersonalBoardActions must be used within GameRoomLayout');
  return actions;
}
