import type { Choice, Evidence } from '@/types';

export function checkIsLockedByNarrative(choice: Choice, accumulatedEvidences: Evidence[]): boolean {
  return choice.requirements?.required_evidence?.some(
    id => !accumulatedEvidences.some(evidence => evidence.id === id)
  ) ?? false;
}
