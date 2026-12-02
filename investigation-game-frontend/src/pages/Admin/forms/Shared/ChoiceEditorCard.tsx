import { useId, useState } from 'react';
import { useAdminContext } from '@/pages/Admin/context/AdminContext.shared';
import { useAdminTranslation } from '@/pages/Admin/hooks/useAdminTranslation';
import { getChoiceCoordinate, type ChoiceCoordinate } from '@/pages/Admin/utils/coordinates';
import type { Evidence, Level, AdminChoice as Choice } from '@/types';
import choiceEditorCardStyles from './ChoiceEditorCard.module.css';
import adminDashboard from '../../AdminDashboard.module.css';
import adminForms from './AdminForms.module.css';

export interface DraftChoice {
  id?: number | string;
  text: string;
  coordinate?: ChoiceCoordinate;
  outcomes?: Omit<NonNullable<Choice['outcomes']>, 'unlock_suspects' | 'unlock_victims'>;
  requirements?: NonNullable<Choice['requirements']>;
}

interface ChoiceEditorCardProps {
  index: number;
  choice: DraftChoice;
  updateChoice: (updated: DraftChoice) => void;
  removeChoice: () => void;
  isTargeting?: boolean;
  isLocationPoint?: boolean;
  onToggleTarget?: () => void;
}

