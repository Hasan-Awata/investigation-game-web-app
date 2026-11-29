import type { ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import fixture from '@/services/fixtures/admin-contract.json';
import type { AdminCaseRow } from '@/services/adminContract';
import i18n from '@/i18n';
import CaseForm from './CaseForm';

const mutations = vi.hoisted(() => ({ createEntity: vi.fn(), updateEntity: vi.fn() }));
vi.mock('@/pages/Admin/hooks/useAdminMutations', () => ({ useAdminMutations: () => mutations }));
vi.mock('@/pages/Admin/context/AdminContext.shared', () => ({ useAdminContext: () => ({ setIsDirty: vi.fn() }) }));
vi.mock('@/pages/Admin/components/AdminUI/ConfirmContext', () => ({ useConfirm: () => vi.fn() }));
vi.mock('@/pages/Admin/components/CaseBundleDropzone', () => ({ default: () => null }));
vi.mock('@/pages/Admin/hooks/useAdminData', () => ({ useAdminCases: () => ({ data: [] }) }));
vi.mock('@/pages/Admin/components/EntityDashboard', () => ({
  default: ({ children, onEdit }: { children: ReactNode; onEdit: (row: AdminCaseRow) => void }) => (
    <><button onClick={() => onEdit({ ...fixture.catalog.cases[0], price_usd_cents: 350 } as AdminCaseRow)}>Edit</button>{children}</>
  ),
}));

it('submits exact price text, hydrates saved cents and sends an explicit clear', async () => {
  await i18n.changeLanguage('en');
  render(<CaseForm />);
  const price = screen.getByRole('textbox', { name: /Price/ });
  const form = price.closest('form')!;
  expect(price).toHaveValue('');
  fireEvent.change(price, { target: { value: '8.00' } });
  fireEvent.submit(form);
  expect(mutations.createEntity.mock.calls[0][0].get('price_usd')).toBe('8.00');
  fireEvent.click(screen.getByText('Edit'));
  expect(price).toHaveValue('3.50');
  fireEvent.change(price, { target: { value: '' } });
  fireEvent.submit(form);
  expect(mutations.updateEntity.mock.calls[0][0].formData.get('price_usd')).toBe('');
});
