import { useEffect } from 'react';
import { leaveRoomBeacon } from '@/services/api';
import { removeSafeStorage } from '@/utils/storage';

export function useRoomPageHide(roomId: number, inviteCode: string) {
  useEffect(() => {
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      // The beacon can remove membership. On reload, use the authorized join path.
      removeSafeStorage('session', `active_room_id_for_${inviteCode}`);
      void leaveRoomBeacon(roomId);
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [roomId, inviteCode]);
}
