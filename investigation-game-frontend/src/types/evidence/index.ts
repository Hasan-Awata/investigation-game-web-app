import type { Template } from '@/features/evidence/model';

interface BaseEvidence {
  id: number;
  case_id: number;
  title: string;
  description?: string | null;
  img_url?: string | null;
  audio_url?: string | null;
  is_initial: boolean;
  created_at?: string;
  updated_at?: string;
}

/**
 * The universal paper-artefact evidence type.
 *
 * Current paper records use versioned templates. Legacy blocks remain
 * available to the conversion workflow.
 */
export interface DocEvidence extends BaseEvidence {
  evidence_type: 'document' | 'forensic';
  metadata: { template: Template } | { doc: { blocks: Record<string, unknown>[] } } | null;
}

export interface TranscriptLine {
  type?: 'q' | 'a';
  speaker: string;
  text: string;
}

export interface TestimonyMetadata {
  agency?: string | number;
  title?: string | number;
  date?: string | number;
  case_number?: string | number;
  subject_name?: string | number;
  subject?: string | number;
  interviewer?: string | number;
  context?: string | number;
  transcript?: TranscriptLine[] | string;
}

export interface TestimonyEvidence extends BaseEvidence {
  evidence_type: 'testimony';
  metadata: TestimonyMetadata | null;
}

export interface MediaEvidence extends BaseEvidence {
  evidence_type: 'image' | 'audio';
  metadata?: Record<string, unknown> | null;
}

export type Evidence = DocEvidence | TestimonyEvidence | MediaEvidence;
export type AdminEvidence = Evidence & { is_vital_for_conviction: boolean };
