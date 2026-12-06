import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRoomRecords } from '@/context/RoomContentContext';
import { useRoomSelection } from '@/context/RoomContext.shared';
import RoomContentStatus from '../../components/RoomStatus/RoomContentStatus';
import { usePersonalBoardActions } from '@/context/PersonalBoardContext';
import type { Character, GameRoom } from '@/types';
import { CharacterPortrait, DeceasedStamp } from '../Characters/CharacterArtwork';
import CampaignPreviewShell from './CampaignPreviewShell';
import styles from './CampaignTab.module.css';

type Reader = 'intel' | 'statement';

const selectReleased = (room: GameRoom) => room.released_characters !== undefined;

export default function CampaignCharacterPreview({ character, isVisible }: { character: Character; isVisible: boolean }) {
  const { t } = useTranslation();
  const isReleased = useRoomSelection(selectReleased);
  const { hasAdded, addSuspect, markIntelRead } = usePersonalBoardActions();
  const [reader, setReader] = useState<Reader | null>(null);
  const content = useRoomRecords('dossier', isReleased && reader ? [character.id] : [], isVisible);
  const dossier = isReleased ? content.records[0] : character;
  useEffect(() => {
    if (isReleased && reader === 'intel' && dossier) markIntelRead(character.id);
  }, [character.id, dossier, markIntelRead, reader, isReleased]);
  const contentId = useId();
  const headingId = useId();
  const added = hasAdded(character.id);
  const intelLabel = t('pages.gameRoom.suspects.card.backgroundIntel');
  const statementLabel = t('pages.gameRoom.campaign.dossier.statement');

  const toggleReader = (next: Reader) => {
    if (reader === next) {
      setReader(null);
      return;
    }
    if (!isReleased && next === 'intel') markIntelRead(character.id);
    setReader(next);
  };

  const text = reader === 'intel'
    ? dossier?.background?.trim() || t('pages.gameRoom.suspects.card.noBackground')
    : dossier?.statement?.trim() || t('pages.gameRoom.campaign.dossier.noStatement');

  return (
    <CampaignPreviewShell className={styles['character-preview']}>
      <header className={styles['character-preview-header']}>
        <div className={styles['character-preview-name']}>
          <h3 className={styles['preview-title']} dir="auto">{character.name}</h3>
          {character.current_status === 'deceased' && <DeceasedStamp />}
        </div>
        <div className={styles['character-actions']}>
          <button type="button" className={styles['character-reader-action']} aria-label={intelLabel} title={intelLabel}
            aria-pressed={reader === 'intel'} aria-controls={contentId} onClick={() => toggleReader('intel')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM7 12h10m-10 3h6" />
            </svg>
          </button>
          <button type="button" className={styles['character-reader-action']} aria-pressed={reader === 'statement'}
            aria-controls={contentId} onClick={() => toggleReader('statement')}>
            {statementLabel}
          </button>
          <button type="button" className={styles['primary-action']} aria-disabled={added}
            onClick={() => { if (!added) addSuspect(character.id); }}>
            <span aria-live="polite">{t(added ? 'pages.gameRoom.campaign.dossier.added' : 'pages.gameRoom.campaign.dossier.add')}</span>
          </button>
        </div>
      </header>
      <div id={contentId} className={styles['character-preview-content']}>
        <div className={styles['character-portrait-frame']} hidden={reader !== null}>
          <CharacterPortrait source={character.img_url} className={styles['character-preview-portrait']} />
        </div>
        {reader && (
          <section key={reader} className={styles['character-reader']} aria-labelledby={headingId} tabIndex={0}>
            <h4 id={headingId}>{reader === 'intel' ? intelLabel : statementLabel}</h4>
            <RoomContentStatus {...content} />
            {dossier && text.split(/\r?\n(?:[^\S\r\n]*\r?\n)+/).map((paragraph, index) => (
              <p className={styles['preview-desc']} dir="auto" key={index}>{paragraph}</p>
            ))}
          </section>
        )}
      </div>
    </CampaignPreviewShell>
  );
}
