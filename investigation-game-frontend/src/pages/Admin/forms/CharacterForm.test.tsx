import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
import i18n from '@/i18n';
import * as adminApi from '@/services/adminApi';
import { adminCaseRow, adminZoneRow } from '@/services/adminContract';
import { authorCharacter } from '@/services/roomContract';
import fixture from '@/services/fixtures/admin-contract.json';
import { success } from '@/utils/Result';
import { ConfirmProvider } from '../components/AdminUI';
import { AdminProvider } from '../context/AdminContext';
import { useAdminContext } from '../context/AdminContext.shared';
import CharacterForm from './CharacterForm';

const firstZone = adminZoneRow({ id: 1, case_id: 1, order_index: 1, title: 'Station', description: null });
const laterZone = adminZoneRow({ ...firstZone, id: 21, order_index: 21, title: 'Archive' });
const character = authorCharacter(fixture.characters.characters[0]);

function CharacterAuthoring() {
  const { setCaseId, isLoading } = useAdminContext();
  return (
    <>
      <button onClick={() => void setCaseId('1')}>Select fixture case</button>
      {isLoading ? <p>Loading</p> : <CharacterForm />}
    </>
  );
}

async function openForm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <AdminProvider tab="characters">
          <CharacterAuthoring />
        </AdminProvider>
      </ConfirmProvider>
    </QueryClientProvider>,
  );
  await screen.findByText('Please select a Target Case from the Global Directory to manage Characters.');
  fireEvent.click(screen.getByRole('button', { name: 'Select fixture case' }));
}

beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(adminApi, 'fetchAdminCases').mockResolvedValue({
    rows: [adminCaseRow(fixture.catalog.cases[0])], next_cursor: null,
  });
  vi.spyOn(adminApi, 'fetchAdminCharacters').mockReturnValue(async () => ({ rows: [character], next_cursor: null }));
  vi.spyOn(adminApi, 'fetchAdminZoneLevels').mockReturnValue(async () => ({ rows: [], next_cursor: null }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('explains how to create a zone for a case with no zones', async () => {
  vi.spyOn(adminApi, 'fetchAdminZones').mockReturnValue(async () => ({ rows: [], next_cursor: null }));
  await openForm();
  expect(await screen.findByText('Create a zone first')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Commit Character' })).not.toBeInTheDocument();
});

it('edits using a later page of zones, keeps paragraphs as text, and rejects blank statements', async () => {
  const readZones = vi.fn(async (cursor: string | null) => cursor === null
    ? { rows: [firstZone], next_cursor: 'next-page' }
    : { rows: [laterZone], next_cursor: null });
  vi.spyOn(adminApi, 'fetchAdminZones').mockReturnValue(readZones);
  const update = vi.spyOn(adminApi, 'updateAdminCharacter').mockResolvedValue(success({ id: character.id, message: 'Saved' }));
  const validationError = vi.spyOn(toast, 'error');

  await openForm();
  fireEvent.click(await screen.findByRole('button', { name: /^Edit$/ }));
  expect(readZones).toHaveBeenCalledWith('next-page', expect.any(AbortSignal));
  const zone = screen.getByLabelText('Character zone');
  const statement = screen.getByLabelText('Statement');
  expect(zone).toHaveValue(String(firstZone.id));
  expect(statement).toHaveValue(character.statement);

  fireEvent.change(zone, { target: { value: String(laterZone.id) } });
  fireEvent.change(statement, { target: { value: ' \n\u00a0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Update Record' }));
  expect(validationError).toHaveBeenCalledWith('Enter the character’s statement.', expect.anything());
  expect(update).not.toHaveBeenCalled();

  const edited = '<b>I found the note.</b>\n\nثم خرجت من المحطة.';
  fireEvent.change(statement, { target: { value: edited } });
  expect(statement).toHaveValue(edited);
  expect(statement.querySelector('b')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Update Record' }));
  await waitFor(() => expect(update).toHaveBeenCalledOnce());
  const [id, payload] = update.mock.calls[0];
  expect(id).toBe(character.id);
  expect(payload.get('zone_id')).toBe(String(laterZone.id));
  expect(payload.get('statement')).toBe(edited);
  expect(payload.has('is_initial')).toBe(false);
  await screen.findByRole('button', { name: 'Commit Character' });
});
