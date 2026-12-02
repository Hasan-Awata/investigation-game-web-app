import type { Evidence } from './evidence';
export * from './evidence';

export interface User {
  id: number;
  username: string;
  name: string;
  email: string;
  XP: number;
  is_admin?: boolean;
}

export type RoomPlayerIdentity = Pick<User, 'id' | 'name'> & Partial<Pick<User, 'username' | 'XP'>>;

export interface RoomUser {
  id: number;
  room_id: number;
  user_id: number;
  role: 'host' | 'participant';
  user?: RoomPlayerIdentity;
}

export const CharacterStatus = {
  Available: 'available',
  Deceased: 'deceased',
  Fled: 'fled',
  Incarcerated: 'incarcerated'
} as const;

export type CharacterStatus = typeof CharacterStatus[keyof typeof CharacterStatus];

export const CharacterCharge = {
  Murder: 'murder',
  Fraud: 'fraud',
  Conspiracy: 'conspiracy',
  Blackmail: 'blackmail',
  Theft: 'theft',
  Accomplice: 'accomplice'
} as const;

export type CharacterCharge = typeof CharacterCharge[keyof typeof CharacterCharge];

interface CharacterDossier {
  id: number;
  case_id: number;
  zone_id: number;
  name: string;
  statement: string;
  background?: string | null;
  img_url?: string | null;
  default_status: CharacterStatus;
}

export interface Character extends CharacterDossier {
  current_status: CharacterStatus;
  is_unlocked: true;
}

export interface AdminCharacter extends CharacterDossier {
  is_guilty: boolean;
  charge?: CharacterCharge | null;
}

export const CaseUserStatus = {
  SolvedPerfect: 'solved_perfect',
  SolvedPartial: 'solved_partial',
  FailedNoProof: 'failed_no_proof',
  FailedIncomplete: 'failed_incomplete',
  FailedTrust: 'failed_trust',
} as const;

// 2. Extract the values into a TypeScript type of the exact same name
export type CaseUserStatus = typeof CaseUserStatus[keyof typeof CaseUserStatus];

export interface GameCase {
  purchase_action?: 'buy' | 'view_payment' | 'play' | 'unavailable';
  order_id?: string | null;
  owned?: boolean;
  price_usd_cents?: number | null;
  id: number;
  title: string;
  story: string;
  map_url?: string | null;
  XP_on_solve: number;
  rating_stars?: number | null;
  age_rating?: string | null;
  estimated_playtime?: string | null;
  difficulty?: string | null;
  tags?: string[] | null;
  author_name?: string | null;
  img_url?: string | null;
  active_room_invite_code?: string | null;
  zones?: Zone[]; 
  user_status?: CaseUserStatus | 'solved' | null;
}

export interface RoomVote {
  id: number;
  room_id: number;
  encounter_group_id: number | null;
  user_id: number;
  question_id: number;
  choice_id: number;
}

export interface RoomInspection {
  id?: number;
  room_id: number;
  choice_id: number;
  is_dead_end: boolean;
}

export interface FiledRequest {
  id: number;
  request_type: InvestigationRequestType;
  created_at: string;
  evidence_ids: number[];
  character_ids?: number[] | null;
}

/** Player-facing metadata; analysis requirements stay on the server. */
export interface ProceduralRequest {
  id: number;
  request_type: InvestigationRequestType;
  title: string;
}

export interface GameRoom {
  id: number;
  invite_code: string;
  case_id: number;
  host_user_id: number;
  realtime_channel?: string;
  status: 'active' | 'solved' | 'failed';
  management_trust: number | null;
  final_stats?: FinalStats | null; 
  game_case?: GameCase;
  users?: RoomUser[];
  unlocked_levels?: { id: number }[];
  completed_requests?: { id: number }[];
  completed_levels?: { id: number }[];
  votes?: RoomVote[];
  encounter_groups?: EncounterGroup[];
  question_resolutions?: RoomQuestionResolution[];
  available_location_point_ids?: number[];
  inspections?: RoomInspection[];
  filed_requests?: FiledRequest[];
  procedural_requests?: ProceduralRequest[];
  accumulated_evidences?: Evidence[];
  accumulated_characters?: Character[];
}

export interface FinalStats {
  failure_reason?: 'failed_trust';
  time_taken: string;
  xp_gained: number;
  xp_awards?: Record<number, number>;
  max_xp: number;
  suspects_caught: number;
  total_guilty: number;
  innocents_accused: number;
}

export interface ChoiceOutcomes {
  feedback?: string;
  next_question_id?: number | null;
  trust_loss?: number;
  unlock_evidence?: number[];
  unlock_levels?: number[];
  unlock_location_points?: number[];
  unlock_suspects?: number[];
  unlock_victims?: number[];
  character_updates?: { id: number; is_unlocked?: boolean; status?: string }[];
}

export interface ChoiceRequirements {
  required_evidence?: number[];
  required_choices?: number[];
}

export interface Choice {
  id: number;
  question_id: number;
  text: string;
  /**
   * Narrative link to a question already released in the player payload.
   */
  next_question_id?: number | null;
  requirements?: ChoiceRequirements | null;
}

export type AdminChoice = Choice & { outcomes?: ChoiceOutcomes | null };

export interface Question {
  id: number;
  level_id: number;
  order_index?: number;
  text: string;
  img_url?: string | null;
  choices?: Choice[];
}

export type AdminQuestion = Omit<Question, 'choices'> & { choices?: AdminChoice[] };

export interface EncounterGroup {
  id: number;
  room_id: number;
  level_id: number;
  creator_user_id: number;
  status: 'active' | 'completed' | 'abandoned' | 'failed';
  current_question_id: number | null;
  finalizes_at?: string | null;
  members?: { user_id: number; joined_at: string; left_at?: string | null; user?: RoomPlayerIdentity }[];
  votes?: RoomVote[];
  required_voter_ids?: number[];
  tally?: Record<number, number>;
}

export interface RoomQuestionResolution {
  id: number;
  room_id: number;
  level_id: number;
  question_id: number;
  choice_id: number;
  encounter_group_id: number;
  resolved_at: string;
}

export const LevelPresentationType = {
  Interrogation: 'interrogation',
  Location: 'location',
} as const;

export type LevelPresentationType = typeof LevelPresentationType[keyof typeof LevelPresentationType];

export interface Zone {
  id: number;
  case_id: number;
  title: string;
  description?: string | null;
  order_index: number;
  coord_x?: number | null;
  coord_y?: number | null;
  levels?: Level[]; 
}

export interface Level {
  id: number;
  zone_id: number;
  title: string;
  details: string;
  img_url?: string | null;
  order_index: number;
  is_initial: boolean; 
  presentation_type?: LevelPresentationType; 
  required_request_id?: number | null; 
  questions?: Question[]; 
}

export const InvestigationRequestType = {
  SearchWarrant: 'search_warrant',
  FinancialRecords: 'financial_records',
  DnaTest: 'dna_test',
  PhoneRecords: 'phone_records',
} as const;

export type InvestigationRequestType = typeof InvestigationRequestType[keyof typeof InvestigationRequestType];

export const getInvestigationRequestLabel = (type: string): string => {
  const labels: Record<string, string> = {
    search_warrant: 'Search Warrant',
    financial_records: 'Retrieve financial records',
    dna_test: 'DNA test',
    phone_records: 'phone records',
  };
  return labels[type] || 'Procedural Request';
};
