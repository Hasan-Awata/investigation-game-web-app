import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useDraggable } from '@dnd-kit/core';
import type { Character } from '@/types';
import { CharacterPortrait, DeceasedStamp } from './CharacterArtwork';
import styles from './CharacterCard.module.css';

interface CharacterCardProps {
  character: Character;
  isUnread: boolean;
  active?: boolean;
}

function CharacterFace({ character, active, deferred }: { character: Character; active?: boolean; deferred?: boolean }) {
  return (
    <>
      <CharacterPortrait key={character.img_url} source={character.img_url} active={active} deferred={deferred} />
      <div className={styles.identity}>
        <h4 className={styles.characterName} dir="auto">{character.name}</h4>
        {character.current_status === 'deceased' && <DeceasedStamp />}
      </div>
    </>
  );
}

export default function CharacterCard({ character, isUnread, active }: CharacterCardProps) {
  const { t } = useTranslation();
  const unreadId = useId();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `character-${character.id}`,
    data: { type: 'CHARACTER', characterId: character.id },
  });

  return (
    <div className={styles.characterCard} data-dragging={isDragging} data-unread={isUnread || undefined}>
      <div
        ref={setNodeRef}
        {...attributes}
        {...listeners}
        aria-describedby={[attributes['aria-describedby'], isUnread ? unreadId : null].filter(Boolean).join(' ') || undefined}
        className={styles.face}
      >
        <CharacterFace character={character} active={active} deferred />
      </div>
      {isUnread && <span id={unreadId} hidden>{t('pages.gameRoom.characterFolio.unreadIntel')}</span>}
    </div>
  );
}

export function CharacterCardOverlay({ character }: { character: Character }) {
  return (
    <div className={styles.characterCard} aria-hidden="true">
      <CharacterFace character={character} />
    </div>
  );
}
