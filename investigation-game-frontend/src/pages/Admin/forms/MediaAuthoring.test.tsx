import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import i18n from '@/i18n';
import { AdminContext } from '@/pages/Admin/context/AdminContext.shared';
import { ConfirmContext } from '@/pages/Admin/components/AdminUI/ConfirmContext';
import { clearAdminGrant, rememberAdminGrant } from '@/services/adminGrant';
import { adminCaseRow } from '@/services/adminContract';
import { authorEvidence } from '@/services/roomContract';
import CaseForm from './CaseForm';
import EvidenceForm from './EvidenceForm';

const map = '/api/case-media/1/' + 'a'.repeat(64) + '.png';
const gameCase = adminCaseRow({
  id: 1, title: 'Case fixture', story: 'Story', XP_on_solve: 10, price_usd_cents: null, img_url: null,
  map_url: map, rating_stars: 5, age_rating: 'All', estimated_playtime: '10 min', difficulty: 'Easy',
  tags: [], author_name: 'Test', is_published: false,
});
const createObjectURL = vi.fn<(blob: Blob) => string>();
const revokeObjectURL = vi.fn<(url: string) => void>();

function renderEditor(editor: ReactNode, evidences: ReturnType<typeof authorEvidence>[] = []) {
  const noop = () => {};
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>
    <AdminContext.Provider value={{
      caseId: '1', zoneId: '', levelId: '', setCaseId: noop, setZoneId: noop, setLevelId: noop,
      cases: [gameCase], selectedCase: { ...gameCase, zones: [], characters: [], evidences },
      availableZones: [], locationChoices: [], selectedZone: undefined, availableLevels: [], selectedLevel: undefined,
      isLoading: false, error: null, retry: noop, isDirty: false, setIsDirty: noop,
    }}>
      <ConfirmContext.Provider value={async () => true}>{editor}</ConfirmContext.Provider>
    </AdminContext.Provider>
  </QueryClientProvider>);
}

beforeEach(async () => {
  await i18n.changeLanguage('en');
  localStorage.setItem('auth_token', 'media-token');
  rememberAdminGrant('media-grant', 'media-token', new Date(Date.now() + 60_000).toISOString());
  createObjectURL.mockReset().mockImplementation(blob => blob instanceof File ? 'blob:selected' : 'blob:saved');
  revokeObjectURL.mockClear();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL;
    static revokeObjectURL = revokeObjectURL;
  });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  clearAdminGrant();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('previews a saved and selected map, keeps a rejected replacement ready to retry, and submits explicit removal', async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/admin/cases')) return Response.json({ cases: [gameCase], next_cursor: null });
    if (url.endsWith('/admin/cases/1')) {
      const body = init?.body as FormData;
      return body.get('clear_map') === '1'
        ? Response.json({ message: 'Saved', case: { id: 1 } })
        : Response.json({ message: 'Invalid map', errors: { map: ['Choose a valid map.'] } }, { status: 422 });
    }
    return new Response('png', { headers: { 'Content-Type': 'image/png' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  renderEditor(<CaseForm />);

  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  expect(await screen.findByRole('img', { name: 'Case map' })).toHaveAttribute('src', 'blob:saved');
  expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/admin/case-media/1/'), expect.objectContaining({
    headers: expect.objectContaining({ Authorization: 'Bearer media-token', 'X-Admin-Grant': 'media-grant' }),
  }));
  const input = screen.getByLabelText('Case map');
  expect(input).toHaveAccessibleDescription('JPEG, PNG or WebP. Up to 4 MiB and 4096 × 4096 pixels. Minimum artwork size: 1280 × 720 pixels.');
  expect(input).toHaveAttribute('accept', '.jpg,.jpeg,.png,.webp');
  const upload = new File(['replacement'], 'map.png', { type: 'image/png' });
  fireEvent.change(input, { target: { files: [upload] } });
  expect(await screen.findByRole('img', { name: 'Case map' })).toHaveAttribute('src', 'blob:selected');
  const save = screen.getByRole('button', { name: 'Update Case' });
  fireEvent.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose a valid map.');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('img', { name: 'Case map' })).toHaveAttribute('src', 'blob:selected');
  const writes = () => fetchMock.mock.calls.filter(([url]) => url.endsWith('/admin/cases/1'))
    .map(([, init]) => init?.body as FormData);
  expect(writes()[0].get('map')).toBe(upload);
  expect(writes()[0].has('map_url')).toBe(false);

  fireEvent.click(screen.getByRole('checkbox', { name: 'Remove saved map' }));
  expect(screen.queryByRole('img', { name: 'Case map' })).toBeNull();
  fireEvent.click(save);
  await waitFor(() => expect(writes()).toHaveLength(2));
  expect(writes()[1].get('clear_map')).toBe('1');
  expect(writes()[1].has('map')).toBe(false);
  await waitFor(() => expect(input).not.toHaveAttribute('aria-invalid'));
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:selected');
});

it.each([
  ['image', 'img_url', 'Evidence Image', 'img', 'image/png', 'png'],
  ['audio', 'audio_url', 'Audio Recording', 'audio', 'audio/wav', 'wav'],
] as const)('uses authorized and local previews for %s evidence and shows failed saves inline', async (type, urlField, label, element, mime, extension) => {
  const ref = '/api/case-media/1/' + 'b'.repeat(64) + '.' + extension;
  const saved = authorEvidence({
    id: 7, case_id: 1, title: 'Saved evidence', evidence_type: type,
    is_initial: true, is_vital_for_conviction: false, metadata: null, [urlField]: ref,
  });
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async url => url.endsWith('/admin/evidences/7')
    ? Response.json({ message: 'Invalid evidence', errors: { [type]: ['Choose a valid attachment.'] } }, { status: 422 })
    : new Response('media', { headers: { 'Content-Type': mime } }));
  vi.stubGlobal('fetch', fetchMock);

  renderEditor(<EvidenceForm />, [saved]);
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  const preview = () => element === 'img' ? screen.findByRole('img', { name: label })
    : screen.findByLabelText(label, { selector: 'audio' });
  expect(await preview()).toHaveAttribute('src', 'blob:saved');
  const file = new File(['replacement'], 'evidence.' + extension, { type: mime });
  const input = screen.getByLabelText(label, { selector: 'input' });
  expect(input).toHaveAccessibleDescription(type === 'audio'
    ? 'MP3, Ogg or WAV. Up to 10 MiB.'
    : expect.stringContaining('JPEG, PNG or WebP. Up to 4 MiB and 4096 × 4096 pixels.'));
  if (type === 'audio') {
    const oversized = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.wav', { type: mime });
    fireEvent.change(input, { target: { files: [oversized] } });
    expect(screen.getByRole('alert')).toHaveTextContent('Choose an audio file that is 10 MiB or smaller.');
    expect(input).toHaveAccessibleDescription(expect.stringContaining('Choose an audio file that is 10 MiB or smaller.'));
  }
  fireEvent.change(input, { target: { files: [file] } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(await preview()).toHaveAttribute('src', 'blob:selected');
  fireEvent.click(screen.getByRole('button', { name: 'Update Evidence' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose a valid attachment.');
  const body = fetchMock.mock.calls.find(([url]) => url.endsWith('/admin/evidences/7'))?.[1]?.body as FormData;
  expect(body.get(type)).toBe(file);
  expect(body.has(urlField)).toBe(false);
  expect(await preview()).toHaveAttribute('src', 'blob:selected');
});
