import { useTranslation } from 'react-i18next';
import PopupAction from '@/components/PopupAction';
import PopupDialog from '@/components/PopupDialog';
import { useRoomData, useRoomSelection } from '@/context/RoomContext.shared';
import { useGameMutation } from '@/hooks/useGameMutation';
import { removeRoomParticipant } from '@/services/api';
import type { GameRoom } from '@/types';
import { InvalidPayload } from '@/services/decode';
import styles from './RoomRemovePlayerDialog.module.css';

interface RoomRemovePlayerDialogProps {
  member: { id: number; name: string };
  onDismiss: () => void;
}

const selectRoomId = (room: GameRoom) => room.id;

export default function RoomRemovePlayerDialog({ member, onDismiss }: RoomRemovePlayerDialogProps) {
  const { t } = useTranslation();
  const roomId = useRoomSelection(selectRoomId);
  const { refreshRoomData, patchRoomData, signal } = useRoomData();
  const refresh = () => {
    void refreshRoomData(true).catch(() => console.warn('Could not refresh the room after removing a player.'));
  };
  const removal = useGameMutation({
    mutationFn: () => removeRoomParticipant(roomId, member.id, signal),
    dispatchErrorFeedback: false,
    onSuccess: () => {
      patchRoomData?.(room => ({ ...room, users: room.users?.filter(user => user.id !== member.id) }));
      onDismiss();
      refresh();
    },
    onError: error => {
      if (error instanceof InvalidPayload) refresh();
    },
  });

  return (
    <PopupDialog title={t('gameRoom.removePlayer.title')} tone="error" safeFocus
      onDismiss={removal.isPending ? undefined : onDismiss}
      actions={<>
        <PopupAction onClick={onDismiss} disabled={removal.isPending}>{t('gameRoom.removePlayer.cancel')}</PopupAction>
        <PopupAction danger onClick={() => removal.mutate()} disabled={removal.isPending} aria-busy={removal.isPending}>
          {removal.isPending ? (
            <span className={styles.pending} role="status">
              <span className={styles.progress} aria-hidden="true" />
              {t('gameRoom.removePlayer.pending')}
            </span>
          ) : t('gameRoom.removePlayer.confirm')}
        </PopupAction>
      </>}>
      <p>{t('gameRoom.removePlayer.description', { name: member.name })}</p>
      {removal.isError && <p role="alert">{t('gameRoom.removePlayer.failed')}</p>}
    </PopupDialog>
  );
}
