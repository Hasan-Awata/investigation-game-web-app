import { boolean, id, integer, list, nullable, object, oneOf, optional, string } from './decode';
import {
  authoredFlag, authoredId, authorCharacter, authorEvidence, caseFields, choiceRequirements, emptyPhpObject, levelFields,
  optionalAuthoredField, optionalId, optionalText, questionFields, zoneFields,
} from './roomContract';
import { CharacterStatus, InvestigationRequestType } from '@/types';

const ids = optionalAuthoredField(list(authoredId));
const outcomes = object({
  feedback: optionalAuthoredField(string), next_question_id: optional(nullable(authoredId)), trust_loss: optional(integer),
  unlock_evidence: ids, unlock_levels: ids, unlock_location_points: ids, unlock_suspects: ids, unlock_victims: ids,
  character_updates: optionalAuthoredField(list(object({
    id: authoredId, status: optional(oneOf(...Object.values(CharacterStatus))), is_unlocked: optional(authoredFlag),
  }))),
});
const choice = object({
  id, question_id: id, text: string,
  outcomes: nullable(value => outcomes(emptyPhpObject(value))),
  requirements: nullable(value => choiceRequirements(emptyPhpObject(value))),
});
export const adminLevelRow = object(levelFields);
export const adminZoneRow = object(zoneFields);
export const adminQuestionRow = object(questionFields);
export const adminChoiceRow = choice;
export type AdminChoice = ReturnType<typeof adminChoiceRow>;
export const adminInvestigationRow = object({
  id, case_id: id, request_type: oneOf(...Object.values(InvestigationRequestType)),
  unlocks_evidence_id: optionalId, unlocks_level_id: optionalId,
  required_evidence_ids: list(id), required_character_ids: list(id),
});
export const adminCaseRow = object({ ...caseFields, map_url: optionalText, is_published: boolean });
export type AdminCaseRow = ReturnType<typeof adminCaseRow>;

export type AdminInvestigationRequest = ReturnType<typeof adminInvestigationRow>;
export type AdminCase = AdminCaseRow & {
  zones: (ReturnType<typeof adminZoneRow> & { levels: ReturnType<typeof adminLevelRow>[] })[];
  evidences: ReturnType<typeof authorEvidence>[];
  characters: ReturnType<typeof authorCharacter>[];
  investigation_requests: AdminInvestigationRequest[];
};

export const importResponse = object({ message: string, case_id: id });
