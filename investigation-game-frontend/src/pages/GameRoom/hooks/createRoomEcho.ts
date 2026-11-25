import Echo, { type EchoOptions } from 'laravel-echo';
import Pusher from 'pusher-js';
import { ENV } from '@/config/env';
import { getToken, handleUnauthorized } from '@/services/request';

export function createRoomEcho(token: string | null, signal: AbortSignal) {
  if (!token) return;

  const authEndpoint = `${ENV.API_BASE_URL}/api/broadcasting/auth`;
  const authorizer: NonNullable<EchoOptions<'pusher'>['authorizer']> = channel => ({
    authorize(socketId, callback) {
      const isCurrent = () => !signal.aborted && getToken() === token;
      const retired = () => callback(new Error('Room subscription ended'), null);
      if (!isCurrent()) {
        retired();
        return;
      }
      void fetch(authEndpoint, {
        method: 'POST',
        signal,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ socket_id: socketId, channel_name: channel.name }),
      }).then(async response => {
        if (!isCurrent()) throw new Error('Room subscription ended');
        if (!response.ok) {
          if (response.status === 401) handleUnauthorized(token);
          throw new Error(`Broadcast authorization failed (${response.status})`);
        }
        return response.json();
      }).then(data => {
        if (isCurrent()) callback(null, data);
        else retired();
      }, error => callback(error instanceof Error ? error : new Error('Broadcast authorization failed'), null));
    },
  });

  const connection = { Pusher, authorizer, authEndpoint, withoutInterceptors: true };
  return ENV.PUSHER_APP_KEY
    ? new Echo({
      ...connection,
      broadcaster: 'pusher',
      key: ENV.PUSHER_APP_KEY,
      cluster: ENV.PUSHER_APP_CLUSTER,
      forceTLS: true,
    })
    : new Echo({
      ...connection,
      broadcaster: 'reverb',
      key: ENV.REVERB_APP_KEY,
      wsHost: ENV.REVERB_HOST,
      wsPort: ENV.REVERB_PORT,
      wssPort: ENV.REVERB_PORT,
      forceTLS: ENV.REVERB_SCHEME === 'https',
      enabledTransports: ['ws', 'wss'],
    });
}
