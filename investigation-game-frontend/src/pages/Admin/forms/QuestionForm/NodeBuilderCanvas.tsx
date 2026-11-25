import type { ReactNode } from 'react';
import { useAdminContext } from '@/pages/Admin/context/AdminContext.shared';
import LevelBuilderGuard from '../Shared/LevelBuilderGuard';
import type { Question, Zone, Level } from '@/types';
import type { AdminCase } from '@/services/adminContract';
import { useAdminTranslation } from '@/pages/Admin/hooks/useAdminTranslation';
import adminDashboard from '../../AdminDashboard.module.css';

interface CanvasContext {
  levelId: string;
  selectedCase: Pick<AdminCase, 'id' | 'title'> | undefined;
  selectedZone: Zone | undefined;
  selectedLevel: Level | undefined;
  savedNodes: Question[];
}

interface NodeBuilderCanvasProps {
  requiredType: 'interrogation' | 'location';
  title: string;
  children: (context: CanvasContext) => ReactNode;
}

export default function NodeBuilderCanvas({ requiredType, title, children }: NodeBuilderCanvasProps) {
  const { levelId, selectedCase, selectedZone, selectedLevel } = useAdminContext();
  const { adminT } = useAdminTranslation();
  const t = adminT.forms.nodeBuilderCanvas;

  const savedNodes: Question[] = selectedLevel?.questions || [];

  return (
    <LevelBuilderGuard requiredType={requiredType}>
      <div className={`${requiredType}-builder-container`}>
        <div className={`${adminDashboard['admin-form-container']} glass-panel`} style={{ padding: '1.5rem', marginBottom: '1rem' }}>
          <h3 style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent-cyan)', margin: '0 0 0.5rem 0' }}>
            {title}
          </h3>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
            {t.targetingHeader(selectedCase?.title, selectedZone?.title, selectedLevel?.title)}
          </span>
        </div>

        {/* Injecting the context down to the specific mechanic implementation */}
          {children({ levelId, selectedCase, selectedZone, selectedLevel, savedNodes })}
      </div>
    </LevelBuilderGuard>
  );
}
