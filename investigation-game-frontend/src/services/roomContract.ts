import { CaseUserStatus, CharacterCharge, CharacterStatus, LevelPresentationType, type Evidence } from '@/types';
import { account } from './accountContract';
import {
  boolean, date, dictionary, id, integer, invalid, isRecord, list, nonempty,
  nullable, number, object, oneOf, optional, string, type Decoder,
} from './decode';

export const optionalText = optional(nullable(string));
export const optionalId = optional(nullable(id));
const ids = list(id);
// Nested values written by multipart forms can persist in JSON columns as strings.
export const authoredId: Decoder<number> = value =>
  id(typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value);
export const authoredFlag: Decoder<boolean> = value =>
  value === '1' || value === 1 ? true : value === '0' || value === 0 ? false : boolean(value);
export const reference = object({ id });
const roomStatus = oneOf('active', 'solved', 'failed');
const characterStatus = oneOf(...Object.values(CharacterStatus));
const trust = (value: unknown) => {
  const result = integer(value);
  return result >= 0 && result <= 100 ? result : invalid();
};
const numericColumn: Decoder<number> = value =>
  number(typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value);
const phpMap = <T>(decode: Decoder<T>): Decoder<Record<string, T>> => {
  const map = dictionary(decode);
  return value => Array.isArray(value) && value.length === 0 ? {} : map(value);
};
const idCounts = (value: unknown) => {
  const counts = phpMap(integer)(value);
  return Object.entries(counts).every(([key, count]) => /^[1-9]\d*$/.test(key) && count >= 0) ? counts : invalid();
};

export const caseFields = {
  price_usd_cents: nullable(value => integer(value) >= 0 ? integer(value) : invalid()),
  id, title: string, story: string, XP_on_solve: integer,
  img_url: nullable(string), rating_stars: nullable(numericColumn),
  age_rating: nullable(string), estimated_playtime: nullable(string), difficulty: nullable(string),
  tags: nullable(list(string)), author_name: nullable(string),
};

export const playerCase = object({
    purchase_action: optional(oneOf('buy', 'view_payment', 'play', 'unavailable')),
    order_id: optional(nullable(nonempty)), owned: optional(boolean),
    ...caseFields,
    active_room_invite_code: nullable(nonempty),
    user_status: nullable(oneOf('solved', ...Object.values(CaseUserStatus))),
});

export const caseDiscovery = object({
  cases: list(playerCase),
  user: account,
  next_cursor: nullable(nonempty),
});

export const resumableRooms = object({
  sessions: list(object({ id, case_title: string, created_at: date, invite_code: nonempty })),
  next_before_id: nullable(id),
});

const roomReference = object({ id, invite_code: nonempty });
export const roomAcknowledgement = object({ room: roomReference });
export const roomPageRegistration = object({
  room: roomReference,
  departure_generation: value => typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value) ? value : invalid(),
});
const playerIdentity = object({ id, name: string, username: optional(string), XP: optional(integer) });
const roomUser = object({ id, room_id: id, user_id: id, role: oneOf('host', 'participant'), user: playerIdentity });

const characterFields = {
  id, case_id: id, zone_id: id, name: string, background: optionalText, img_url: optionalText,
  statement: nonempty, default_status: characterStatus,
};
export const authorCharacter = object({
  ...characterFields, is_guilty: boolean,
  charge: optional(nullable(oneOf(...Object.values(CharacterCharge)))),
});

export const optionalAuthoredField = <T>(decode: Decoder<T>): Decoder<T | undefined> =>
  value => value === undefined || value === null ? undefined : decode(value);
export const choiceRequirements = object({
  required_evidence: optionalAuthoredField(list(authoredId)),
});
export const emptyPhpObject = (value: unknown) => Array.isArray(value) && value.length === 0 ? {} : value;

export const questionFields = { id, level_id: id, text: string, order_index: optional(integer), img_url: optionalText };
export const levelFields = {
  id, zone_id: id, title: string, details: string, img_url: optionalText, order_index: integer,
  is_initial: boolean, presentation_type: optional(oneOf(...Object.values(LevelPresentationType))),
};
export const zoneFields = {
  id, case_id: id, title: string, description: optionalText, order_index: integer,
  coord_x: optional(nullable(numericColumn)), coord_y: optional(nullable(numericColumn)),
};

