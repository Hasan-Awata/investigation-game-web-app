import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RoomState } from '@/types';
import { InvalidPayload, type Decoder } from '@/services/decode';
import { roomAccessLost, roomRenewal, roomUpdate, type RoomUpdate } from '@/services/roomContract';
import { getToken } from '@/services/request';
import { maxRoomRetryInterval, roomRetryInterval } from '@/services/roomState';
import { createRoomEcho } from './createRoomEcho';

const leaseDuration = 90_000;

interface RoomRealtimeOptions {
  roomId: RoomState['id'] | undefined;
  channelName: string | undefined;
  applyRoomUpdate: (update: RoomUpdate) => void;
  checkRoomAccess: () => Promise<boolean>;
  recoverRevision: (revision: number) => void;
  denyAccess: (message: string) => void;
}

export function useRoomRealtime(options: RoomRealtimeOptions) {
  const { roomId, channelName } = options;
  const { t } = useTranslation();
  const [expired, setExpired] = useState(false);
  const apply = useEffectEvent(options.applyRoomUpdate);
  const checkAccess = useEffectEvent(options.checkRoomAccess);
  const recover = useEffectEvent(options.recoverRevision);
  const loseAccess = useEffectEvent(() => options.denyAccess(t('pages.gameRoom.sessionNotFound')));

  useEffect(() => {
    if (!roomId) return;

    const token = getToken();
    const controller = new AbortController();
    const echo = channelName ? createRoomEcho(token, controller.signal) : undefined;
    const channel = channelName ? echo?.private(channelName) : undefined;
    const current = () => !controller.signal.aborted && getToken() === token;
    const visibleOnline = () => document.visibilityState === 'visible' && navigator.onLine;
    let subscribed = false;
    let renewalDeadline = Date.now() + leaseDuration;
    let accessDeadline = renewalDeadline;
    let nextCheck = Date.now() + roomRetryInterval;
    let interval = roomRetryInterval;
    let timer: number | undefined;
    let checking = false;
    let checkAfterSubscription = false;
    let stopped = false;

    function confirm() {
      accessDeadline = Date.now() + leaseDuration;
      setExpired(false);
    }

    function tick() {
      window.clearTimeout(timer);
      if (!current() || stopped) return;
      const now = Date.now();
      const awaitingRenewal = subscribed && now < renewalDeadline;
      const canCheck = visibleOnline() && !checking && !awaitingRenewal;
      if (now >= accessDeadline) setExpired(true);
      if (canCheck && now >= nextCheck) {
        void runCheck();
      }
      const deadlines = [accessDeadline, ...(awaitingRenewal ? [renewalDeadline] : []),
        ...(canCheck && !checking ? [nextCheck] : [])].filter(deadline => deadline > now);
      if (deadlines.length) timer = window.setTimeout(tick, Math.min(...deadlines) - now);
    }

    async function runCheck(afterSubscription = false) {
      if (!current() || stopped) return;
      if (checking) {
        checkAfterSubscription ||= afterSubscription;
        return;
      }
      checking = true;
      // Let tick schedule the lease expiry even while the HTTP check is pending.
      try {
        const verified = await checkAccess();
        if (!current() || stopped) return;
        if (verified) confirm();
        interval = verified ? roomRetryInterval : Math.min(interval * 2, maxRoomRetryInterval);
      } finally {
        checking = false;
        nextCheck = Date.now() + interval;
        if (checkAfterSubscription) {
          checkAfterSubscription = false;
          void runCheck();
        }
        tick();
      }
    }

    function listen<P>(event: string, decode: Decoder<P>, handle: (payload: P) => void, invalid: () => void = () => {}) {
      channel?.listen(event, (raw: unknown) => {
        if (!current() || stopped) return;
        try {
          handle(decode(raw));
        } catch (error) {
          if (!(error instanceof InvalidPayload)) throw error;
          invalid();
        }
      });
    }

    listen('RoomUpdated', roomUpdate, apply, () => { void runCheck(); });
    listen('.RoomAccessRenewed', roomRenewal, event => {
      if (event.room_id !== roomId) return;
      subscribed = true;
      confirm();
      renewalDeadline = accessDeadline;
      interval = roomRetryInterval;
      recover(event.room_revision);
      tick();
    });
    listen('RoomParticipantRemoved', roomAccessLost, event => {
      if (event.room_id !== roomId) return;
      stopped = true;
      loseAccess();
      tick();
    });
    channel?.subscribed(() => {
      if (!current()) return;
      subscribed = true;
      renewalDeadline = Date.now() + leaseDuration;
      void runCheck(true);
      tick();
    });
    channel?.error(() => {
      subscribed = false;
      tick();
    });
    const unsubscribe = echo?.connector.onConnectionChange(status => {
      if (status === 'connected') return;
      if (subscribed) nextCheck = Date.now() + roomRetryInterval;
      subscribed = false;
      tick();
    });

    window.addEventListener('online', tick);
    window.addEventListener('offline', tick);
    window.addEventListener('pageshow', tick);
    document.addEventListener('visibilitychange', tick);
    tick();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      unsubscribe?.();
      window.removeEventListener('online', tick);
      window.removeEventListener('offline', tick);
      window.removeEventListener('pageshow', tick);
      document.removeEventListener('visibilitychange', tick);
      if (channelName) echo?.leave(channelName);
      echo?.disconnect();
    };
  }, [roomId, channelName]);

  return expired;
}
