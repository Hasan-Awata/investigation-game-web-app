import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoom, fetchRoomState, submitSuspectVerdict } from './api';
import { login } from './auth';
import { createAdminQuestion, exportAdminCase, fetchAdminCases, fetchAdminEvidences, fetchAdminCharacters, fetchAdminChoices, fetchAdminQuestions } from './adminApi';
import { caseDiscovery, evidence, inspectionResponse, roomContentResponse, roomUpdate, roomSnapshot, verdictResponse } from './roomContract';
import { authorCharacter, authorEvidence } from './roomContract';
import fixture from './fixtures/player-contract.json';
import adminFixture from './fixtures/admin-contract.json';
import nullableEvidence from './fixtures/nullable-evidence.json';
import { buildNodeFormData } from '@/pages/Admin/utils/questionUtils';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('Laravel-produced player payloads', () => {
  it('decodes public case discovery and keeps the explicit absence of a room', () => {
    const result = caseDiscovery(fixture.discovery);
    expect(result.cases[0].active_room_invite_code).toBeNull();
    expect(result.user.is_admin).toBe(false);
  });

  it('preserves legacy solved statuses in case discovery', () => {
    const cases = [{ ...fixture.discovery.cases[0], user_status: 'solved' }];
    expect(caseDiscovery({ ...fixture.discovery, cases }).cases[0].user_status).toBe('solved');
  });

  it('uses a room reference for membership acknowledgements and the projection for state', async () => {
    localStorage.setItem('auth_token', 'test-token');
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json(fixture.acknowledgement))
      .mockResolvedValueOnce(Response.json(fixture.active)));
    expect(await createRoom(1)).toEqual({ isSuccess: true, value: { id: 1, invite_code: 'FIX123' } });
    const result = await fetchRoomState(1);
    expect(result.isSuccess).toBe(true);
    if (!result.isSuccess) throw new Error(result.errorMessage);
    expect(result.value.unlocked_levels).toEqual([{ id: 1, zone_id: 1 }]);
    expect(result.value.released_evidence_ids).toEqual([1]);
    expect(result.value.released_characters).toEqual([{ id: 1, zone_id: 1, current_status: 'available' }]);
    expect(result.value.users?.[0].user).not.toHaveProperty('email');
    expect(result.value.game_case).not.toHaveProperty('zones');
    expect(result.value).not.toHaveProperty('accumulated_evidences');
  });

  it('decodes room snapshots without procedure collections or level gate fields', () => {
    const { room: active } = roomSnapshot(fixture.active);
    const { room: terminal } = roomSnapshot(fixture.terminal);
    for (const room of [active, terminal]) {
      expect(room).not.toHaveProperty('procedural_requests');
      expect(room).not.toHaveProperty('completed_requests');
      expect(room).not.toHaveProperty('filed_requests');
      expect(room.game_case).not.toHaveProperty('zones');
    }
    expect(active.available_location_point_ids).toEqual([1]);
    expect(active.inspections).toEqual([]);
    expect(terminal.inspections?.map(({ choice_id }) => choice_id)).toEqual([1, 2]);
    expect(active.released_evidence_ids).toEqual([1]);
    expect(active.released_characters.map(({ id }) => id)).toEqual([1]);
    expect(roomSnapshot(fixture.stateOnly).room.game_case).toBeUndefined();
  });

  it('decodes authorized content without authoring fields', () => {
    const content = roomContentResponse(fixture.content);
    expect(content.records).toHaveLength(4);
    expect(content.records.find(record => record.kind === 'character')?.payload).not.toHaveProperty('statement');
    expect(content.records.find(record => record.kind === 'dossier')?.payload).toMatchObject({ statement: 'I arrived at nine.' });
    expect(content.records.find(record => record.kind === 'point')?.payload).not.toHaveProperty('outcomes');
  });

  it('agrees on inspections and unlocks across HTTP and realtime', () => {
    const { inspection } = inspectionResponse(fixture.inspection);
    const update = roomUpdate(fixture.inspectionEvent);
    expect(update).toEqual(inspectionResponse(fixture.inspection).update);
    expect(update.patch.inspections).toEqual([inspection]);
    expect(update.patch.available_location_point_ids).toEqual([1, 2]);
    expect(update.content?.changed).toHaveProperty('point:2');

    const unlock = roomUpdate(fixture.unlock);
    expect(unlock.patch.released_evidence_ids).toEqual([1, 2]);
    expect(unlock.content?.changed).toHaveProperty('evidence:2');
    expect(unlock.patch).not.toHaveProperty('unlocked_evidences');
  });

  it('agrees on Management Trust and terminal state across HTTP and realtime', () => {
    const verdict = verdictResponse(fixture.verdict);
    expect(verdict).toMatchObject({ status: 'failed', management_trust: 75, trust_loss: 25 });
    const trust = roomUpdate(fixture.trust);
    expect(trust).toEqual(verdict.update);
    expect(trust.patch.management_trust).toBe(75);
    expect(trust.notice).toEqual({ type: 'trust', loss: 25, reason: 'verdict' });
    const { room: terminal } = roomSnapshot(fixture.terminal);
    const transition = roomUpdate(fixture.transition);
    expect(transition.patch.final_stats).toEqual(terminal.final_stats);
    expect(transition.patch.status).toBe(terminal.status);
    expect(transition.room_revision).toBe(terminal.room_revision);
  });
});

