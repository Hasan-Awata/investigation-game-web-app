import { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { RoomDataContext } from '@/context/RoomContext.shared';
import { getToken, requestBlob } from '@/services/request';
import { getAdminGrant, subscribeAdminGrant } from '@/services/adminGrant';

const isCaseMediaType = (type: string) => /^(?:image\/(?:jpeg|png|webp)|audio\/(?:mpeg|ogg|wav))$/.test(type);

export function useCaseMedia(source?: string | null, admin = false): string {
  return useCaseMediaState(source, admin).url;
}

export function useCaseMediaState(source?: string | null, admin = false, evidenceId?: number) {
  const roomId = useContext(RoomDataContext)?.room.id;
  const grant = useSyncExternalStore(subscribeAdminGrant, () => getAdminGrant(getToken())?.credential);
  const match = source?.match(/^(?:https?:\/\/[^/]+)?\/api(\/case-media\/[1-9]\d*\/[a-f\d]{64}\.(?:jpe?g|png|webp|ogg|mp3|wav))$/);
  const roomQuery = roomId ? `?room=${roomId}${evidenceId ? `&evidence=${evidenceId}` : ''}` : '';
  const endpoint = match && (!admin || grant) && (admin ? `/admin${match[1]}` : `${match[1]}${roomQuery}`);
  const [object, setObject] = useState<{ endpoint: string; url: string; grant?: string }>();

  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    let url: string | undefined;
    void requestBlob(endpoint, { signal: controller.signal }, isCaseMediaType).then(result => {
      if (!controller.signal.aborted) {
        if (result.isSuccess) url = URL.createObjectURL(result.value);
        setObject({ endpoint, url: url ?? '', grant: admin ? grant : undefined });
      }
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [admin, endpoint, grant]);

  if (!match) return { url: source ?? '', pending: false };
  if (object && object.endpoint === endpoint && object.grant === (admin ? grant : undefined)) {
    return { url: object.url, pending: false };
  }
  return { url: '', pending: Boolean(endpoint) };
}
