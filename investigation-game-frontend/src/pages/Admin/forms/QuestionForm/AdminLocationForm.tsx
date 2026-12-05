import ChoiceEditorCard from '../Shared/ChoiceEditorCard';
import MediaUploader from '@/pages/Admin/components/MediaUploader';
import { CoordinatePicker, type CoordinateMarker } from '@/pages/Admin/components/AdminUI';
import { getChoiceCoordinate } from '@/pages/Admin/utils/coordinates';
import type { BaseNodeFormProps } from '@/pages/Admin/utils/questionUtils';
import { useAdminTranslation } from '@/pages/Admin/hooks/useAdminTranslation';
import adminDashboard from '../../AdminDashboard.module.css';

interface AdminLocationFormProps extends BaseNodeFormProps {
  setImage: (file: File | null) => void;
  activeCoordinateTarget: string | number | null;
  setActiveCoordinateTarget: (val: string | number | null) => void;
  handleCoordinateSelect: (x: string, y: string) => void;
}

export default function AdminLocationForm({
  state, setters, actions, status, previews, setImage, activeCoordinateTarget, setActiveCoordinateTarget, handleCoordinateSelect
}: AdminLocationFormProps) {
  const imageUrl = useCaseMedia(previews.image, true);
  const { adminT } = useAdminTranslation();
  const t = adminT.forms.locationForm;

  // Transform the structured choice metadata into visual markers
  const markers: CoordinateMarker[] = state.choices.reduce<CoordinateMarker[]>((acc, c) => {
    const coordinate = getChoiceCoordinate(c);
    if (coordinate) {
      acc.push({
        id: c.id!,
        x: coordinate.x,
        y: coordinate.y,
        label: coordinate.label,
        isTargeting: activeCoordinateTarget === c.id
      });
    }
    return acc;
  }, []);

  return (
    <div className={`${adminDashboard['admin-form-container']} glass-panel`} style={{ display: 'flex', flexDirection: 'column', gap: '2.5rem' }}>
      <form onSubmit={actions.handleSubmit} className={adminDashboard['admin-form']}>
        <div className={adminDashboard['form-group']}>
          <label>{t.sceneTitleLabel}</label>
          <textarea className={adminDashboard['admin-textarea']} style={{ minHeight: '80px' }} required value={state.text} onChange={(e) => setters.setText(e.target.value)} />
        </div>

        <div className={adminDashboard['admin-form-row']} style={{ marginTop: '1rem' }}>
          <div className={adminDashboard['form-group']} style={{ flex: 1 }}>
            <MediaUploader
              label={t.envMapLabel}
              accept="image/*"
              errors={status.imageErrors}
              ref={actions.registerFileRef('image')}
              onChange={setImage}
            />
          </div>
        </div>

        {imageUrl && (
          <CoordinatePicker
            imageUrl={imageUrl}
            isTargeting={!!activeCoordinateTarget}
            targetingBannerText={t.targetingBanner}
            cancelTargetBtnText={t.cancelTargetBtn}
            onCancelTargeting={() => setActiveCoordinateTarget(null)}
            onCoordinateSelect={handleCoordinateSelect}
            markers={markers}
          />
        )}

        <div className="qf-choices-list" style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1.5rem' }}>
          {state.choices.map((choice, index) => (
            <ChoiceEditorCard
              key={choice.id || index} 
              currentAreaId={state.editingId}
              index={index} 
              choice={choice} 
              updateChoice={(updated) => setters.setChoices(state.choices.map(c => c.id === choice.id ? updated : c))} 
              removeChoice={() => setters.setChoices(state.choices.filter(c => c.id !== choice.id))}
              isTargeting={activeCoordinateTarget === choice.id}
              onToggleTarget={() => setActiveCoordinateTarget(activeCoordinateTarget === choice.id ? null : (choice.id || null))} 
            />
          ))}
        </div>

        <button 
          type="button" 
          onClick={() => setters.setChoices([...state.choices, { id: crypto.randomUUID(), text: '', outcomes: {}, requirements: {} }])} 
          className="btn-secondary" 
          style={{ padding: '0.75rem', width: '100%', marginTop: '1rem' }}
        >
          {t.addSceneBtn}
        </button>

        <button type="submit" className="btn-primary" disabled={status.isProcessing} style={{ background: state.editingId ? 'var(--accent-amber)' : 'var(--accent-cyan)', color: 'var(--bg-dark)', marginTop: '2rem' }}>
          {status.isProcessing ? t.processingBtn : t.commitSceneBtn}
        </button>
      </form>
    </div>
  );
}
import { useCaseMedia } from '@/hooks/useCaseMedia';
