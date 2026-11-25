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
const question = object({ ...questionFields, choices: list(choice) });
export const adminLevel = object({ ...levelFields, questions: list(question) });
export const adminZone = object({ ...zoneFields, levels: list(adminLevel) });
const investigation = object({
  id, case_id: id, request_type: oneOf(...Object.values(InvestigationRequestType)),
  unlocks_evidence_id: optionalId, unlocks_level_id: optionalId,
  required_evidences: list(authorEvidence), required_characters: list(authorCharacter),
});
export const adminCase = object({
  ...caseFields, map_url: optionalText, is_published: boolean, evidences: list(authorEvidence), zones: list(adminZone),
  characters: list(authorCharacter), investigation_requests: list(investigation),
});
export type AdminCase = ReturnType<typeof adminCase>;
export type AdminInvestigationRequest = ReturnType<typeof investigation>;

export const importResponse = object({ message: string, case_id: id });
