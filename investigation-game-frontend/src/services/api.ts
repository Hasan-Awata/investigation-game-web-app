import { type Result, success } from '../utils/Result';
import type { GameRoom } from '../types';
import { request, getToken } from './request';
import { ENV } from '@/config/env';
import { messageResponse } from './accountContract';
import { caseDiscovery, playerCase, groupResponse, inspectionResponse, investigationResponse, resumableRooms, roomAcknowledgement, roomPageRegistration, roomSnapshot, verdictResponse, voteResponse } from './roomContract';
import { invalid, object, type Decoder } from './decode';

export type SubmitSuspectVerdictResponse = ReturnType<typeof verdictResponse>;
export type InvestigationRequestResponse = ReturnType<typeof investigationResponse>;
export const fetchCases = (cursor: string | null, signal: AbortSignal) =>
  request(cursor ? '/cases?' + new URLSearchParams({ cursor }) : '/cases', caseDiscovery, { signal });

export const fetchCase = (id: string, signal: AbortSignal) =>
  request('/cases/' + encodeURIComponent(id), object({ case: playerCase }), { signal });

export const fetchResumableRooms = (beforeId: number | null, signal: AbortSignal) =>
  request(
    beforeId === null ? '/rooms/resumable' : `/rooms/resumable?before_id=${beforeId}`,
    resumableRooms,
    { signal },
  );

export const createRoom = async (caseId: number) => {
  const result = await request('/rooms', roomAcknowledgement, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ case_id: caseId }),
  });
  return result.isSuccess ? success(result.value.room) : result;
};

export const joinRoom = async (inviteCode: string, signal?: AbortSignal) => {
  const result = await request('/rooms/join', roomAcknowledgement, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ invite_code: inviteCode }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
  });
  return result.isSuccess ? success(result.value.room) : result;
};

export const registerRoomPage = (inviteCode: string, signal: AbortSignal) =>
  request('/rooms/join', roomPageRegistration, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ invite_code: inviteCode, register_page: true }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });

export const restartRoom = async (caseId: number, inviteCode: string) => {
  const result = await request('/rooms/restart', roomAcknowledgement, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ case_id: caseId, invite_code: inviteCode }),
    signal: AbortSignal.timeout(15_000),
  });
  return result.isSuccess ? success(result.value.room) : result;
};

export const fetchRoomState = async (roomId: number, signal?: AbortSignal): Promise<Result<GameRoom>> => {
  const result = await request(`/rooms/${roomId}`, value => {
    const snapshot = roomSnapshot(value);
    return snapshot.room.id === roomId ? snapshot : invalid();
  }, { signal });
  return result.isSuccess ? success(result.value.room) : result;
};

export const lockVote = (roomId: number, questionId: number, choiceId: number) =>
  request(`/rooms/${roomId}/questions/${questionId}/vote`, voteResponse, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ choice_id: choiceId }),
  });

export const startEncounterGroup = (roomId: number, levelId: number) =>
  request(`/rooms/${roomId}/levels/${levelId}/start`, groupResponse, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });

export const joinEncounterGroup = (roomId: number, groupId: number) =>
  request(`/rooms/${roomId}/encounter-groups/${groupId}/join`, groupResponse, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
  });

export const clearVote = (roomId: number, questionId: number) =>
  request(`/rooms/${roomId}/questions/${questionId}/vote`, groupResponse, { method: 'DELETE' });

async function submitRoomAttempt<T>(path: string, decode: Decoder<T>, payload: object): Promise<Result<T>> {
  const token = getToken();
  const body = JSON.stringify({ ...payload, attempt_id: crypto.randomUUID() });
  const send = () => request(path, decode, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  const result = await send();
  return !result.isSuccess && result.status === undefined && result.kind === undefined && token === getToken() ? send() : result;
}

export const submitSuspectVerdict = async (
  roomId: number,
  guiltyCharacterIds: number[]
): Promise<Result<SubmitSuspectVerdictResponse>> => {
  return submitRoomAttempt(`/rooms/${roomId}/suspects/submit`, verdictResponse, {
    guilty_character_ids: guiltyCharacterIds,
  });
};

export const submitInvestigationRequest = async (
  roomId: number,
  payload: { requestId: number; evidenceIds?: number[]; characterIds?: number[] }
): Promise<Result<InvestigationRequestResponse>> => {
  return submitRoomAttempt(`/rooms/${roomId}/investigate`, investigationResponse, {
    request_id: payload.requestId,
    evidence_ids: payload.evidenceIds ?? [],
    character_ids: payload.characterIds ?? [],
  });
};

export const inspectLocation = (roomId: number, choiceId: number) =>
  request(`/rooms/${roomId}/inspect`, value => {
    const result = inspectionResponse(value);
    return result.inspection.room_id === roomId && result.inspection.choice_id === choiceId ? result : invalid();
  }, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ choice_id: choiceId }),
  });

export const leaveRoom = (roomId: number) =>
  request(`/rooms/${roomId}/leave`, messageResponse, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });

export const removeRoomParticipant = (roomId: number, membershipId: number): Promise<Result<{ message: string }>> =>
  request(`/rooms/${roomId}/members/${membershipId}`, messageResponse, { method: 'DELETE' });

/**
 * Browser departure preserves lone-host sessions and migrates multiplayer hosts.
 *
 * Runs on `pagehide` so a host who closes the tab without the exit modal
 * still triggers host migration. `keepalive: true` lets the request survive
 * navigation; `sendBeacon` cannot carry the Bearer token header, so a
 * fetch-with-keepalive is the only transport that satisfies the auth guard.
 * Fire-and-forget: failures are intentionally swallowed (the caller is being
 * torn down, there is nobody to show an error to).
 */
export const leaveRoomBeacon = async (roomId: number, departureGeneration: string, token: string): Promise<void> => {
  try {
    await fetch(`${ENV.API_URL}/rooms/${roomId}/leave`, {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ reason: 'pagehide', departure_generation: departureGeneration }),
      keepalive: true,
    });
  } catch {
    // Intentionally silent â€” cannot surface feedback during unload.
  }
};
