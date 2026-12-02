import type { ReactNode } from 'react';
import styles from './CampaignTab.module.css';

export default function CampaignPreviewShell({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`${styles['preview-column']} ${className ?? ''}`}>{children}</div>;
}