const templateValues = <T>(decode: Decoder<T>) => (value: unknown): Record<string, T> => {
  const fields = emptyPhpObject(value);
  if (!isRecord(fields)) return invalid();
  return Object.fromEntries(Object.entries(fields).filter(([, field]) => field !== null)
    .map(([key, field]) => [key, decode(field)]));
};
const fieldValue = (value: unknown) => typeof value === 'string' ? value : list(templateValues(string))(value);
const template = object({ id: nonempty, version: id, values: templateValues(fieldValue) });
const evidenceFields = {
  id, case_id: id, title: string, is_initial: boolean, description: optionalText,
  img_url: optionalText, audio_url: optionalText, created_at: optional(date), updated_at: optional(date),
};
const evidenceType = oneOf('document', 'forensic', 'image', 'audio');
const decodePaper = nullable(object({ template }));
const decodeMedia = optional(nullable(phpMap((item: unknown) => item)));
export function evidence(value: unknown): Evidence {
  const { evidence_type } = object({ evidence_type: evidenceType })(value);
  const fields = object(evidenceFields)(value);
  if (!isRecord(value)) return invalid();
  if (evidence_type === 'document' || evidence_type === 'forensic') {
    return { ...fields, evidence_type, metadata: decodePaper(value.metadata) };
  }
  return { ...fields, evidence_type, metadata: decodeMedia(value.metadata) };
}

export const authorEvidence = (value: unknown) => ({
  ...evidence(value), ...object({ is_vital_for_conviction: boolean })(value),
});

const inspection = object({ id: optional(id), room_id: id, choice_id: id, is_dead_end: boolean });
const revision = (value: unknown) => integer(value) >= 0 ? integer(value) : invalid();
const finalStats = object({
  failure_reason: optional(oneOf('failed_trust')), time_taken: string, xp_gained: integer, xp_awards: optional(idCounts),
  max_xp: integer, suspects_caught: integer, total_guilty: integer, innocents_accused: integer,
});
const patchFields = {
  host_user_id: id, status: roomStatus, management_trust: nullable(trust), final_stats: nullable(finalStats),
  users: list(roomUser), unlocked_levels: list(object({ id, zone_id: id })),
  available_location_point_ids: ids, inspections: list(inspection),
  released_zones: list(reference),
  released_questions: list(object({ id, level_id: id })),
  released_points: list(object({ id, question_id: id })),
  released_characters: list(object({ id, zone_id: id, current_status: characterStatus })),
  released_evidence_ids: ids,
};
const snapshot = object({ room: object({
  ...patchFields,
  id, invite_code: nonempty, case_id: id,
  realtime_channel: optional(nonempty),
  room_revision: optional(revision), membership_id: optional(id),
  briefing_stamp: nonempty,
  content_stamps: dictionary(nonempty),
  game_case: optional(object(caseFields)),
}) });

export const roomSnapshot = (value: unknown) => {
  const { room } = snapshot(value);
  validateRoomReferences(room);
  return { room };
};

function validateRoomReferences(room: ReturnType<typeof snapshot>['room']) {
  const zoneIds = new Set(room.released_zones.map(zone => zone.id));
  const levels = new Set(room.unlocked_levels.map(level => level.id));
  const questions = new Set(room.released_questions.map(question => question.id));
  const points = new Set(room.released_points.map(point => point.id));
  const characters = new Set(room.released_characters.map(character => character.id));
  if ((room.game_case && room.game_case.id !== room.case_id)
    || room.unlocked_levels.some(level => !zoneIds.has(level.zone_id))
    || room.released_questions.some(question => !levels.has(question.level_id))
    || room.released_points.some(point => !questions.has(point.question_id))
    || room.released_characters.some(character => !zoneIds.has(character.zone_id))
    || characters.size !== room.released_characters.length
    || room.inspections.some(inspection => inspection.room_id !== room.id || !points.has(inspection.choice_id))
    || room.available_location_point_ids.some(point => !points.has(point))
    || room.users.some(user => user.room_id !== room.id || user.user_id !== user.user.id)
    || (room.membership_id !== undefined &&
      (!room.users.some(user => user.id === room.membership_id) ||
       !room.users.some(user => user.user_id === room.host_user_id && user.role === 'host')))) {
    return invalid();
  }
}

