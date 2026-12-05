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

export interface DocEvidence extends BaseEvidence {
  evidence_type: 'document' | 'forensic';
  metadata: { template: Template } | null;
}

export interface MediaEvidence extends BaseEvidence {
  evidence_type: 'image' | 'audio';
  metadata?: Record<string, unknown> | null;
}

export type Evidence = DocEvidence | MediaEvidence;
export type AdminEvidence = Evidence & { is_vital_for_conviction: boolean };
