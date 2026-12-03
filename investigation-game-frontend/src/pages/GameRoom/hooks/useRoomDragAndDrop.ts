import { useMemo, useState } from 'react';
import { KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import type { Character, Evidence } from '@/types';
import type { CharacterPoolId } from '@/utils/characterVerdict';

type RoomDragData =
  | { type: 'EVIDENCE' }
  | { type: 'CHARACTER'; characterId: number };

interface RoomDragAndDropOptions {
  accumulatedEvidences: Evidence[];
  boardCharacters: readonly Character[];
  areCharacterPoolsVisible: boolean;
  handleCharacterDrop: (id: number, pool: CharacterPoolId) => void;
}

export function useRoomDragAndDrop({
  accumulatedEvidences,
  boardCharacters,
  areCharacterPoolsVisible,
  handleCharacterDrop,
}: RoomDragAndDropOptions) {
  const [activeDragId, setActiveDragId] = useState<number | null>(null);
  const [activeDragType, setActiveDragType] = useState<RoomDragData['type'] | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 5 } }),
    useSensor(KeyboardSensor),
  );

  const clearDragState = () => {
    setActiveDragId(null);
    setActiveDragType(null);
  };

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current as RoomDragData | undefined;

    setActiveDragType(data?.type || 'EVIDENCE');
    setActiveDragId(data?.type === 'CHARACTER' ? data.characterId : (event.active.id as number));
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (over) {
      const data = active.data.current as RoomDragData | undefined;

      if (data?.type === 'CHARACTER' && boardCharacters.some(character => character.id === data.characterId)) {
        if (areCharacterPoolsVisible && over.id === 'guilty-zone') handleCharacterDrop(data.characterId, 'guilty');
        if (areCharacterPoolsVisible && over.id === 'unassigned-zone') handleCharacterDrop(data.characterId, 'unassigned');
      }
    }

    clearDragState();
  };

  const activeEvidence = useMemo(
    () => activeDragType === 'EVIDENCE' ? accumulatedEvidences.find((ev) => ev.id === activeDragId) : null,
    [accumulatedEvidences, activeDragId, activeDragType]
  );
  const activeCharacter = useMemo(
    () => activeDragType === 'CHARACTER' ? boardCharacters.find((character) => character.id === activeDragId) : null,
    [boardCharacters, activeDragId, activeDragType]
  );

  return {
    isDragging: activeDragId !== null,
    activeEvidence,
    activeCharacter,
    contextProps: {
      sensors,
      onDragStart: handleDragStart,
      onDragEnd: handleDragEnd,
      onDragCancel: clearDragState,
    },
  };
}
