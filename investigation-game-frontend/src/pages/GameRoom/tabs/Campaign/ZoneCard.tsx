import { useId, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Character, Level, Zone } from '@/types';
import { PersonIcon } from '../Characters/CharacterArtwork';
import UndiscoveredLevelIcon from './UndiscoveredLevelIcon';
import styles from './ZoneCard.module.css';

interface ZoneCardProps {
  zone: Zone;
  unlockedLevelIds: Set<number>;
  characters?: readonly Character[];
  onClose: () => void;
  onEnter: (zoneId: number) => void;
}

type LeadState = 'available' | 'warrant' | 'restricted';

interface LeadIconProps {
  type?: Level['presentation_type'] | 'restricted';
  label?: string;
}

function LeadIcon({ type, label }: LeadIconProps) {
  let shape;
  if (type === 'restricted') {
    shape = <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 1 1 8 0v4" /></>;
  } else if (type === 'interrogation') {
    shape = <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />;
  } else if (type === 'location') {
    shape = <><path d="M21 10c0 7-9 12-9 12S3 17 3 10a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>;
  } else {
    shape = <><circle cx="12" cy="12" r="9" /><path d="M12 16v-4M12 8h.01" /></>;
  }

  return (
    <svg role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {shape}
    </svg>
  );
}

export default function ZoneCard({ zone, unlockedLevelIds, characters = [], onClose, onEnter }: ZoneCardProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  const levels = [...(zone.levels ?? [])].sort((a, b) => a.order_index - b.order_index);
  const closeLabel = t('pages.gameRoom.campaign.map.closeEsc', 'Close (Esc)');
  const warrantLabel = t('pages.gameRoom.campaign.map.warrantRequired', 'Warrant required');
  const restrictedLabel = t('pages.gameRoom.campaign.map.restricted', 'Restricted access');

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  function exitZone(action: () => void) {
    const dialog = dialogRef.current;
    if (!dialog || dialog.hasAttribute('data-closing')) return;

    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations?.() ?? [];
    const finish = () => {
      if (dialogRef.current !== dialog) return;
      dialog.close();
      action();
    };
    if (animations.length === 0) {
      finish();
      return;
    }

    // Keep the dialog modal until the fade finishes, then restore focus.
    void Promise.allSettled(animations.map(animation => animation.finished)).then(finish);
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        exitZone(onClose);
      }}
      onPointerDown={event => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={event => {
        if (pressedBackdrop.current && event.target === event.currentTarget) exitZone(onClose);
        pressedBackdrop.current = false;
      }}
    >
      <div className={styles.dossier}>
        <header className={styles.header}>
          <h2 id={titleId} className={styles.title}>{zone.title}</h2>
          <button type="button" className={styles.close} onClick={() => exitZone(onClose)} aria-label={closeLabel} title={closeLabel}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </header>

        <div className={styles.body} tabIndex={0}>
          <p className={styles.description}>
            {zone.description || t('pages.gameRoom.campaign.map.noDescription', 'No description is available for this zone.')}
          </p>

          {levels.length === 0 ? (
            <p className={styles.empty}>{t('pages.gameRoom.campaign.noLeads', 'No leads are currently available in this zone.')}</p>
          ) : (
            <ul className={styles.leads} role="list">
              {levels.map(level => {
                const discovered = level.is_initial || unlockedLevelIds.has(level.id);
                const requiresWarrant = discovered && Boolean(level.required_request_id);
                const state: LeadState = requiresWarrant ? 'warrant' : discovered ? 'available' : 'restricted';
                const warrantHint = requiresWarrant ? warrantLabel : undefined;

                return (
                  <li key={level.id} className={styles.lead} data-state={state}>
                    {discovered ? <LeadIcon type={level.presentation_type} /> : (
                      <UndiscoveredLevelIcon label={restrictedLabel} />
                    )}
                    {discovered ? (
                      <span className={styles.leadTitle}>{level.title}</span>
                    ) : (
                      <bdi className={`${styles.leadTitle} ${styles.corruptedTitle}`} dir="ltr" aria-hidden="true">
                        ▟╳▒ ▞░┆ ▓╱▚
                      </bdi>
                    )}
                    {warrantHint && <span className={styles.warrantHint}>
                      <LeadIcon type="restricted" label={warrantHint} />
                    </span>}
                  </li>
                );
              })}
            </ul>
          )}
          {characters.length > 0 && (
            <ul className={styles.leads} role="list" aria-label={t('pages.gameRoom.campaign.dossier.characters')}>
              {characters.map(character => (
                <li className={styles.lead} data-state="available" key={`character-${character.id}`}>
                  <PersonIcon />
                  <span className={styles.leadTitle} dir="auto">{character.name}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <footer className={styles.footer}>
          <button type="button" className={styles.travel} onClick={() => exitZone(() => onEnter(zone.id))}>
            {t('pages.gameRoom.campaign.map.travelToZone', 'Travel to Zone')}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
