import { useEffect, useEffectEvent, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { GlobalFeedback, ToastNotification } from '@/context/RoomContext.shared';
import type { FinalStats, GameRoom } from '@/types';
import { InvalidPayload, type Decoder } from '@/services/decode';
import { roomEvents } from '@/services/roomContract';
import { getToken } from '@/services/request';
import { createRoomEcho } from './createRoomEcho';

interface RoomRealtimeOptions {
  roomId: GameRoom['id'] | undefined;
  channelName: string | undefined;
  patchRoomData: (update: (room: GameRoom) => GameRoom) => void;
  refreshRoomData: (confirmAccess?: boolean) => Promise<void>;
  setGlobalFeedback: (feedback: GlobalFeedback | null) => void;
  setGameOverData: (message: string, stats?: FinalStats) => void;
  addGlobalToast: (toast: Omit<ToastNotification, 'id'>) => void;
  scheduleTimeout: (callback: () => void, delay: number) => void;
}

export function useRoomRealtime({
  roomId,
  channelName,
  patchRoomData,
  refreshRoomData,
  setGlobalFeedback,
  setGameOverData,
  addGlobalToast,
  scheduleTimeout,
}: RoomRealtimeOptions) {
  const { t } = useTranslation();

  // Use the latest callbacks and translations without resubscribing on render.
  const tRef = useRef(t);
  const setGameOverDataRef = useRef(setGameOverData);
  const addGlobalToastRef = useRef(addGlobalToast);
  useEffect(() => {
    tRef.current = t;
    setGameOverDataRef.current = setGameOverData;
    addGlobalToastRef.current = addGlobalToast;
  });

  const reconcile = useEffectEvent((confirmAccess?: boolean) => { void refreshRoomData(confirmAccess); });

  useEffect(() => {
    if (!roomId || !channelName) return;

    const token = getToken();
    const controller = new AbortController();
    const echo = createRoomEcho(token, controller.signal);
    if (!echo) return;
    let active = true;
    const isCurrentSession = () => active && token === getToken();
    let previousStatus = echo.connectionStatus();
    const unsubscribeConnection = echo.connector.onConnectionChange(status => {
      const reconnected = status === 'connected' && previousStatus !== 'connected';
      previousStatus = status;
      if (reconnected && isCurrentSession() && document.visibilityState === 'visible') reconcile();
    });
    const channel = echo.private(channelName);

    function listen<T>(name: string, decode: Decoder<T>, handle: (payload: T) => void) {
      channel.listen(name, (raw: unknown) => {
        if (!isCurrentSession()) return;
        let payload: T;
        try {
          payload = decode(raw);
        } catch (error) {
          if (!(error instanceof InvalidPayload)) throw error;
          reconcile();
          return;
        }
        handle(payload);
      });
    }

    let announcedTrust = 101;
    listen('ManagementTrustChanged', roomEvents.ManagementTrustChanged, event => {
      let isStale = false;
      patchRoomData(oldRoom => {
        isStale = event.management_trust > (oldRoom.management_trust ?? 100);
        return isStale ? oldRoom : { ...oldRoom, management_trust: event.management_trust };
      });
      if (isStale || event.management_trust >= announcedTrust) return;
      announcedTrust = event.management_trust;
      addGlobalToastRef.current({
        type: 'system',
        title: tRef.current('gameRoom.managementTrust'),
        icon: 'error',
        message: tRef.current('gameRoom.trustLoss.' + event.reason, {
          loss: event.trust_loss,
          remaining: event.management_trust,
        }),
      });
    });

    listen('LevelTransitioned', roomEvents.LevelTransitioned, e => {
      if (e.room_id !== roomId || e.room_patch.status !== e.status) {
        reconcile();
        return;
      }
      if (e.message) {
        if (e.status === 'active') {
          setGlobalFeedback({
            type: 'success',
            title: tRef.current('pages.gameRoom.departmentUpdate'),
            message: e.message
          });
          scheduleTimeout(() => setGlobalFeedback(null), 4000);
        } else {
          setGameOverDataRef.current(e.message, e.stats ?? undefined);
        }
      }

      patchRoomData((oldRoom: GameRoom) => {
        return {
          ...oldRoom,
          status: oldRoom.status === 'active' ? e.status : oldRoom.status,
          final_stats: oldRoom.final_stats ?? e.stats,
        };
      });
      if (e.status !== 'active') reconcile();
    });

    const announcedReveals = new Set<number>();
    listen('ItemsUnlocked', roomEvents.ItemsUnlocked, event => {
      const { character_updates: updates, released_evidence_ids, unlocked_levels } = event;
      const byId = new Map(updates.map(update => [update.id, update]));
      let known = new Map<number, { current_status: string }>();
      patchRoomData(oldRoom => {
        const characters = oldRoom.released_characters ?? oldRoom.accumulated_characters ?? [];
        known = new Map(characters.map(character => [character.id, character]));
        return {
          ...oldRoom,
          released_evidence_ids: Array.from(new Set([...(oldRoom.released_evidence_ids ?? []), ...released_evidence_ids])),
          released_characters: oldRoom.released_characters?.map(character => {
            const status = byId.get(character.id)?.status;
            return status === undefined || status === character.current_status
              ? character : { ...character, current_status: status };
          }),
        };
      });
      reconcile(true);
      for (const update of updates) {
        const character = known.get(update.id);
        const newReveal = update.is_unlocked === true && !character && !announcedReveals.has(update.id);
        if (newReveal) {
          announcedReveals.add(update.id);
          addGlobalToastRef.current({
            type: 'character', title: tRef.current('pages.gameRoom.hooks.phase.personOfInterest'),
            message: tRef.current('pages.gameRoom.hooks.phase.personOfInterestMsg'), icon: 'personOfInterest',
          });
        }
        if (update.status === 'deceased' && (newReveal || (character && character.current_status !== 'deceased'))) {
          addGlobalToastRef.current({
            type: 'system', title: tRef.current('pages.gameRoom.hooks.phase.casualtyIdentified', 'Critical Update'),
            message: tRef.current('pages.gameRoom.hooks.phase.casualtyIdentifiedMsg', 'A person of interest has been confirmed deceased.'),
            icon: 'casualtyIdentified',
          });
        }
      }
      if (released_evidence_ids.length) {
        addGlobalToastRef.current({
          type: 'evidence', title: tRef.current('pages.gameRoom.hooks.phase.evidenceRecovered'), icon: 'evidenceRecovered',
          message: tRef.current('pages.gameRoom.hooks.phase.evidenceRecoveredMsg', { count: released_evidence_ids.length }),
        });
      }
      if (unlocked_levels.length) {
        addGlobalToastRef.current({
          type: 'level', title: tRef.current('pages.gameRoom.hooks.phase.phaseUnlocked'),
          message: tRef.current('pages.gameRoom.hooks.phase.phaseUnlockedMsg'), icon: 'phaseUnlocked',
        });
      }
    });

    listen('LocationInspected', roomEvents.LocationInspected, e => {
      if (e.inspection.room_id !== roomId) { reconcile(); return; }
      patchRoomData((oldRoom: GameRoom) => {
        // Idempotent: the inspecting client already has an optimistic copy, so
        // dedupe by choice_id rather than blindly appending.
        const others = (oldRoom.inspections || []).filter(
          i => i.choice_id !== e.inspection.choice_id
        );
        return { ...oldRoom, inspections: [...others, e.inspection] };
      });
      if (!e.inspection.is_dead_end) reconcile();
    });

    listen('RoomParticipantRemoved', roomEvents.RoomParticipantRemoved, () => { reconcile(true); });

    listen('HostMigrated', roomEvents.HostMigrated, e => {
      if (e.room_id !== roomId) { reconcile(); return; }
      let placementFailed = false;
      patchRoomData(room => {
        if (room.host_user_id === e.new_host_id) return room;
        if (!room.users?.some(user => user.user_id === e.new_host_id)) {
          placementFailed = true;
          return room;
        }
        return {
          ...room,
          host_user_id: e.new_host_id,
          users: room.users.filter(user => user.user_id !== room.host_user_id)
            .map(user => user.user_id === e.new_host_id ? { ...user, role: 'host' } : user),
        };
      });
      if (placementFailed) { reconcile(); return; }
      setGlobalFeedback({
        type: 'success',
        title: tRef.current('pages.gameRoom.departmentUpdate', 'Department Update'),
        message: e.message
      });

      scheduleTimeout(() => setGlobalFeedback(null), 5000);
    });

    return () => {
      active = false;
      controller.abort();
      unsubscribeConnection();
      channel.stopListening('ManagementTrustChanged');
      channel.stopListening('LevelTransitioned');
      channel.stopListening('ItemsUnlocked');
      channel.stopListening('LocationInspected');
      channel.stopListening('HostMigrated');
      channel.stopListening('RoomParticipantRemoved');

      echo.leave(channelName);
      echo.disconnect();
    };
  }, [roomId, channelName, patchRoomData, setGlobalFeedback, scheduleTimeout]);
}
