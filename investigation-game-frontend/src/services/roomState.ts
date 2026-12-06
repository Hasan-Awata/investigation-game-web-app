import type { RoomInspection, RoomState } from '@/types';

export type RoomStateUpdater = (previous: RoomState) => RoomState;
export const ROOM_ACCESS_LOST = Symbol('room access lost');
export const roomRetryInterval = 15_000;
export const maxRoomRetryInterval = 120_000;

export function mergeRoomInspections(previous: RoomInspection[] | undefined, incoming: RoomInspection[]) {
  const inspections = new Map(previous?.map(inspection => [inspection.choice_id, inspection]));
  let changed = !previous;
  for (const inspection of incoming) {
    const before = inspections.get(inspection.choice_id);
    if (before && (inspection.id === undefined || inspection.id === before.id) &&
      inspection.room_id === before.room_id && inspection.is_dead_end === before.is_dead_end) continue;
    inspections.set(inspection.choice_id, inspection);
    changed = true;
  }
  return changed || inspections.size !== previous?.length ? [...inspections.values()] : previous;
}

export function recordRoomInspection(room: RoomState, inspection: RoomInspection): RoomState {
  if (inspection.room_id !== room.id) return room;
  const inspections = mergeRoomInspections(room.inspections, [inspection]);
  return inspections === room.inspections ? room : { ...room, inspections };
}
