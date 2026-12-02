import { CaseUserStatus, CharacterCharge, CharacterStatus, InvestigationRequestType, LevelPresentationType, type Evidence } from '@/types';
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
const requestType = oneOf(...Object.values(InvestigationRequestType));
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
const revealed: Decoder<true> = value => value === true ? value : invalid();
const playerCharacter = object({ ...characterFields, current_status: characterStatus, is_unlocked: revealed });
export const authorCharacter = object({
  ...characterFields, is_guilty: boolean,
  charge: optional(nullable(oneOf(...Object.values(CharacterCharge)))),
});

export const optionalAuthoredField = <T>(decode: Decoder<T>): Decoder<T | undefined> =>
  value => value === undefined || value === null ? undefined : decode(value);
export const choiceRequirements = object({
  required_evidence: optionalAuthoredField(list(authoredId)),
  required_choices: optionalAuthoredField(list(authoredId)),
});
export const emptyPhpObject = (value: unknown) => Array.isArray(value) && value.length === 0 ? {} : value;
const playerChoice = object({
  id, question_id: id, text: string, next_question_id: nullable(authoredId),
  requirements: optional(nullable(value => choiceRequirements(emptyPhpObject(value)))),
});
export const questionFields = { id, level_id: id, text: string, order_index: optional(integer), img_url: optionalText };
const playerQuestion = object({ ...questionFields, choices: list(playerChoice) });
export const levelFields = {
  id, zone_id: id, title: string, details: string, img_url: optionalText, order_index: integer,
  is_initial: boolean, presentation_type: optional(oneOf(...Object.values(LevelPresentationType))),
  required_request_id: optionalId,
};
const playerLevel = object({ ...levelFields, questions: list(playerQuestion) });
export const zoneFields = {
  id, case_id: id, title: string, description: optionalText, order_index: integer,
  coord_x: optional(nullable(numericColumn)), coord_y: optional(nullable(numericColumn)),
};
const roomCase = object({ ...caseFields, map_url: optionalText, zones: list(object({ ...zoneFields, levels: list(playerLevel) })) });

const templateValues = <T>(decode: Decoder<T>) => (value: unknown): Record<string, T> => {
  const fields = emptyPhpObject(value);
  if (!isRecord(fields)) return invalid();
  return Object.fromEntries(Object.entries(fields).filter(([, field]) => field !== null)
    .map(([key, field]) => [key, decode(field)]));
};
const fieldValue = (value: unknown) => typeof value === 'string' ? value : list(templateValues(string))(value);
const template = object({ id: nonempty, version: id, values: templateValues(fieldValue) });
const transcriptLine = object({ type: optionalAuthoredField(oneOf('q', 'a')), speaker: string, text: string });
const testimonyText = optionalAuthoredField((value: unknown) => typeof value === 'number' ? number(value) : string(value));
const testimony = object({
  agency: testimonyText, title: testimonyText, date: testimonyText, case_number: testimonyText,
  subject_name: testimonyText, subject: testimonyText, interviewer: testimonyText, context: testimonyText,
  transcript: optionalAuthoredField((value: unknown) => typeof value === 'string' ? value : list(transcriptLine)(value)),
});
const evidenceFields = {
  id, case_id: id, title: string, is_initial: boolean, description: optionalText,
  img_url: optionalText, audio_url: optionalText, created_at: optional(date), updated_at: optional(date),
};
const evidenceType = oneOf('document', 'forensic', 'testimony', 'image', 'audio');
const legacyPaper = object({ doc: object({ blocks: list(dictionary((value: unknown) => value)) }) });
const versionedPaper = object({ template });
const decodePaper = nullable((metadata: unknown) =>
  isRecord(metadata) && Object.hasOwn(metadata, 'template') ? versionedPaper(metadata) : legacyPaper(metadata));
const decodeTestimony = nullable((metadata: unknown) => testimony(emptyPhpObject(metadata)));
const decodeMedia = optional(nullable(phpMap((item: unknown) => item)));
export function evidence(value: unknown): Evidence {
  const { evidence_type } = object({ evidence_type: evidenceType })(value);
  const fields = object(evidenceFields)(value);
  if (!isRecord(value)) return invalid();
  if (evidence_type === 'document' || evidence_type === 'forensic') {
    return { ...fields, evidence_type, metadata: decodePaper(value.metadata) };
  }
  if (evidence_type === 'testimony') {
    return { ...fields, evidence_type, metadata: decodeTestimony(value.metadata) };
  }
  return { ...fields, evidence_type, metadata: decodeMedia(value.metadata) };
}

export const authorEvidence = (value: unknown) => ({
  ...evidence(value), ...object({ is_vital_for_conviction: boolean })(value),
});

