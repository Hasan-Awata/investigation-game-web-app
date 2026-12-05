import { useId, useState } from 'react';
import type { ValidationErrors } from '@/utils/Result';
import { useAdminContext } from '@/pages/Admin/context/AdminContext.shared';
import { useAdminForm } from '@/pages/Admin/hooks/useAdminForm';
import { useObjectUrl } from '@/pages/Admin/hooks/useObjectUrl';
import { useAdminTranslation } from '@/pages/Admin/hooks/useAdminTranslation';
import MediaUploader from '@/pages/Admin/components/MediaUploader';
import { AdminInput, AdminTextarea, AdminCheckbox, AdminSelect } from '@/pages/Admin/components/AdminUI';
import EntityDashboard from '@/pages/Admin/components/EntityDashboard';
import { validateCharacterForm } from '../utils/validators';
import { CharacterCharge, CharacterStatus, type AdminCharacter } from '@/types';
import adminForms from './Shared/AdminForms.module.css';
import adminDashboard from '../AdminDashboard.module.css';

const initialFormState = { zone_id: '', name: '', background: '', statement: '', is_guilty: false, charge: '', default_status: CharacterStatus.Available as CharacterStatus, store_locally: false, image: null as File | null };

export default function CharacterForm() {
  const { caseId, selectedCase, availableZones } = useAdminContext();
  const { adminT } = useAdminTranslation();
  const t = adminT.forms.characterForm;
  const fieldId = useId();
  const [errors, setErrors] = useState<ValidationErrors>({});
  const characters = selectedCase?.characters ?? [];

  const {
    formData, updateField, editingId, clearForm, handleSubmit, handleEditInit, handleDelete, isProcessing, registerFileRef,
  } = useAdminForm({
    entityType: 'character',
    initialState: initialFormState,
    basePayload: { case_id: caseId },
    validator: data => validateCharacterForm(data, availableZones.map(zone => zone.id), t),
    onValidationErrors: setErrors,
  });
  const imagePreviewUrl = useObjectUrl(formData.image);
  const savedPortrait = characters.find(character => character.id === editingId)?.img_url;

  const onEdit = (character: AdminCharacter) => {
    handleEditInit(character, (c) => ({
      ...initialFormState,
      zone_id: String(c.zone_id),
      name: c.name,
      background: c.background || '',
      statement: c.statement,
      is_guilty: !!c.is_guilty,
      charge: c.charge || '',
      default_status: c.default_status,
    }));
  };

  const missingCase = !caseId || !selectedCase;
  const contextMissing = missingCase || availableZones.length === 0 ? (
    <div className={`${adminDashboard['admin-form-container']} glass-panel ${adminForms['admin-missing-context']}`}>
      <h3>{missingCase ? t.missingContextTitle : t.missingZoneTitle}</h3>
      <p>{missingCase ? t.missingContextDesc : t.missingZoneDesc}</p>
    </div>
  ) : null;

  const submitLabel = {
    creating: t.commitCharacter,
    editing: t.updateCharacter,
    processing: t.processingData
  };

  return (
    <EntityDashboard<AdminCharacter>
      entityName={t.entityName} listTitle={t.manageTitle} items={characters}
      editingId={editingId} isProcessing={isProcessing} emptyMessage={t.emptyMessage}
      contextHeader={`CASE: ${selectedCase?.title || ''}`} keyExtractor={(c) => c.id}
      onClear={clearForm} onEdit={onEdit} onDelete={(c) => handleDelete(c.id, t.deleteConfirm(c.name))}
      renderItemContent={(c) => (
        <>
          <span className={`${adminForms['admin-list-id']} ${c.is_guilty ? adminForms['admin-list-guilty'] : ''}`}>PID-{c.id.toString().padStart(4, '0')}</span>
          <strong>{c.name}</strong>
          {c.default_status === 'deceased' && <span className={adminForms['admin-list-badge']} style={{ color: 'var(--accent-crimson)', borderColor: 'var(--accent-crimson)' }}>Deceased</span>}
        </>
      )}
      contextMissing={contextMissing}
      submitLabel={submitLabel}
    >
      <form id="admin-entity-form" onSubmit={(e) => handleSubmit(e)} className={adminDashboard['admin-form']}>
        <AdminCheckbox id={`${fieldId}-guilty`} checked={formData.is_guilty} onChange={(e) => updateField('is_guilty', e.target.checked)} labelTitle={t.guiltyVerdictLabel} description={t.guiltyVerdictDesc} className={adminForms['status-draft']} />
        
        <div className={adminDashboard['admin-form-row']}>
          <AdminInput id={`${fieldId}-name`} label={t.nameLabel} required value={formData.name} onChange={(e) => updateField('name', e.target.value)} />
          <AdminSelect 
            id={`${fieldId}-status`}
            label={t.defaultStatusLabel} 
            value={formData.default_status} 
            onChange={(e) => updateField('default_status', e.target.value)} 
            options={Object.values(CharacterStatus).map(s => ({ value: s, label: s.toUpperCase() }))} 
          />
        </div>

        {formData.is_guilty && (
          <AdminSelect 
            id={`${fieldId}-charge`}
            label={t.chargeLabel} 
            value={formData.charge} 
            onChange={(e) => updateField('charge', e.target.value)} 
            options={[{ value: '', label: '-- None --' }, ...Object.values(CharacterCharge).map(c => ({ value: c, label: c.toUpperCase() }))]} 
          />
        )}

        <AdminSelect
          id={`${fieldId}-zone`}
          label={t.zoneLabel}
          placeholder={t.zonePlaceholder}
          required
          value={formData.zone_id}
          onChange={e => updateField('zone_id', e.target.value)}
          options={availableZones.map(zone => ({ value: String(zone.id), label: zone.title }))}
        />
        <AdminTextarea id={`${fieldId}-background`} label={t.backgroundLabel} value={formData.background} onChange={(e) => updateField('background', e.target.value)} />
        <AdminTextarea
          id={`${fieldId}-statement`}
          label={t.statementLabel}
          required
          dir="auto"
          value={formData.statement}
          onChange={e => updateField('statement', e.target.value)}
        />
        <MediaUploader
          ref={registerFileRef('image')}
          label={t.portraitLabel}
          hint={t.imageHint}
          accept="image/*"
          errors={errors.image}
          previewUrl={imagePreviewUrl ?? savedPortrait}
          onChange={file => updateField('image', file)}
        />
      </form>
    </EntityDashboard>
  );
}
