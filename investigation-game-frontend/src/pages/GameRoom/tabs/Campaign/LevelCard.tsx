import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import UndiscoveredLevelIcon from './UndiscoveredLevelIcon';
import levelCard from './LevelCard.module.css';

interface LevelCardProps {
  status: 'undiscovered' | 'gated' | 'actionable' | 'completed';
  isSelected: boolean;
  displayTitle: string;
  onSelect: () => void;
  disabled?: boolean;
}

export default function LevelCard({
  status,
  isSelected,
  displayTitle,
  onSelect,
  disabled = false
}: LevelCardProps) {
  const { t } = useTranslation();
  const phaseLabel = t('pages.gameRoom.campaign.types.location');

  return (
    <CampaignCard
      title={displayTitle}
      typeLabel={phaseLabel}
      icon={status === 'undiscovered' ? <UndiscoveredLevelIcon /> : (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>
        </svg>
      )}
      status={status}
      isSelected={isSelected}
      disabled={disabled || status === 'undiscovered'}
      ariaLabel={status === 'completed' ? `${displayTitle}, ${phaseLabel}, ${t('pages.gameRoom.campaign.completed', 'Completed')}` : undefined}
      onSelect={onSelect}
    />
  );
}

interface CampaignCardProps extends Pick<LevelCardProps, 'isSelected' | 'onSelect' | 'disabled'> {
  title: string;
  typeLabel: string;
  icon: ReactNode;
  status?: LevelCardProps['status'];
  ariaLabel?: string;
}

export function CampaignCard({ title, typeLabel, icon, status = 'actionable', isSelected, onSelect, disabled, ariaLabel }: CampaignCardProps) {
  return (
    <button
      type="button"
      className={`${levelCard['level-list-item']} ${levelCard[status] || ''} ${isSelected ? levelCard['selected'] : ''}`}
      aria-pressed={isSelected}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onSelect}
    >
      <span className={levelCard['list-item-content']}>
        <span className={levelCard['level-icon-container']}>
          {icon}
        </span>
        <span className={levelCard['list-item-title-area']}>
          <span className={levelCard['list-item-title']} dir="auto">{title}</span>
          <span className={levelCard['node-phase']}>
            {typeLabel}
          </span>
        </span>
      </span>
    </button>
  );
}
