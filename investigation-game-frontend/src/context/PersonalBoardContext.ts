import { createContext, useContext } from 'react';

interface PersonalBoardActions {
  hasAdded: (id: number) => boolean;
  addSuspect: (id: number) => void;
  markIntelRead: (id: number) => void;
}

export const PersonalBoardContext = createContext<PersonalBoardActions | null>(null);

export function usePersonalBoardActions() {
  const actions = useContext(PersonalBoardContext);
  if (!actions) throw new Error('usePersonalBoardActions must be used within GameRoomLayout');
  return actions;
}
