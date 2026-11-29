import { type Result } from '@/utils/Result';
import { request, requestBlob } from './request';
import { messageResponse } from './accountContract';
import { adminCaseRow, adminChoiceRow, adminInvestigationRow, adminLevelRow, adminQuestionRow, adminZoneRow, importResponse } from './adminContract';
import { id, isRecord, invalid, list, nonempty, nullable, object, string, type Decoder } from './decode';
import { authorCharacter, authorEvidence, reference } from './roomContract';

export const adminRequest = <T>(endpoint: string, decode: Decoder<T>, options: RequestInit) =>
  request(`/admin${endpoint}`, decode, options);

const entityWrite = (key: string) => (value: unknown) => {
  object({ [key]: reference })(value);
  return messageResponse(value);
};

// ==========================================
// CASES
// ==========================================
function pageReader<T>(path: string, field: string, decode: Decoder<T>) {
  const readRows = list(decode);
  const readMeta = object({ next_cursor: nullable(nonempty) });
  const readPage = (value: unknown) => {
    if (!isRecord(value)) return invalid();
    return { rows: readRows(value[field]), next_cursor: readMeta(value).next_cursor };
  };

  return async (cursor: string | null, signal: AbortSignal) => {
    const suffix = cursor ? '?' + new URLSearchParams({ cursor }) : '';
    const result = await adminRequest(path + suffix, readPage, { signal });
    if (!result.isSuccess) throw new Error(result.errorMessage);
    return result.value;
  };
}

export const fetchAdminCases = pageReader('/cases', 'cases', adminCaseRow);
export const fetchAdminZones = (caseId: string) => pageReader('/cases/' + caseId + '/zones', 'zones', adminZoneRow);
export const fetchAdminLevels = (caseId: string) => pageReader('/cases/' + caseId + '/levels', 'levels', adminLevelRow);
export const fetchAdminZoneLevels = (zoneId: string) => pageReader('/zones/' + zoneId + '/levels', 'levels', adminLevelRow);
export const fetchAdminEvidences = (caseId: string) => pageReader('/cases/' + caseId + '/evidences', 'evidences', authorEvidence);
export const fetchAdminCharacters = (caseId: string) => pageReader('/cases/' + caseId + '/characters', 'characters', authorCharacter);
export const fetchAdminRequests = (caseId: string) => pageReader('/cases/' + caseId + '/investigation-requests', 'investigation_requests', adminInvestigationRow);
export const fetchAdminLocationChoices = (caseId: string) => pageReader('/cases/' + caseId + '/location-choices', 'choices', object({ id, text: string }));
export const fetchAdminQuestions = (levelId: string) => pageReader('/levels/' + levelId + '/questions', 'questions', adminQuestionRow);
export const fetchAdminChoices = (levelId: string) => pageReader('/levels/' + levelId + '/choices', 'choices', adminChoiceRow);
export const createAdminCase = (fd: FormData) => adminRequest('/cases', entityWrite('case'), { method: 'POST', body: fd });
export const updateAdminCase = (id: number, fd: FormData) => { fd.set('_method', 'PUT'); return adminRequest(`/cases/${id}`, entityWrite('case'), { method: 'POST', body: fd }); };
export const deleteAdminCase = (id: number) => adminRequest(`/cases/${id}`, messageResponse, { method: 'DELETE' });

/**
 * Import a full case bundle (`case-bundle.zip`) including media. Multipart, so
 * the archive travels as a binary field rather than a JSON string.
 */
export const importAdminCase = (file: File, storeLocally: boolean) => {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('store_locally', storeLocally ? '1' : '0');
  return adminRequest('/cases/import', importResponse, { method: 'POST', body: fd });
};

/**
 * Export a single case (graph + media) as a downloadable ZIP bundle.
 */
export const exportAdminCase = (id: number): Promise<Result<Blob>> => requestBlob(`/admin/cases/${id}/export`, { method: 'GET' }, type => type === 'application/zip');

// ==========================================
// ZONES (Formerly Phases)
// ==========================================
export const createAdminZone = (fd: FormData) => adminRequest('/zones', entityWrite('zone'), { method: 'POST', body: fd });
export const updateAdminZone = (id: number, fd: FormData) => { fd.set('_method', 'PUT'); return adminRequest(`/zones/${id}`, entityWrite('zone'), { method: 'POST', body: fd }); };
export const deleteAdminZone = (id: number) => adminRequest(`/zones/${id}`, messageResponse, { method: 'DELETE' });

// ==========================================
// LEVELS
// ==========================================
export const createAdminLevel = (fd: FormData) => adminRequest('/levels', entityWrite('level'), { method: 'POST', body: fd });
export const updateAdminLevel = (id: number, fd: FormData) => { fd.set('_method', 'PUT'); return adminRequest(`/levels/${id}`, entityWrite('level'), { method: 'POST', body: fd }); };
export const deleteAdminLevel = (id: number) => adminRequest(`/levels/${id}`, messageResponse, { method: 'DELETE' });

// ==========================================
// QUESTIONS (Nodes, Intercepts, Locations)
// ==========================================
export const createAdminQuestion = (fd: FormData) => adminRequest('/questions', entityWrite('question'), { method: 'POST', body: fd });
export const updateAdminQuestion = (id: number, fd: FormData) => { fd.set('_method', 'PUT'); return adminRequest(`/questions/${id}`, entityWrite('question'), { method: 'POST', body: fd }); };
export const deleteAdminQuestion = (id: number) => adminRequest(`/questions/${id}`, messageResponse, { method: 'DELETE' });

// ==========================================
// EVIDENCES
// ==========================================
export const createAdminEvidence = (fd: FormData) => adminRequest('/evidences', entityWrite('evidence'), { method: 'POST', body: fd });
export const updateAdminEvidence = (id: number, fd: FormData) => { fd.set('_method', 'PUT'); return adminRequest(`/evidences/${id}`, entityWrite('evidence'), { method: 'POST', body: fd }); };
export const deleteAdminEvidence = (id: number) => adminRequest(`/evidences/${id}`, messageResponse, { method: 'DELETE' });

// ==========================================
// INVESTIGATION REQUESTS (Combos)
// ==========================================
export const createAdminInvestigationRequest = (fd: FormData) => adminRequest('/investigation-requests', entityWrite('investigation_request'), { method: 'POST', body: fd });
export const updateAdminInvestigationRequest = (id: number, fd: FormData) => { fd.set('_method', 'PUT'); return adminRequest(`/investigation-requests/${id}`, entityWrite('investigation_request'), { method: 'POST', body: fd }); };
export const deleteAdminInvestigationRequest = (id: number) => adminRequest(`/investigation-requests/${id}`, messageResponse, { method: 'DELETE' });

// ==========================================
// CHARACTERS
// ==========================================
export const createAdminCharacter = (fd: FormData) => adminRequest('/characters', entityWrite('character'), { method: 'POST', body: fd });
export const updateAdminCharacter = (id: number, fd: FormData) => { fd.set('_method', 'PUT'); return adminRequest(`/characters/${id}`, entityWrite('character'), { method: 'POST', body: fd }); };
export const deleteAdminCharacter = (id: number) => adminRequest(`/characters/${id}`, messageResponse, { method: 'DELETE' });
