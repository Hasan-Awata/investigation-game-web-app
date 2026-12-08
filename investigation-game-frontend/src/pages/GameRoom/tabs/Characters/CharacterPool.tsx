import { memo, useCallback, useId, useRef } from 'react';
import { useDroppable } from '@dnd-kit/core';
import type { Character } from '@/types';
import type { CharacterPoolId } from '@/utils/characterVerdict';
import CharacterCard from './CharacterCard';
import styles from './CharactersTab.module.css';

interface CharacterPoolProps {
  pool: CharacterPoolId;
  disabled?: boolean;
  title: string;
  emptyMessage: string;
  characters: readonly Character[];
  unseenIds: ReadonlySet<number>;
  onSeen: (id: number) => void;
  onRemove: (id: number) => void;
}

// Keep list work separate from the droppable's drag-context subscription.
const CharacterList = memo(function CharacterList({
  characters, unseenIds, emptyMessage, disabled, onRemove, onSeen,
}: Omit<CharacterPoolProps, 'title' | 'pool'>) {
  return <div className={styles.cards}>
    {characters.map(character => <CharacterCard key={character.id} character={character}
      isUnseen={unseenIds.has(character.id)} active={!disabled} onRemove={onRemove} onSeen={onSeen} />)}
    {!characters.length && <p className={styles.placeholder}>{emptyMessage}</p>}
  </div>;
});

export default function CharacterPool({ title, pool, disabled = false, onRemove, ...listProps }: CharacterPoolProps) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { isOver, setNodeRef } = useDroppable({ id: `${pool}-zone`, disabled });
  const className = [styles.pool, pool === 'guilty' && styles.suspects,
    isOver && styles.isDragOver].filter(Boolean).join(' ');
  const removeFromPool = useCallback((id: number) => {
    headingRef.current?.focus();
    onRemove(id);
  }, [onRemove]);

  return <section ref={setNodeRef} aria-labelledby={headingId} className={className}>
    <header className={styles.poolHeader}><h3 id={headingId} ref={headingRef} tabIndex={-1}>{title}</h3></header>
    <CharacterList {...listProps} disabled={disabled} onRemove={removeFromPool} />
  </section>;
}
