import type { GameRoom } from '@/types';
import type { RoomRecordPayload } from './roomContract';
import { readTemplate, templateDefinition } from '@/features/evidence/presentation/catalog';
import { assetUrl } from '@/utils/assetUrl';
import { browserImageSource, isImageEndpoint, roomImageKey, roomMediaEndpoint } from './caseMediaEndpoint';

interface LoadedMediaRecords {
  mapUrl?: string | null;
  levels: RoomRecordPayload<'level'>[];
  questions: RoomRecordPayload<'question'>[];
  evidence: RoomRecordPayload<'evidence'>[];
  characters: RoomRecordPayload<'character'>[];
}

export function roomMediaSnapshot(room: Pick<GameRoom, 'id' | 'game_case' | 'accumulated_evidences' | 'accumulated_characters'>, loaded?: LoadedMediaRecords) {
  const allowed = new Set<string>();
  const add = (source?: string | null, evidenceId?: number) => {
    const endpoint = roomMediaEndpoint(source, room.id, evidenceId);
    if (endpoint) allowed.add(endpoint);
    return endpoint;
  };
  const addImage = (source?: string | null, evidenceId?: number) => {
    const key = roomImageKey(source, room.id, evidenceId);
    if (key) allowed.add(key);
    return key && (browserImageSource(key) || isImageEndpoint(key)) ? key : undefined;
  };

  const cover = addImage(room.game_case?.img_url);
  const mapUrl = loaded ? loaded.mapUrl : room.game_case?.map_url;
  const map = addImage(mapUrl && assetUrl(mapUrl));
  const levels = loaded?.levels ?? room.game_case?.zones?.flatMap(zone => zone.levels ?? []) ?? [];
  const questions = loaded?.questions ?? room.game_case?.zones?.flatMap(zone =>
    (zone.levels ?? []).flatMap(level => level.questions ?? [])) ?? [];
  for (const level of levels) add(level.img_url);
  for (const question of questions) add(question.img_url);

  const evidencePhotos = new Map<number, string[]>();
  for (const evidence of loaded?.evidence ?? room.accumulated_evidences ?? []) {
    const photos = new Set<string>();
    const metadataUrl = evidence.metadata && 'url' in evidence.metadata ? evidence.metadata.url : undefined;
    add(evidence.img_url);
    add(evidence.audio_url);
    const fallback = typeof metadataUrl === 'string' ? metadataUrl : '';
    add(fallback);
    if (evidence.evidence_type === 'image') {
      const image = addImage(assetUrl(evidence.img_url || fallback));
      if (image) photos.add(image);
    }

    const template = readTemplate(evidence.metadata);
    const definition = template && templateDefinition(template.id, template.version);
    if (template && definition) {
      for (const field of definition.fields) {
        const value = template.values[field.key];
        if (field.kind === 'image' && typeof value === 'string') {
          const endpoint = add(value);
          if (endpoint && isImageEndpoint(endpoint)) photos.add(endpoint);
        }
        if (field.kind === 'rows' && Array.isArray(value)) {
          for (const column of field.fields) {
            if (column.kind !== 'image') continue;
            for (const row of value) {
              if (!row[column.key]) continue;
              const image = addImage(assetUrl(row[column.key]), evidence.id);
              if (image) photos.add(image);
            }
          }
        }
      }
    }
    evidencePhotos.set(evidence.id, [...photos]);
  }

  const portraits = new Map<number, string[]>();
  for (const character of loaded?.characters ?? room.accumulated_characters ?? []) {
    const portrait = addImage(character.img_url);
    portraits.set(character.id, portrait ? [portrait] : []);
  }

  return { allowed, cover, map, evidencePhotos, portraits };
}

export type RoomMediaSnapshot = ReturnType<typeof roomMediaSnapshot>;

export function newlyReleasedPhotos(previous: RoomMediaSnapshot, current: RoomMediaSnapshot) {
  const released = new Set<string>();
  const collect = (before: ReadonlyMap<number, string[]>, after: ReadonlyMap<number, string[]>) => {
    for (const [id, photos] of [...after].sort(([first], [second]) => first - second)) {
      if (!before.has(id)) photos.forEach(photo => released.add(photo));
    }
  };
  collect(previous.evidencePhotos, current.evidencePhotos);
  collect(previous.portraits, current.portraits);
  return released;
}
