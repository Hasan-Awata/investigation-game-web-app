import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useDraggable } from '@dnd-kit/core';
import { PushPinSlashIcon } from '@phosphor-icons/react';
import type { Character } from '@/types';
import { CharacterPortrait, DeceasedStamp } from './CharacterArtwork';
import styles from './CharacterCard.module.css';

interface CharacterCardProps {
  character: Character;
  isUnseen: boolean;
  active?: boolean;
  onRemove: (id: number) => void;
  onSeen: (id: number) => void;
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

export default function CharacterCard({ character, isUnseen, active, onRemove, onSeen }: CharacterCardProps) {
  const { t } = useTranslation();
  const unseenId = useId();
  const removeLabel = t('pages.gameRoom.characterFolio.removeFromBoard', { name: character.name });
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `character-${character.id}`,
    data: { type: 'CHARACTER', characterId: character.id },
  });
  const markSeen = isUnseen && active !== false && !isDragging ? () => onSeen(character.id) : undefined;

  return (
    <div
      className={styles.characterCard}
      data-dragging={isDragging}
      data-unseen={isUnseen || undefined}
      onPointerEnter={event => { if (event.pointerType !== 'touch') markSeen?.(); }}
      onPointerDown={event => { if (event.pointerType === 'touch') markSeen?.(); }}
      onFocus={event => { if (event.target.matches(':focus-visible')) markSeen?.(); }}
    >
      <div
        ref={setNodeRef}
        {...attributes}
        {...listeners}
        aria-describedby={[attributes['aria-describedby'], isUnseen ? unseenId : null].filter(Boolean).join(' ') || undefined}
        className={styles.face}
      >
        <CharacterFace character={character} active={active} deferred />
      </div>
      <button type="button" className={styles.removeAction} aria-label={removeLabel} title={removeLabel}
        disabled={isDragging || active === false} onClick={() => onRemove(character.id)}>
        <PushPinSlashIcon size={18} aria-hidden="true" />
      </button>
      {isUnseen && <span id={unseenId} hidden>{t('pages.gameRoom.characterFolio.newlyPinned')}</span>}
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
