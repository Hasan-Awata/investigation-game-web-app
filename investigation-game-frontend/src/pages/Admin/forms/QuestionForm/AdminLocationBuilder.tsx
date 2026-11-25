import { notificationIcons } from '@/components/notificationIcons';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { useCoordinateMapper } from '@/pages/Admin/hooks/useCoordinateMapper';
import { useObjectUrl } from '@/pages/Admin/hooks/useObjectUrl';
import { useNodeForm } from '@/pages/Admin/hooks/useAdminForm';
import NodeBuilderCanvas from './NodeBuilderCanvas';
import AdminLocationForm from './AdminLocationForm';
import EntityList from '../Shared/EntityList';
import type { Question } from '@/types';
import { useAdminTranslation } from '@/pages/Admin/hooks/useAdminTranslation';
import adminLocationBuilder from './AdminLocationBuilder.module.css';

function SceneThumbnail({ source }: { source?: string }) {
  const image = useCaseMedia(source, true);
  return <div className={adminLocationBuilder['scene-thumbnail']} style={{ backgroundImage: `url(${image || '/placeholder-crime-scene.jpg'})` }} />;
}

export default function AdminLocationBuilder() {
  const [image, setImage] = useState<File | null>(null);
  const imageObjectUrl = useObjectUrl(image);
  const { adminT } = useAdminTranslation();
  const t = adminT.forms.locationBuilder;

  const { state, setters, actions, status } = useNodeForm();
  const { activeCoordinateTarget, setActiveCoordinateTarget, handleCoordinateSelect } = useCoordinateMapper(state.choices, setters.setChoices);

  const handleCreateNewScene = () => {
    actions.clearForm();
    setImage(null);
    setters.setIsFormOpen(true);
    setters.setChoices([{ id: crypto.randomUUID(), text: '', outcomes: {}, requirements: {} }]);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (state.choices.some(c => !c.text.trim())) {
      toast.error(t.mappingError, { icon: notificationIcons.validationError });
      return;
    }
    actions.handleSubmit(e, { image });
  };

  return (
    <NodeBuilderCanvas requiredType="location" title={t.canvasTitle}>
      {({ savedNodes }) => {
        const activeNode = savedNodes.find((q: Question) => q.id === state.editingId);
        const previewUrl = imageObjectUrl ?? (activeNode?.img_url || null);

        return (
          <>
            {!state.isFormOpen && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button className="btn-primary" style={{ width: 'auto', padding: '0.75rem 2rem' }} onClick={handleCreateNewScene}>
                    {t.appendSceneBtn}
                  </button>
                </div>
                <EntityList<Question>
                  title={t.scenesTitle} items={savedNodes} emptyMessage={t.emptyScenesMsg}
                  keyExtractor={(q) => q.id} isProcessing={status.isProcessing} onEdit={actions.handleEdit} onDelete={actions.handleDelete}
                  renderItemContent={(scene) => (
                    <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'center' }}>
                      <SceneThumbnail source={scene.img_url ?? undefined} />
                      <div>
                        <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent-cyan)', fontSize: '0.8rem' }}>{t.sceneIdBadge(scene.id)}</span>
                        <h4 style={{ margin: '0.25rem 0', color: 'var(--text-primary)' }}>{scene.text || t.unnamedScene}</h4>
                      </div>
                    </div>
                  )}
                />
              </div>
            )}

            {state.isFormOpen && (
              <AdminLocationForm
                state={state} setters={setters} status={status} previews={{ image: previewUrl }}
                actions={{ registerFileRef: actions.registerFileRef, handleSubmit, handleCancel: actions.clearForm }}
                setImage={setImage} activeCoordinateTarget={activeCoordinateTarget} setActiveCoordinateTarget={setActiveCoordinateTarget}
                handleCoordinateSelect={handleCoordinateSelect}
              />
            )}
          </>
        );
      }}
    </NodeBuilderCanvas>
  );
}
import { useCaseMedia } from '@/hooks/useCaseMedia';
