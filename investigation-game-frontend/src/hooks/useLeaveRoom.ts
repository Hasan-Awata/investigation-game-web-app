import { useNavigate } from 'react-router-dom';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { leaveRoom } from '@/services/api';
import { clearRoomSessionData } from '@/utils/storage';
import { useGameMutation } from './useGameMutation';
import type { GameRoom } from '@/types';
import { InvalidPayload } from '@/services/decode';

export function useLeaveRoom(room: GameRoom, onFailure: () => void, signal?: AbortSignal, visitKey?: QueryKey) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const queryKey = visitKey ?? ['gameRoom', room.invite_code];
  return useGameMutation({
    mutationFn: () => leaveRoom(room.id, signal),
    onSuccess: () => {
      if (signal?.aborted) return;
      clearRoomSessionData(room.id, room.invite_code);
      queryClient.removeQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: ['cases'] });
      navigate('/');
    },
    onError: error => {
      if (signal?.aborted) return;
      if (error instanceof InvalidPayload) {
        void queryClient.invalidateQueries({ queryKey });
        void queryClient.invalidateQueries({ queryKey: ['cases'] });
      }
      onFailure();
    },
  });
}
