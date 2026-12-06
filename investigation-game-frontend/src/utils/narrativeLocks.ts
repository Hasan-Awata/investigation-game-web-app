import type { Choice } from '@/types';

export function checkIsLockedByNarrative(choice: Choice, evidenceIds: ReadonlySet<number>): boolean {
  return choice.requirements?.required_evidence?.some(
    id => !evidenceIds.has(id)
  ) ?? false;
}
