import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { GameCase } from '@/types';
import type { ValidationErrors } from '@/utils/Result';
import toast from 'react-hot-toast';
import CaseForm from './CaseForm';

let submitErrors: ValidationErrors | undefined;

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn<(message: ReactNode) => void>() } }));
vi.mock('@/pages/Admin/hooks/useAdminData', () => ({ useAdminCases: () => ({ data: [] }) }));
vi.mock('@/pages/Admin/hooks/useAdminTranslation', async () => {
  const { translations } = await import('@/locales/en/translationAdmin');
  return { useAdminTranslation: () => ({ adminT: translations }) };
});
vi.mock('@/pages/Admin/hooks/useAdminForm', () => ({
  useAdminForm: ({ initialState, onValidationErrors }: {
    initialState: Record<string, unknown>;
    onValidationErrors: (errors: ValidationErrors) => void;
  }) => ({
    formData: { ...initialState, is_published: Boolean(submitErrors) },
    editingId: 1,
    handleSubmit: (event: React.FormEvent) => {
      event.preventDefault();
      onValidationErrors(submitErrors ?? {});
    },
  }),
}));
vi.mock('@/pages/Admin/components/EntityDashboard', () => ({
  default: ({ children, onExport }: { children: ReactNode; onExport: (gameCase: GameCase) => void }) => <>
    <button onClick={() => onExport({ id: 1, title: 'Case', story: '', XP_on_solve: 100 })}>Export</button>
    {submitErrors && <>{children}<button type="submit" form="admin-entity-form">Save case</button></>}
  </>,
}));

beforeEach(() => localStorage.setItem('auth_token', 'test-token'));
afterEach(() => { submitErrors = undefined; vi.unstubAllGlobals(); localStorage.clear(); });

it('lists every publication error and describes the Publish checkbox', () => {
  submitErrors = { is_published: ['Evidence #17. Attach an image.', 'Evidence #38. Attach an audio recording.'] };
  render(<CaseForm />);

  const publish = screen.getByRole('checkbox', { checked: true });
  expect(publish).not.toHaveAttribute('aria-invalid');
  fireEvent.submit(screen.getByRole('button', { name: 'Save case' }).closest('button')!.form!);
  expect(publish).toHaveAttribute('aria-invalid', 'true');
  expect(publish).toHaveAccessibleDescription('Evidence #17. Attach an image. Evidence #38. Attach an audio recording.');
  expect(screen.getByRole('alert')).toContainElement(screen.getByText('Evidence #38. Attach an audio recording.'));
});

it('shows all export field errors with their literal manifest paths', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    message: 'Unable to export media.',
    errors: {
      'case.img_url': ['Cover image is missing.'],
      'evidences.0.metadata.url': ['Audio is unreadable.'],
      'evidences.1.metadata.template.values.portrait': ['Image is missing.'],
    },
  }, { status: 422 })));
  render(<CaseForm />);
  fireEvent.click(screen.getByRole('button', { name: 'Export' }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));

  render(<>{vi.mocked(toast.error).mock.calls[0][0] as ReactNode}</>);
  expect(screen.getByText('Unable to export media.')).toBeInTheDocument();
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('case.img_url: Cover image is missing.');
  expect(screen.getAllByRole('listitem')[1]).toHaveTextContent('evidences.0.metadata.url: Audio is unreadable.');
  expect(screen.getAllByRole('listitem')[2]).toHaveTextContent('evidences.1.metadata.template.values.portrait: Image is missing.');
  expect(toast.success).not.toHaveBeenCalled();
});

it('keeps sanitized archive errors as a plain message', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ message: 'Unable to create the case bundle.' }, { status: 500 })));
  render(<CaseForm />);
  fireEvent.click(screen.getByRole('button', { name: 'Export' }));

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Unable to create the case bundle.'));
  expect(toast.success).not.toHaveBeenCalled();
});
