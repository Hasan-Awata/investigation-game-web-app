import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderSimple, PushPin, Quotes } from '@phosphor-icons/react';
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
  const { hasAdded, addSuspect, removeSuspect, markIntelRead } = usePersonalBoardActions();
  const [reader, setReader] = useState<Reader>('statement');
  const content = useRoomRecords('dossier', isReleased ? [character.id] : [], isVisible);
  const dossier = isReleased ? content.records[0] : character;
  useEffect(() => {
    if (isReleased && reader === 'intel' && dossier) markIntelRead(character.id);
  }, [character.id, dossier, markIntelRead, reader, isReleased]);
  const contentId = useId();
  const headingId = useId();
  const added = hasAdded(character.id);
  const showingIntel = reader === 'intel';
  const intelLabel = t('pages.gameRoom.suspects.card.backgroundIntel');
  const statementLabel = t('pages.gameRoom.campaign.dossier.statement');
  const pinLabel = t('pages.gameRoom.campaign.dossier.add');
  const DossierIcon = showingIntel ? FolderSimple : Quotes;
  const SwitchIcon = showingIntel ? Quotes : FolderSimple;
  const switchLabel = showingIntel ? statementLabel : intelLabel;

  const toggleReader = () => {
    if (!isReleased && !showingIntel) markIntelRead(character.id);
    setReader(showingIntel ? 'statement' : 'intel');
  };

  const text = showingIntel
    ? dossier?.background?.trim() || t('pages.gameRoom.suspects.card.noBackground')
    : dossier?.statement?.trim() || t('pages.gameRoom.campaign.dossier.noStatement');

  return (
    <CampaignPreviewShell className={styles['character-preview']}>
      <div className={styles['top-right-actions']}>
        <button type="button" className={styles['preview-action']} aria-label={switchLabel} title={switchLabel}
          aria-controls={contentId} onClick={toggleReader}>
          <SwitchIcon size={20} aria-hidden="true" />
        </button>
        <button type="button" className={styles['preview-action']} aria-label={pinLabel}
          title={added ? t('pages.gameRoom.campaign.dossier.remove') : pinLabel} aria-pressed={added}
          onClick={() => added ? removeSuspect(character.id) : addSuspect(character)}>
          <PushPin size={20} weight={added ? 'fill' : 'regular'} aria-hidden="true" />
        </button>
      </div>
      <div className={`${styles['preview-content-layer']} ${styles['character-stage']}`}>
        <div className={styles['character-identity']}>
          <CharacterPortrait source={character.img_url} className={styles['character-preview-portrait']} />
          <header className={styles['character-preview-name']}>
            <h3 className={styles['preview-title']} dir="auto">{character.name}</h3>
            {character.current_status === 'deceased' && <DeceasedStamp />}
          </header>
        </div>
        <div id={contentId} className={styles['character-dossier']}>
          <section key={reader} className={styles['character-reader']} aria-labelledby={headingId} tabIndex={0}>
            <h4 id={headingId}>
              <DossierIcon size={24} aria-hidden="true" />
              {showingIntel ? intelLabel : statementLabel}
            </h4>
            <RoomContentStatus {...content} />
            {dossier && text.split(/\r?\n(?:[^\S\r\n]*\r?\n)+/).map((paragraph, index) => (
              <p className={styles['preview-desc']} dir="auto" key={index}>{paragraph}</p>
            ))}
          </section>
        </div>
      </div>
    </CampaignPreviewShell>
  );
}
