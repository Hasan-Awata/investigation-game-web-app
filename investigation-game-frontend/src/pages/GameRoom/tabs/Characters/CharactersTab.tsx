import { memo, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { useRoomSelection } from '@/context/RoomContext.shared';
import type { Character } from '@/types';
import { isVerdictReady, type CharacterPoolId } from '@/utils/characterVerdict';
import RoomContentStatus from '../../components/RoomStatus/RoomContentStatus';
import RoomFeedbackDialog from '../../components/RoomDialogs/RoomFeedbackDialog';
import CharacterPool from './CharacterPool';
import FinishCaseAction from './FinishCaseAction';
import styles from './CharactersTab.module.css';

interface CharactersTabProps {
  isVisible?: boolean;
  content?: ComponentProps<typeof RoomContentStatus>;
  pools: Record<CharacterPoolId, readonly Character[]>;
  canFile: boolean;
  unseenIds: ReadonlySet<number>;
  isSubmitting: boolean;
  feedback: { type: 'success' | 'error'; message: string } | null;
  removeCharacter: (id: number) => void;
  markCharacterSeen: (id: number) => void;
  submitVerdict: () => void;
  clearFeedback: () => void;
}

const CharactersTab = memo(function CharactersTab({
  isVisible = true, content, pools, canFile, unseenIds, isSubmitting, feedback, removeCharacter, markCharacterSeen,
  submitVerdict, clearFeedback,
}: CharactersTabProps) {
  const { t } = useTranslation();
  const isReady = useRoomSelection(isVerdictReady);
  const loadingRoster = content?.pending || content?.error;
  const ready = isReady && !loadingRoster;
  const hasCards = pools.unassigned.length > 0 || pools.guilty.length > 0;

  return <div className={styles.tabContainer}>
    {isVisible && feedback && <RoomFeedbackDialog type={feedback.type} title={t('pages.gameRoom.suspects.tab.indictmentRejected')}
      message={feedback.message} acknowledgeLabel={t('pages.gameRoom.suspects.tab.reassessEvidence')} onAcknowledge={clearFeedback} />}
    {content && <RoomContentStatus {...content} />}
    {(!loadingRoster || hasCards) && <div className={styles.folio}>
      <CharacterPool pool="unassigned" disabled={!isVisible} title={t('pages.gameRoom.characterFolio.unassigned')}
        emptyMessage={t(`pages.gameRoom.characterFolio.${pools.guilty.length ? 'allSelected' : 'empty'}`)}
        characters={pools.unassigned} unseenIds={unseenIds} onSeen={markCharacterSeen} onRemove={removeCharacter} />
      <CharacterPool pool="guilty" disabled={!isVisible} title={t('pages.gameRoom.characterFolio.guilty')}
        emptyMessage={t('pages.gameRoom.characterFolio.dropHint')}
        characters={pools.guilty} unseenIds={unseenIds} onSeen={markCharacterSeen} onRemove={removeCharacter} />
    </div>}
    {canFile && <FinishCaseAction ready={ready} isSubmitting={isSubmitting} onSubmit={submitVerdict} />}
  </div>;
});

export default CharactersTab;
