import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { AdminContext, type AdminContextState } from '@/pages/Admin/context/AdminContext.shared';
import AdminLocationForm from './AdminLocationForm';

it.each([4 * 1024 * 1024, 4 * 1024 * 1024 + 1])('enforces the server image limit for a %i-byte location image', size => {
  const setImage = vi.fn();
  const { container } = render(<AdminLocationForm
    state={{ editingId: null, text: '', storeLocally: true, choices: [] }}
    setters={{ setText: vi.fn(), setStoreLocally: vi.fn(), setChoices: vi.fn() }}
    actions={{ registerFileRef: () => vi.fn(), handleSubmit: vi.fn(), handleCancel: vi.fn() }}
    status={{ isProcessing: false }} previews={{}} setImage={setImage}
    activeCoordinateTarget={null} setActiveCoordinateTarget={vi.fn()} handleCoordinateSelect={vi.fn()}
  />);
  const file = new File([new Uint8Array(size)], 'scene.png', { type: 'image/png' });
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;

  fireEvent.change(input, { target: { files: [file] } });

  expect(setImage).toHaveBeenCalledWith(size <= 4 * 1024 * 1024 ? file : null);
});

it('links a point to another saved area in the selected location', async () => {
  await i18n.changeLanguage('en');
  const setChoices = vi.fn();
  const choice = { id: 'draft', text: '10,20 | Door', outcomes: { feedback: 'Door opened' } };
  const context: AdminContextState = {
    caseId: '1', zoneId: '2', levelId: '3',
    setCaseId: vi.fn(), setZoneId: vi.fn(), setLevelId: vi.fn(),
    cases: [], availableZones: [], availableLevels: [], locationChoices: [],
    selectedCase: {
      id: 1, title: 'Case', story: '', XP_on_solve: 10, is_published: true, price_usd_cents: null,
      img_url: null, rating_stars: null, age_rating: null, estimated_playtime: null,
      difficulty: null, tags: null, author_name: null,
      zones: [], evidences: [], characters: [], investigation_requests: [],
    },
    selectedZone: undefined,
    selectedLevel: {
      id: 3, zone_id: 2, order_index: 1, is_initial: true, title: 'Location', details: '',
      questions: [{ id: 4, level_id: 3, text: 'Entrance' }, { id: 5, level_id: 3, text: 'Back room' }],
    },
    isLoading: false, error: null, retry: vi.fn(), isDirty: false, setIsDirty: vi.fn(),
  };
  render(<AdminContext.Provider value={context}>
    <AdminLocationForm
      state={{ editingId: 4, text: 'Entrance', storeLocally: true, choices: [choice] }}
      setters={{ setText: vi.fn(), setStoreLocally: vi.fn(), setChoices }}
      actions={{ registerFileRef: () => vi.fn(), handleSubmit: vi.fn(), handleCancel: vi.fn() }}
      status={{ isProcessing: false }} previews={{}} setImage={vi.fn()}
      activeCoordinateTarget={null} setActiveCoordinateTarget={vi.fn()} handleCoordinateSelect={vi.fn()}
    />
  </AdminContext.Provider>);

  const nextArea = screen.getByRole('combobox', { name: 'Next area' });
  expect(nextArea).not.toHaveTextContent('Entrance');
  fireEvent.change(nextArea, { target: { value: '5' } });
  expect(setChoices).toHaveBeenCalledWith([{ ...choice, outcomes: { ...choice.outcomes, next_question_id: 5 } }]);
});
