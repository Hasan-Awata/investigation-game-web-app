import { useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { RoomDataContext } from '@/context/RoomContext.shared';
import { RoomMediaCacheContext } from '@/context/RoomMediaCacheContext';
import { getToken, requestBlob } from '@/services/request';
import { getAdminGrant, subscribeAdminGrant } from '@/services/adminGrant';
import { caseMediaPath, roomImageKey, roomMediaEndpoint } from '@/services/caseMediaEndpoint';
import type { ImageDimensions, RoomMediaState } from '@/services/roomMediaCache';

const isCaseMediaType = (type: string) => /^(?:image\/(?:jpeg|png|webp)|audio\/(?:mpeg|ogg|wav))$/.test(type);
const emptyMedia: RoomMediaState = { url: '', pending: false };

export function useCaseMedia(source?: string | null, admin = false): string {
  return useCaseMediaState(source, admin).url;
}

export function useCaseMediaState(source?: string | null, admin = false, evidenceId?: number) {
  return useMediaResolution(source, admin, evidenceId, false).media;
}

export function useRoomImageState(source?: string | null, evidenceId?: number, admin = false) {
  return useMediaResolution(source, admin, evidenceId, true).media;
}

export function useEvidenceImageState(source: string) {
  const { media, cache, cachedEndpoint } = useMediaResolution(source, false, undefined, true);
  const setDimensions = useCallback((url: string, dimensions?: ImageDimensions) => {
    if (cachedEndpoint) cache?.setImageDimensions(cachedEndpoint, url, dimensions);
  }, [cache, cachedEndpoint]);
  return { ...media, setDimensions };
}

function useMediaResolution(source: string | null | undefined, admin: boolean, evidenceId: number | undefined, image: boolean) {
  const roomId = useContext(RoomDataContext)?.room.id;
  const cache = useContext(RoomMediaCacheContext);
  const grant = useSyncExternalStore(subscribeAdminGrant, () => getAdminGrant(getToken())?.credential);
  const path = caseMediaPath(source);
  const endpoint = path && (admin ? grant && `/admin${path}` : roomId ? roomMediaEndpoint(source, roomId, evidenceId) : path);
  const cachedEndpoint = !admin && cache && roomId === cache.roomId
    ? image ? roomImageKey(source, roomId, evidenceId) : endpoint
    : undefined;
  const subscribe = useCallback((listener: () => void) =>
    cache && cachedEndpoint ? cache.subscribe(cachedEndpoint, listener) : () => {}, [cache, cachedEndpoint]);
  const snapshot = useCallback(() =>
    cache && cachedEndpoint ? cache.getSnapshot(cachedEndpoint) : emptyMedia, [cache, cachedEndpoint]);
  const cachedMedia = useSyncExternalStore(subscribe, snapshot);
  const [object, setObject] = useState<{ endpoint: string; url: string; grant?: string; signal: AbortSignal }>();

  useEffect(() => {
    if (!endpoint || cachedEndpoint) return;
    const controller = new AbortController();
    let url: string | undefined;
    void requestBlob(endpoint, { signal: controller.signal }, isCaseMediaType).then(result => {
      if (!controller.signal.aborted) {
        if (result.isSuccess) url = URL.createObjectURL(result.value);
        setObject({ endpoint, url: url ?? '', grant: admin ? grant : undefined, signal: controller.signal });
      }
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [admin, cachedEndpoint, endpoint, grant]);

  let media: RoomMediaState;
  if (cachedEndpoint) media = cachedMedia;
  else if (!path) media = { url: source ?? '', pending: false };
  else if (object && !object.signal.aborted && object.endpoint === endpoint && object.grant === (admin ? grant : undefined)) {
    media = { url: object.url, pending: false };
  } else media = { url: '', pending: Boolean(endpoint) };
  return { media, cache, cachedEndpoint };
}
