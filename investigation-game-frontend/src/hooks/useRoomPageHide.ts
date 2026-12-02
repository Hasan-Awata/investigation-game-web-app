import { useEffect } from 'react';
import { leaveRoomBeacon } from '@/services/api';
import { getToken } from '@/services/request';
import { removeSafeStorage } from '@/utils/storage';

export function useRoomPageHide(roomId: number | undefined, inviteCode: string | undefined, generation: string | undefined, token: string | null) {
  useEffect(() => {
    if (!roomId || !inviteCode || !generation || !token) return;
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted || getToken() !== token) return;
      removeSafeStorage('session', `active_room_id_for_${inviteCode}`);
      void leaveRoomBeacon(roomId, generation, token);
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [roomId, inviteCode, generation, token]);
}
