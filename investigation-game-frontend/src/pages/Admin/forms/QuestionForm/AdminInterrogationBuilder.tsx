import { useState } from 'react';
import NodeBuilderCanvas from './NodeBuilderCanvas';
import AdminInterrogationForm from './AdminInterrogationForm';
import type { AdminQuestion as Question, AdminChoice as Choice } from '@/types';
import { useAdminTranslation } from '@/pages/Admin/hooks/useAdminTranslation';
import adminInterrogationBuilder from './AdminInterrogationBuilder.module.css';

interface DraftNode {
  id: string;
  text: string;
  choices: Choice[];
}

export default function AdminInterrogationBuilder() {
  const [draftNodes, setDraftNodes] = useState<DraftNode[]>([]);
  
  const { adminT } = useAdminTranslation();
  const t = adminT.forms.interrogationBuilder;

  const addDraftNode = () => {
    setDraftNodes([...draftNodes, { id: `draft_${Date.now()}`, text: '', choices: [] }]);
  };

  return (
    <NodeBuilderCanvas requiredType="interrogation" title={t.canvasTitle}>
      {({ levelId, savedNodes }) => {
        // Domain-specific logic remains isolated here
        const hasTerminalNode = savedNodes.some((n: Question) => {
          if (!n.choices || n.choices.length === 0) return true;
          return n.choices.some((c: Choice) => !c.outcomes?.next_question_id);
        });

        return (
          <>
            {!hasTerminalNode && savedNodes.length > 0 && (
              <div className="terminal-text error" style={{ background: 'rgba(163, 50, 50, 0.1)', padding: '1rem', border: '1px solid var(--accent-crimson)', borderRadius: '8px', margin: '0 1rem 1rem' }}>
                {t.criticalWarning}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 1rem', marginBottom: '1rem' }}>
              <span style={{ color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
                {t.nodeStats(savedNodes.length, draftNodes.length)}
              </span>
              <button className="btn-primary" style={{ width: 'auto', padding: '0.75rem 2rem' }} onClick={addDraftNode}>
                {t.appendNodeBtn}
              </button>
            </div>

            <div className={adminInterrogationBuilder['interrogation-workspace']}>
              {savedNodes.map((node) => (
                <AdminInterrogationForm key={node.id} nodeData={node} levelId={levelId} onSaved={() => {}} onDeleted={() => {}} />
              ))}

              {draftNodes.map((node) => (
                <AdminInterrogationForm
                  key={node.id}
                  nodeData={node}
                  levelId={levelId}
                  onSaved={() => setDraftNodes(draftNodes.filter(d => d.id !== node.id))}
                  onDeleted={() => setDraftNodes(draftNodes.filter(d => d.id !== node.id))}
                />
              ))}

              {savedNodes.length === 0 && draftNodes.length === 0 && (
                <div className="terminal-text" style={{ gridColumn: '1 / -1' }}>{t.emptyWorkspace}</div>
              )}
            </div>
          </>
        );
      }}
    </NodeBuilderCanvas>
  );
}