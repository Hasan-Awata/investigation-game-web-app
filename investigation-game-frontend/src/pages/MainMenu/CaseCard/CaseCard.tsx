import { useTranslation } from 'react-i18next';
import type { GameCase } from '../../../types';
import { CaseUserStatus } from '../../../types';
import '@/i18n';
import CaseRating from '../CaseMetadataBadge/CaseRating';
import CasePrice from '../CaseMetadataBadge/CasePrice';
import CaseMetadataBadge from '../CaseMetadataBadge/CaseMetadataBadge';
import caseCardStyles from './CaseCard.module.css';

interface CaseCardProps {
  gameCase: GameCase;
  imageUrl?: string;
}

export default function CaseCard({ gameCase, imageUrl }: CaseCardProps) {
  const cover = useCaseMedia(imageUrl);
  const { t } = useTranslation();
  
  const isSolved = gameCase.user_status === CaseUserStatus.SolvedPerfect ||
                   gameCase.user_status === CaseUserStatus.SolvedPartial;

  const isFailed = gameCase.user_status === CaseUserStatus.FailedNoProof ||
                   gameCase.user_status === CaseUserStatus.FailedIncomplete ||
                   gameCase.user_status === CaseUserStatus.FailedTrust;

  return (
    <div className={`${caseCardStyles['case-card']} ${isSolved ? caseCardStyles['is-solved'] : ''} ${isFailed ? caseCardStyles['is-failed'] : ''}`}>
      
      <div className={caseCardStyles['case-card-hero']}>
        <div
          className={caseCardStyles['case-card-background']}
          style={{ backgroundImage: `url(${cover || '/placeholder-crime-scene.jpg'})` }}
        />
        <div className={caseCardStyles['case-card-overlay']} />

        {isSolved && (
          <div className={caseCardStyles['solved-stamp-container']}>
            <span className={caseCardStyles['solved-stamp']}>{t('components.caseCard.caseClosed')}</span>
          </div>
        )}

        {isFailed && (
          <div className={caseCardStyles['solved-stamp-container']}>
            <span className={`${caseCardStyles['solved-stamp']} ${caseCardStyles['failed-stamp']}`}>
              {t('components.caseCard.failed')}
            </span>
          </div>
        )}
      </div>

      <div className={caseCardStyles['case-card-content']}>
        <h3 className={caseCardStyles['case-title']}>
          <button type="button" className={caseCardStyles.titleButton}>{gameCase.title}</button>
        </h3>
        {gameCase.story && (
          <p className={caseCardStyles['case-story']}>{gameCase.story}</p>
        )}
        
        <div className={caseCardStyles['metadataRow']}>
          {gameCase.difficulty && (
            <CaseMetadataBadge kind="difficulty">{gameCase.difficulty}</CaseMetadataBadge>
          )}
          <CaseRating rating={gameCase.rating_stars ?? undefined} />
          <CaseMetadataBadge kind="reward">{gameCase.XP_on_solve}</CaseMetadataBadge>
          <CasePrice cents={gameCase.price_usd_cents} />
          {gameCase.purchase_action === 'buy' && <span className={caseCardStyles.purchaseState}>{t('purchase.buy')}</span>}
          {gameCase.purchase_action === 'view_payment' && <span className={caseCardStyles.purchaseState}>{t('purchase.view')}</span>}
        </div>

      </div>
    </div>
  );
}
import { useCaseMedia } from '@/hooks/useCaseMedia';
