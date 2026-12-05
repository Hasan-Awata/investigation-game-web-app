const privateMedia = /^(?:https?:\/\/[^/]+)?\/?api(\/case-media\/[1-9]\d*\/[a-f\d]{64}\.(?:jpe?g|png|webp|ogg|mp3|wav))$/;

export const caseMediaPath = (source?: string | null) => source?.trim().match(privateMedia)?.[1];
export const isImageEndpoint = (endpoint: string) => /\.(?:jpe?g|png|webp)$/.test(endpoint.split('?', 1)[0]);

export function roomMediaEndpoint(source: string | null | undefined, roomId: number, evidenceId?: number) {
  const path = caseMediaPath(source);
  return path && `${path}?room=${roomId}${evidenceId ? `&evidence=${evidenceId}` : ''}`;
}

const browserImagePrefix = 'image:';

export function roomImageKey(source: string | null | undefined, roomId: number, evidenceId?: number) {
  const url = source?.trim();
  if (!url) return;
  return roomMediaEndpoint(url, roomId, evidenceId)
    ?? (/^[a-z][a-z\d+.-]*:/i.test(url) && !/^https?:\/\//i.test(url) ? undefined : browserImagePrefix + url);
}

export const browserImageSource = (key: string) => key.startsWith(browserImagePrefix) ? key.slice(browserImagePrefix.length) : undefined;