it.each([{ zone_id: undefined }, { zone_id: '1' }, { zone_id: 5 }, { current_status: 'hidden' }])(
  'rejects invalid character release references %o',
  fields => {
    const room = fixture.active.room;
    expect(() => roomSnapshot({ room: {
      ...room, released_characters: [{ ...room.released_characters[0], ...fields }],
    } })).toThrow('invalid response');
  },
);

it('rejects duplicate characters and checks release relationships', () => {
  const room = fixture.active.room;
  expect(() => roomSnapshot({ room: { ...room, released_characters: room.released_characters.concat(room.released_characters) } }))
    .toThrow('invalid response');
  expect(() => roomSnapshot({ room: { ...room, unlocked_levels: [] } })).toThrow('invalid response');
});

it.each([0, '1', -1])('rejects a player update revision of %s', room_revision => {
  expect(() => roomUpdate({ ...fixture.unlock, room_revision })).toThrow('invalid response');
});

it('rejects a malformed nested snapshot as a single response', async () => {
  localStorage.setItem('auth_token', 'test-token');
  const room = { ...fixture.active.room, unlocked_levels: [{ id: 1 }, { id: '2' }] };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ room })));
  expect(await fetchRoomState(1)).toMatchObject({ isSuccess: false, kind: 'invalid-response' });
});

it('keeps credentials untouched on a malformed successful login envelope', async () => {
  localStorage.setItem('auth_token', 'previous-token');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    message: 'Logged in', token: 'replacement', user: { ...fixture.discovery.user, is_admin: 'false' },
  })));
  expect(await login('host@example.test', 'password')).toMatchObject({ isSuccess: false, kind: 'invalid-response' });
  expect(localStorage.getItem('auth_token')).toBe('previous-token');
});

it.each([new Response('{'), new Response(null, { status: 204 }), Response.json({ status: 'unknown' })])(
  'rejects malformed submission acknowledgements without replay',
  async response => {
    localStorage.setItem('auth_token', 'test-token');
    const fetch = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetch);
    expect(await submitSuspectVerdict(1, [1]))
      .toMatchObject({ isSuccess: false, kind: 'invalid-response' });
    expect(fetch).toHaveBeenCalledOnce();
  },
);

it('rejects an unexpected successful export media type', async () => {
  localStorage.setItem('auth_token', 'test-token');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ message: 'Unexpected' })));
  expect(await exportAdminCase(1)).toMatchObject({ isSuccess: false, kind: 'invalid-response' });
});

it('rejects legacy paper and malformed versioned templates', () => {
  const photo = fixture.content.records.find(record => record.kind === 'evidence')!.payload;
  const legacy = { doc: { blocks: [{ type: 'prose', props: { html: 'Legacy text' } }] } };
  expect(() => evidence({ ...photo, evidence_type: 'document', metadata: legacy })).toThrow('invalid response');
  expect(() => evidence({
    ...photo, evidence_type: 'document', metadata: { template: { id: 'report', version: 1, values: { author: false } } },
  })).toThrow('invalid response');
});

