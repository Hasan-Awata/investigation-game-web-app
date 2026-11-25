import { type Result, success } from '@/utils/Result';
import { request, requestBlob } from './request';
import { messageResponse } from './accountContract';
import { adminCase, adminLevel, adminZone, importResponse } from './adminContract';
import { list, object, type Decoder } from './decode';
import { reference } from './roomContract';

const adminRequest = <T>(endpoint: string, decode: Decoder<T>, options: RequestInit) =>
  request(`/admin${endpoint}`, decode, options);

const entityWrite = (key: string) => (value: unknown) => {
  object({ [key]: reference })(value);
  return messageResponse(value);
};

// ==========================================
// CASES
// ==========================================
export const fetchAdminCases = async () => {
  const result = await adminRequest('/cases', object({ cases: list(adminCase) }), { method: 'GET' });
  return result.isSuccess ? success(result.value.cases) : result;
};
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
export const fetchAdminZones = async (caseId: string | number) => {
  if (!caseId) return success([]);
  return await adminRequest(`/cases/${caseId}/zones`, list(adminZone), { method: 'GET' });
};

export const createAdminZone = (fd: FormData) => adminRequest('/zones', entityWrite('zone'), { method: 'POST', body: fd });
export const updateAdminZone = (id: number, fd: FormData) => { fd.set('_method', 'PUT'); return adminRequest(`/zones/${id}`, entityWrite('zone'), { method: 'POST', body: fd }); };
export const deleteAdminZone = (id: number) => adminRequest(`/zones/${id}`, messageResponse, { method: 'DELETE' });

// ==========================================
// LEVELS
// ==========================================
export const fetchAdminLevels = async (zoneId: string | number) => {
  if (!zoneId) return success([]);
  return await adminRequest(`/zones/${zoneId}/levels`, list(adminLevel), { method: 'GET' });
};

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