const updateNotice = (value: unknown) => {
  const { type } = object({ type: oneOf('host', 'verdict', 'trust') })(value);
  return type === 'trust'
    ? { type, ...object({ loss: trust, reason: nonempty })(value) }
    : { type, ...object({ message: nonempty })(value) };
};
const patch = object({
  host_user_id: optional(patchFields.host_user_id), status: optional(patchFields.status),
  management_trust: optional(patchFields.management_trust), final_stats: optional(patchFields.final_stats),
  users: optional(patchFields.users), unlocked_levels: optional(patchFields.unlocked_levels),
  available_location_point_ids: optional(patchFields.available_location_point_ids), inspections: optional(patchFields.inspections),
  released_zones: optional(patchFields.released_zones), released_questions: optional(patchFields.released_questions),
  released_points: optional(patchFields.released_points), released_characters: optional(patchFields.released_characters),
  released_evidence_ids: optional(patchFields.released_evidence_ids),
});
export const roomUpdate = object({
  room_id: id, case_id: id, room_revision: id, patch, notice: optional(updateNotice),
  content: optional(object({ changed: dictionary(nonempty), removed: list(nonempty) })),
});
export type RoomUpdate = ReturnType<typeof roomUpdate>;
export const roomChanges = object({
  membership_id: id, room_revision: revision, next_cursor: revision, changes: list(roomUpdate),
});
export const roomSync = object({ membership_id: id, room_revision: revision });
export const roomRenewal = object({ room_id: id, room_revision: revision });
export const roomAccessLost = object({ room_id: id });
export const roomRemoval = object({ message: string, update: optional(roomUpdate) });
const { background, statement, ...characterSummary } = characterFields;
const contentDecoders = {
  campaign: object({ id, map_url: optionalText }),
  zone: object({ ...zoneFields, lead_slots: list(integer) }),
  lead: object({ id, zone_id: id, title: string, order_index: integer, is_initial: boolean, slot: integer }),
  level: object(levelFields),
  question: object(questionFields),
  point: object({ id, question_id: id, text: string }),
  evidence,
  character: object(characterSummary),
  dossier: object({ id, background, statement }),
};
export type RoomRecordKind = keyof typeof contentDecoders;
export type RoomRecordPayload<K extends RoomRecordKind> = ReturnType<(typeof contentDecoders)[K]>;
export type RoomRecord = {
  [K in RoomRecordKind]: { kind: K; id: number; payload: RoomRecordPayload<K> }
}[RoomRecordKind];
const decodeRoomRecord = (value: unknown): RoomRecord => {
  if (!isRecord(value) || typeof value.kind !== 'string' || !Object.hasOwn(contentDecoders, value.kind)) return invalid();
  const kind = value.kind as RoomRecordKind;
  const payload = contentDecoders[kind](value.payload);
  if (payload.id !== id(value.id)) return invalid();
  return { kind, id: payload.id, payload } as RoomRecord;
};
export const roomContentResponse = object({ records: list(decodeRoomRecord) });

export const inspectionResponse = object({ message: string, inspection, duplicate: boolean, update: optional(roomUpdate) });

export function verdictResponse(value: unknown) {
  const base = object({ message: string, update: optional(roomUpdate) })(value);
  const { status } = object({ status: oneOf('success', 'failed', 'failed_final') })(value);
  const trustFields = { management_trust: trust, trust_loss: trust };
  if (status === 'failed') return { ...base, status, ...object(trustFields)(value) };
  const { stats } = object({ stats: finalStats })(value);
  if (status === 'success') return { ...base, status, stats };
  return { ...base, status, stats, ...object({ management_trust: optional(trust), trust_loss: optional(trust) })(value) };
}