it('normalizes Laravel-accepted nullable evidence on every shared read boundary', () => {
  const photo = fixture.content.records.find(record => record.kind === 'evidence')!.payload;
  const items = [
    { ...photo, evidence_type: 'document', metadata: nullableEvidence.paper },
    { ...photo, id: 2, evidence_type: 'document', metadata: nullableEvidence.statement },
  ];
  const expected = [
    { template: { id: 'background_check', version: 4, values: { subject: 'Fixture Subject', arrests: [{ description: 'Fixture entry' }] } } },
    { template: { id: 'statement', version: 1, values: { transcript: [{ speaker: 'Witness', text: 'Fixture transcript' }] } } },
  ];
  expect(roomContentResponse({
    records: items.map(item => ({ kind: 'evidence', id: item.id, payload: item })),
  }).records.map(record => record.kind === 'evidence' && record.payload.metadata)).toEqual(expected);
  expect(items.map(item => authorEvidence({
    ...item, is_vital_for_conviction: true,
  })).map(item => item.metadata)).toEqual(expected);
  expect(evidence({ ...items[0], metadata: { template: { id: 'report', version: 1, values: { rows: [[]] } } } }))
    .toMatchObject({ metadata: { template: { values: { rows: [{}] } } } });
});

it('preserves private authoring fields and normalizes values round-tripped through multipart', async () => {
  localStorage.setItem('auth_token', 'test-token');
  const form = buildNodeFormData({
    level_id: '1', text: 'Fixture question', store_locally: false,
    choices: [{
      text: '10,20 | Continue', requirements: { required_evidence: [1] },
      outcomes: { next_question_id: 1, character_updates: [{ id: 1, is_unlocked: true }] },
    }],
  });
  expect(form.get('choices[0][outcomes][character_updates][0][is_unlocked]')).toBe('1');
  const choicesFixture = structuredClone(adminFixture.choices);
  const reveal = choicesFixture.choices[0].outcomes.character_updates[0];
  const wireUpdate = { ...reveal, is_unlocked: '1' };
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json(adminFixture.authored, { status: 201 }))
    .mockResolvedValueOnce(Response.json(adminFixture.catalog))
    .mockResolvedValueOnce(Response.json(adminFixture.evidences))
    .mockResolvedValueOnce(Response.json(adminFixture.characters))
    .mockResolvedValueOnce(Response.json(adminFixture.questions))
    .mockResolvedValueOnce(Response.json({
      ...choicesFixture, choices: choicesFixture.choices.map(choice => ({
        ...choice, outcomes: { ...choice.outcomes, character_updates: [wireUpdate] },
      })),
    })));
  expect(await createAdminQuestion(form)).toMatchObject({ isSuccess: true });
  const signal = new AbortController().signal;
  expect(await fetchAdminCases(null, signal)).toMatchObject({ rows: [{ is_published: false }], next_cursor: null });
  const evidence = await fetchAdminEvidences('1')(null, signal);
  const characters = await fetchAdminCharacters('1')(null, signal);
  const questions = await fetchAdminQuestions('1')(null, signal);
  const choices = await fetchAdminChoices('1')(null, signal);
  expect(evidence.rows[0].is_vital_for_conviction).toBe(true);
  expect(characters.rows[0]).toMatchObject({
    zone_id: 1, statement: 'I arrived at nine.\n\nكان الباب مفتوحًا.', is_guilty: true, default_status: 'fled',
  });
  expect(questions.rows[0]).toMatchObject({ id: choices.rows[0].question_id });
  expect(choices.rows[0]).toMatchObject({
    requirements: { required_evidence: [1] },
    outcomes: { next_question_id: 1, character_updates: [{ id: 1, is_unlocked: true }] },
  });
});

it.each([{ zone_id: undefined }, { zone_id: 0 }, { statement: undefined }, { statement: '\u00a0\n' }])(
  'rejects malformed authored character fields %o',
  fields => expect(() => authorCharacter({ ...adminFixture.characters.characters[0], ...fields })).toThrow(),
);

it.each([-1, 0.5, '350', undefined])('rejects malformed catalog cents %s', price => {
  const cases = [{ ...fixture.discovery.cases[0], price_usd_cents: price }];
  expect(() => caseDiscovery({ ...fixture.discovery, cases })).toThrow();
});