const voteFields = { id, room_id: id, user_id: id, question_id: id, choice_id: id };
const vote = object({ ...voteFields, encounter_group_id: id });
const historicalVote = object({ ...voteFields, encounter_group_id: nullable(id) });
const resolution = object({ id, room_id: id, level_id: id, question_id: id, choice_id: id, encounter_group_id: id, resolved_at: date });
const groupFields = {
  room_id: id, level_id: id, creator_user_id: id,
  status: oneOf('active', 'completed', 'abandoned', 'failed'),
  current_question_id: nullable(id), finalizes_at: nullable(date),
  members: list(object({ user_id: id, joined_at: date, left_at: optional(nullable(date)), user: optional(object({ id, name: string })) })),
};
const group = object({ id, ...groupFields, finalizes_at: optional(nullable(date)), members: optional(groupFields.members) });
const decodeSnapshotGroup = object({ id, ...groupFields, votes: list(vote), required_voter_ids: ids, tally: idCounts });
const snapshotGroup = (value: unknown) => {
  const group = decodeSnapshotGroup(value);
  return { ...group, votes: group.votes.filter(vote => vote.question_id === group.current_question_id) };
};
const eventGroup = object({
  group_id: id, ...groupFields, votes: list(vote), required_voter_ids: ids, tally: idCounts, resolution: nullable(resolution),
});
const inspection = object({ id: optional(id), room_id: id, choice_id: id, is_dead_end: boolean });
const filedRequestFields = {
  id, request_type: requestType, created_at: date, evidence_ids: ids, character_ids: optional(nullable(ids)),
};
const filedRequest = object(filedRequestFields);
const finalStats = object({
  failure_reason: optional(oneOf('failed_trust')), time_taken: string, xp_gained: integer, xp_awards: optional(idCounts),
  max_xp: integer, suspects_caught: integer, total_guilty: integer, innocents_accused: integer,
});
const snapshot = object({
  id, invite_code: nonempty, case_id: id, host_user_id: id, status: roomStatus, management_trust: nullable(trust),
  realtime_channel: optional(nonempty), final_stats: nullable(finalStats), game_case: roomCase,
  users: list(roomUser), unlocked_levels: list(reference), completed_levels: list(reference), completed_requests: list(reference),
  votes: list(historicalVote), encounter_groups: list(snapshotGroup), question_resolutions: list(resolution),
  available_location_point_ids: ids, inspections: list(inspection), filed_requests: list(filedRequest),
  procedural_requests: list(object({ id, request_type: requestType, title: string })),
  accumulated_evidences: list(evidence), accumulated_characters: list(playerCharacter),
});
const decodeRoomSnapshot = object({ room: snapshot });
export const roomSnapshot = (value: unknown) => {
  const { room } = decodeRoomSnapshot(value);
  const discoveredLevels = new Set(room.unlocked_levels.map(level => level.id));
  const discoveredZones = new Set(room.game_case.zones
    .filter(zone => zone.case_id === room.case_id && zone.levels.some(level => discoveredLevels.has(level.id)))
    .map(zone => zone.id));
  const seenCharacters = new Set<number>();
  for (const character of room.accumulated_characters) {
    if (character.case_id !== room.case_id || !discoveredZones.has(character.zone_id) || seenCharacters.has(character.id)) {
      return invalid();
    }
    seenCharacters.add(character.id);
  }
  return { room };
};
export const groupResponse = object({ message: string, group });
export const voteResponse = object({ message: string, vote: nullable(vote), group });
export const inspectionResponse = object({ message: string, inspection, duplicate: boolean });

const characterDelta = (value: unknown) => {
  const delta = object({ id, status: optional(characterStatus), is_unlocked: optional(revealed) })(value);
  return delta.status !== undefined || delta.is_unlocked !== undefined ? delta : invalid();
};
export const roomEvents = {
  ManagementTrustChanged: object({ management_trust: trust, trust_loss: trust, reason: oneOf('encounter', 'request', 'verdict') }),
  LevelTransitioned: object({
    room_id: id, status: roomStatus, message: nullable(string), stats: nullable(finalStats),
    room_patch: object({ status: roomStatus, completed_levels: list(reference) }),
  }),
  VoteLockedIn: object({ vote }),
  EncounterGroupUpdated: eventGroup,
  ItemsUnlocked: object({
    unlocked_evidences: list(evidence), unlocked_levels: list(reference),
    character_updates: list(characterDelta), unlocked_location_point_ids: ids,
  }),
  LocationInspected: object({ inspection }),
  RequestFiled: object({ request_id: id, filed_request: object({ ...filedRequestFields, room_id: id }) }),
  RoomParticipantRemoved: object({ room_id: id }),
  HostMigrated: object({ room_id: id, new_host_id: id, message: string }),
};

export function verdictResponse(value: unknown) {
  const base = object({ message: string })(value);
  const { status } = object({ status: oneOf('success', 'failed', 'failed_final') })(value);
  const trustFields = { management_trust: trust, trust_loss: trust };
  if (status === 'failed') return { ...base, status, ...object(trustFields)(value) };
  const { stats } = object({ stats: finalStats })(value);
  if (status === 'success') return { ...base, status, stats };
  return { ...base, status, stats, ...object({ management_trust: optional(trust), trust_loss: optional(trust) })(value) };
}

export function investigationResponse(value: unknown) {
  const base = object({ message: string, management_trust: trust })(value);
  const { status } = object({ status: oneOf('success', 'rejected', 'failed_final') })(value);
  if (status === 'success') return { ...base, status, ...object({
    request_id: id, unlocked_evidence: list(evidence), unlocked_levels: list(reference),
  })(value) };
  const rejection = object({ reason: oneOf('extras', 'mismatch'), trust_loss: trust })(value);
  if (status === 'rejected') return { ...base, status, ...rejection };
  return { ...base, status, ...rejection, ...object({ stats: finalStats })(value) };
}