export default function ChoiceEditorCard({
  index,
  choice,
  updateChoice,
  removeChoice,
  isTargeting: propIsTargeting,
  onToggleTarget,
  isLocationPoint = false,
}: ChoiceEditorCardProps) {
  const [isExpanded, setIsExpanded] = useState<boolean>(
    typeof choice.id === 'string' || choice.id === undefined
  );

  const { selectedCase, locationChoices } = useAdminContext();
  const { adminT } = useAdminTranslation();
  const t = adminT.forms.choiceEditorCard;
  const revealId = useId();
  const deceasedId = useId();
  const revealHintId = useId();

  if (!selectedCase) return null;

  const availableEvidence = selectedCase.evidences || [];
  const availableLevels = selectedCase.zones?.flatMap(z => z.levels || []) || [];
  const availableLocationPoints = (locationChoices ?? []).filter(point => !!getChoiceCoordinate(point));
  const availableCharacters = selectedCase.characters || [];
  
  const updateOutcomes = <K extends keyof NonNullable<DraftChoice['outcomes']>>(
    key: K,
    value: NonNullable<DraftChoice['outcomes']>[K]
  ) => {
    updateChoice({ ...choice, outcomes: { ...(choice.outcomes || {}), [key]: value } });
  };

  const updateRequirements = <K extends keyof NonNullable<DraftChoice['requirements']>>(
    key: K,
    value: NonNullable<DraftChoice['requirements']>[K]
  ) => {
    updateChoice({ ...choice, requirements: { ...(choice.requirements || {}), [key]: value } });
  };

  const unlockedEv = choice.outcomes?.unlock_evidence?.map(String) || [];
  const unlockedLv = choice.outcomes?.unlock_levels?.map(String) || [];
  const unlockedPoints = choice.outcomes?.unlock_location_points?.map(String) || [];
  const reqEv = choice.requirements?.required_evidence?.map(String) || [];

  const characterUpdates = choice.outcomes?.character_updates ?? [];
  const unlockedCh = characterUpdates.filter(u => u.is_unlocked).map(u => String(u.id));
  const deceasedCh = characterUpdates.filter(u => u.status === 'deceased').map(u => String(u.id));

  const handleCharacterUpdate = (newUnlockedIds: number[], newDeceasedIds: number[]) => {
    type CharacterUpdate = typeof characterUpdates[number];
    const updatesMap = new Map<number, CharacterUpdate>();
    for (const { id, status } of characterUpdates) {
      if (status && status !== 'deceased') updatesMap.set(id, { id, status });
    }
    newUnlockedIds.forEach(id => updatesMap.set(id, { ...updatesMap.get(id), id, is_unlocked: true }));
    newDeceasedIds.forEach(id => {
      updatesMap.set(id, { ...updatesMap.get(id), id, status: 'deceased' });
    });
    updateOutcomes('character_updates', Array.from(updatesMap.values()));
  };

  const coordinate = getChoiceCoordinate(choice);
  const coordPreview = coordinate ? `${coordinate.x},${coordinate.y}` : null;
  
  const isTargeting = propIsTargeting !== undefined ? propIsTargeting : false;
  const canTarget = onToggleTarget !== undefined;

  return (
    <div className={choiceEditorCardStyles['choice-editor-card']}>
      {/* CLEAN HEADER BAR */}
      <div className={choiceEditorCardStyles['choice-editor-header']} onClick={() => setIsExpanded(!isExpanded)}>
        <div className={choiceEditorCardStyles['header-info-group']}>
          <span className={choiceEditorCardStyles['choice-index']}>{t.choiceIndex(index + 1)}</span>
          <span className={choiceEditorCardStyles['choice-preview']}>
            {choice.text ? `"${choice.text}"` : t.blankChoice}
          </span>

          {coordPreview && (
            <span className={choiceEditorCardStyles['badge-coord']}>📍 {coordPreview}%</span>
          )}

          {!isLocationPoint && !!choice.outcomes?.trust_loss && (
            <span className={choiceEditorCardStyles['badge-penalty']}>{t.trustLossLabel} {choice.outcomes.trust_loss}</span>
          )}
        </div>

        <div className={choiceEditorCardStyles['header-actions-group']} onClick={(e) => e.stopPropagation()}>
          {canTarget && (
            <button
              type="button"
              className={`btn-secondary ${choiceEditorCardStyles['target-btn']} ${isTargeting ? choiceEditorCardStyles['active'] : ''}`}
              onClick={() => onToggleTarget ? onToggleTarget() : undefined}
            >
              {isTargeting ? t.targetingActive : t.targetingMap}
            </button>
          )}

          <button type="button" className={`btn-secondary ${choiceEditorCardStyles['collapse-btn']}`} onClick={() => setIsExpanded(!isExpanded)}>
            {isExpanded ? t.collapse : t.expand}
          </button>

          <button type="button" className={choiceEditorCardStyles['delete-btn']} onClick={removeChoice} title={t.deleteTitle}>
            ✕
          </button>
        </div>
      </div>

      {/* COLLAPSIBLE BODY CONTENT */}
      {isExpanded && (
        <div className={choiceEditorCardStyles['choice-editor-body']}>
          <div className={adminDashboard['form-group']}>
            <label>{t.choiceTextLabel}</label>
            <input
              type="text"
              className={adminDashboard['admin-input']}
              required
              value={choice.text}
              onChange={(e) => updateChoice({ ...choice, text: e.target.value })}
              placeholder={t.choiceTextPlaceholder}
            />
          </div>

          <div className={choiceEditorCardStyles['outcomes-panel']}>
            <h6>{t.narrativeOutcomesTitle}</h6>

            {!isLocationPoint && (
              <label className={adminDashboard['form-group']}>
                <span>{t.trustLossLabel}</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  className={adminDashboard['admin-input']}
                  value={choice.outcomes?.trust_loss ?? 0}
                  onChange={event => updateOutcomes('trust_loss', Number(event.target.value))}
                />
              </label>
            )}

            <div className={adminDashboard['form-group']}>
              <label>{t.feedbackLabel}</label>
              <textarea
                className={adminDashboard['admin-textarea']}
                value={choice.outcomes?.feedback || ''}
                onChange={(e) => updateOutcomes('feedback', e.target.value)}
                placeholder={t.feedbackPlaceholder}
              />
            </div>

            <div className={adminDashboard['admin-form-row']}>
              <div className={adminDashboard['form-group']}>
                <label>{t.unlockEvidenceLabel}</label>
                <select multiple className={adminDashboard['admin-input']} value={unlockedEv} onChange={(e) => updateOutcomes('unlock_evidence', Array.from(e.target.selectedOptions, opt => Number(opt.value)))}>
                  {availableEvidence.map((ev: Evidence) => (
                    <option key={ev.id} value={ev.id.toString()}>{t.evidenceOption(ev.id, ev.title)}</option>
                  ))}
                </select>
              </div>
              <div className={adminDashboard['form-group']}>
                <label>{t.unlockLevelsLabel}</label>
                <select multiple className={adminDashboard['admin-input']} value={unlockedLv} onChange={(e) => updateOutcomes('unlock_levels', Array.from(e.target.selectedOptions, opt => Number(opt.value)))}>
                  {availableLevels.map((lv: Level) => (
                    <option key={lv.id} value={lv.id.toString()}>{t.levelOption(lv.order_index, lv.title)}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className={adminDashboard['form-group']}>
              <label>{t.unlockLocationPointsLabel}</label>
              <select multiple className={adminDashboard['admin-input']} value={unlockedPoints} onChange={(e) => updateOutcomes('unlock_location_points', Array.from(e.target.selectedOptions, opt => Number(opt.value)))}>
                {availableLocationPoints.filter(point => typeof point.id === 'number').map(point => (
                  <option key={point.id} value={String(point.id)}>{getChoiceCoordinate(point)?.label || point.text}</option>
                ))}
              </select>
            </div>

            <div className={adminDashboard['admin-form-row']}>
              <div className={adminDashboard['form-group']}>
                <label htmlFor={revealId}>{t.unlockCharactersLabel}</label>
                <select id={revealId} aria-describedby={revealHintId} multiple className={adminDashboard['admin-input']} value={unlockedCh} onChange={(e) => handleCharacterUpdate(Array.from(e.target.selectedOptions, opt => Number(opt.value)), deceasedCh.map(Number))}>
                  {availableCharacters.map(c => <option key={c.id} value={c.id.toString()}>{c.name}</option>)}
                </select>
                <p id={revealHintId} className={adminForms['admin-field-hint']}>{t.revealCharactersHint}</p>
              </div>
              <div className={adminDashboard['form-group']}>
                <label htmlFor={deceasedId} style={{ color: 'var(--accent-crimson)' }}>{t.markDeceasedLabel}</label>
                <select id={deceasedId} multiple className={adminDashboard['admin-input']} value={deceasedCh} onChange={(e) => handleCharacterUpdate(unlockedCh.map(Number), Array.from(e.target.selectedOptions, opt => Number(opt.value)))}>
                  {availableCharacters.map(c => <option key={c.id} value={c.id.toString()}>{c.name}</option>)}
                </select>
              </div>
            </div>
          </div>

          <div className={choiceEditorCardStyles['requirements-panel']}>
            <h6>{t.gatekeeperRequirementsTitle}</h6>
            <div className={adminDashboard['form-group']}>
              <label>{t.requiredEvidenceLabel}</label>
              <select multiple className={adminDashboard['admin-input']} value={reqEv} onChange={(e) => updateRequirements('required_evidence', Array.from(e.target.selectedOptions, opt => Number(opt.value)))}>
                {availableEvidence.map((ev: Evidence) => (
                  <option key={ev.id} value={ev.id.toString()}>{t.evidenceOption(ev.id, ev.title)}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
