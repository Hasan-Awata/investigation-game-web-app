import { useTranslation } from 'react-i18next';
import CaseMetadataBadge from './CaseMetadataBadge';

export default function CasePrice({ cents }: { cents?: number | null }) {
  const { t, i18n } = useTranslation();
  const label = cents ? new Intl.NumberFormat(i18n.language, {
    style: 'currency', currency: 'USD', currencyDisplay: 'code',
  }).format(cents / 100) : t('components.caseBriefing.freePrice');

  return <CaseMetadataBadge kind="price">{label}</CaseMetadataBadge>;
}
