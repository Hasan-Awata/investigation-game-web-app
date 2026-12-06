import { useNavigate } from 'react-router-dom';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { leaveRoom } from '@/services/api';
import { clearRoomSessionData } from '@/utils/storage';
import { useGameMutation } from './useGameMutation';
import type { GameRoom } from '@/types';
import { InvalidPayload } from '@/services/decode';
import { ROOM_ACCESS_LOST } from '@/services/roomState';

export function useLeaveRoom(room: GameRoom, onFailure: () => void, signal?: AbortSignal, visitKey?: QueryKey, closeVisit?: () => void) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const queryKey = visitKey ?? ['gameRoom', room.invite_code];
  const finish = () => {
    clearRoomSessionData(room.id, room.invite_code);
    if (closeVisit) closeVisit();
    else queryClient.removeQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: ['cases'] });
    navigate('/');
  };
  return useGameMutation({
    mutationFn: () => leaveRoom(room.id, signal),
    onSuccess: () => {
      if (!signal?.aborted || signal.reason === ROOM_ACCESS_LOST) finish();
    },
    onError: error => {
      if (signal?.reason === ROOM_ACCESS_LOST) {
        finish();
        return;
      }
      if (signal?.aborted) return;
      if (error instanceof InvalidPayload) {
        void queryClient.invalidateQueries({ queryKey });
        void queryClient.invalidateQueries({ queryKey: ['cases'] });
      }
      onFailure();
    },
  });
}
