import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { TestimonyEvidence } from '@/types/evidence';
import TestimonyViewer from './TestimonyViewer';

vi.mock('./ViewersContainer', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const evidence: TestimonyEvidence = {
  id: 7,
  case_id: 1,
  evidence_type: 'testimony',
  title: 'Interview record',
  metadata: {},
  is_initial: false,
  is_vital_for_conviction: false,
};

describe('Testimony viewer', () => {
  it('renders valid testimony even when legacy metadata has unexpected values', () => {
    const metadata = {
      title: 'Interview with the curator',
      context: { unexpected: 'Document context' },
      transcript: [
        null,
        { speaker: 'Curator', text: 'The gallery was closed.', type: 'a' },
        { speaker: { unexpected: 'Name' }, text: 'Malformed line' },
      ],
    } as unknown as TestimonyEvidence['metadata'];

    render(<TestimonyViewer evidence={{ ...evidence, metadata }} />);

    expect(screen.getByRole('heading', { name: 'Interview with the curator' })).toBeVisible();
    expect(screen.getByText('The gallery was closed.')).toBeVisible();
    expect(screen.queryByText('Malformed line')).not.toBeInTheDocument();
  });

  it('still renders formatted legacy transcript strings', () => {
    const metadata = { transcript: '<p><strong>Curator</strong> The gallery was closed.</p>' };

    render(<TestimonyViewer evidence={{ ...evidence, metadata }} />);

    expect(screen.getByText('Curator').tagName).toBe('STRONG');
    expect(screen.getByText('The gallery was closed.')).toBeVisible();
  });
});
