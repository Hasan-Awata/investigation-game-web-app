import { notificationIcons } from '@/components/notificationIcons';
import React, { useId, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useAdminCases } from '@/pages/Admin/hooks/useAdminData';
import { useAdminForm } from '@/pages/Admin/hooks/useAdminForm';
import { useObjectUrl } from '@/pages/Admin/hooks/useObjectUrl';
import { useAdminTranslation } from '@/pages/Admin/hooks/useAdminTranslation';
import EntityDashboard from '@/pages/Admin/components/EntityDashboard';
import MediaUploader from '@/pages/Admin/components/MediaUploader';
import CaseBundleDropzone from '@/pages/Admin/components/CaseBundleDropzone';
import { AdminRow, AdminInput, AdminTextarea, AdminCheckbox } from '@/pages/Admin/components/AdminUI';
import { validateCaseForm } from '@/pages/Admin/utils/validators';
import { exportAdminCase } from '@/services/adminApi';
import { downloadBlob, slugifyFilename } from '@/pages/Admin/utils/download';
import type { AdminCaseRow } from '@/services/adminContract';
import type { ValidationErrors } from '@/utils/Result';
import adminForms from './Shared/AdminForms.module.css';
import adminDashboard from '../AdminDashboard.module.css';

const initialFormState = {
  price_usd: '', title: '', story: '', XP_on_solve: '100', rating_stars: '5.0',
  age_rating: 'Mature 17+', estimated_playtime: '60 Minutes', difficulty: 'Standard', tags: '',
  author_name: 'System', is_published: false, clear_map: false
};

export default function CaseForm() {
  const { data: cases = [], isLoading: isFetchingCases } = useAdminCases();
  const [image, setImage] = useState<File | null>(null);
  const [map, setMap] = useState<File | null>(null);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const publishErrorId = useId();
  const imagePreviewUrl = useObjectUrl(image);
  const mapPreviewUrl = useObjectUrl(map);
  const coverInput = useRef<HTMLInputElement>(null);
  const mapInput = useRef<HTMLInputElement>(null);

  const { adminT } = useAdminTranslation();
  const t = adminT.forms.caseForm;
  const previewFeedback = adminT.component.mediaPreview;

  const {
    formData, updateField, editingId, clearForm, handleSubmit, handleEditInit, handleDelete, isProcessing
  } = useAdminForm({
    entityType: 'case',
    initialState: initialFormState,
    onValidationErrors: setErrors,
    onReset: () => {
      setImage(null);
      setMap(null);
      if (coverInput.current) coverInput.current.value = '';
      if (mapInput.current) mapInput.current.value = '';
    },
    validator: data => validateCaseForm(data, t.invalidPrice)
  });
  const savedCase = cases.find(entry => entry.id === editingId);
  const publishErrors = formData.is_published ? errors.is_published ?? [] : [];
  const publishInvalid = publishErrors.length > 0;

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    handleSubmit(e, { image, map });
  };

  const onEdit = (c: AdminCaseRow) => {
    handleEditInit(c, (caseObj) => ({
      price_usd: caseObj.price_usd_cents == null ? '' : (caseObj.price_usd_cents / 100).toFixed(2),
      title: caseObj.title || '',
      story: caseObj.story || '',
      XP_on_solve: String(caseObj.XP_on_solve),
      rating_stars: String(caseObj.rating_stars ?? '5.0'),
      age_rating: caseObj.age_rating || 'Mature 17+',
      estimated_playtime: caseObj.estimated_playtime || '60 Minutes',
      difficulty: caseObj.difficulty || 'Standard',
      tags: Array.isArray(caseObj.tags) ? caseObj.tags.join(', ') : (caseObj.tags || ''),
      author_name: caseObj.author_name || 'System',
      is_published: !!caseObj.is_published,
      clear_map: false,
    }));
  };

  const handleExport = async (c: AdminCaseRow) => {
    const result = await exportAdminCase(c.id);
    if (!result.isSuccess) {
      toast.error(result.errors ? (
        <div>
          {result.errorMessage}
          <ul>
            {Object.entries(result.errors).flatMap(([path, messages]) => messages.map((message, index) => (
              <li key={`${path}-${index}`}><code>{path}</code>: {message}</li>
            )))}
          </ul>
        </div>
      ) : result.errorMessage);
      return;
    }
    downloadBlob(result.value, `${slugifyFilename(c.title)}-case-bundle.zip`);
    toast.success(`Exported "${c.title}".`, { icon: notificationIcons.exported });
  };

  const submitLabel = {
    creating: t.commitCase,
    editing: t.updateCase,
    processing: t.processingData
  };

  return (
    <EntityDashboard<AdminCaseRow>
      entityName={t.entityName}
      listTitle={t.manageTitle}
      items={cases}
      editingId={editingId}
      isProcessing={isProcessing}
      emptyMessage={isFetchingCases ? t.loadingArchive : t.noCases}
      keyExtractor={(c) => c.id}
      onClear={clearForm}
      onEdit={onEdit}
      onDelete={(c) => handleDelete(c.id, t.deleteConfirm(c.title))}
      onExport={handleExport}
      renderItemContent={(c) => (
        <>
          <span className={`entity-tag ${c.is_published ? 'published' : 'draft'}`}>
            [{c.is_published ? t.publishedTag : t.draftTag}]
          </span>
          <span className="entity-id">ID: {c.id}</span>
          <strong>{c.title}</strong>
        </>
      )}
      submitLabel={submitLabel}
    >
      {!editingId && <CaseBundleDropzone />}

      <form id="admin-entity-form" onSubmit={onSubmit} className={adminDashboard['admin-form']}>
        <div>
          <AdminCheckbox
            checked={formData.is_published}
            onChange={event => updateField('is_published', event.target.checked)}
            labelTitle={formData.is_published ? t.livePublished : t.draftClassified}
            description={formData.is_published ? t.liveDescription : t.draftDescription}
            className={formData.is_published ? adminForms['status-live'] : adminForms['status-draft']}
            aria-invalid={publishInvalid || undefined}
            aria-describedby={publishInvalid ? publishErrorId : undefined}
          />
          {publishInvalid && (
            <div id={publishErrorId} role="alert">
              <ul className={adminForms['case-publish-errors']}>
                {publishErrors.map(message => <li key={message}><bdi>{message}</bdi></li>)}
              </ul>
            </div>
          )}
        </div>
        
        <AdminInput label={t.titleLabel} required value={formData.title} onChange={(e) => updateField('title', e.target.value)} />
        
        <AdminInput aria-label={t.priceLabel} inputMode="decimal" label={t.priceLabel} value={formData.price_usd} onChange={(e) => updateField('price_usd', e.target.value)} />

        <AdminTextarea label={t.storyLabel} required value={formData.story} onChange={(e) => updateField('story', e.target.value)} />

        <AdminRow>
          <AdminInput label={t.rewardXpLabel} type="number" required value={formData.XP_on_solve} onChange={(e) => updateField('XP_on_solve', e.target.value)} />
        </AdminRow>

        <AdminRow>
          <AdminInput label={t.difficultyLabel} required value={formData.difficulty} onChange={(e) => updateField('difficulty', e.target.value)} />
          <AdminInput label={t.playtimeLabel} required value={formData.estimated_playtime} onChange={(e) => updateField('estimated_playtime', e.target.value)} />
          <AdminInput label={t.ageRatingLabel} required value={formData.age_rating} onChange={(e) => updateField('age_rating', e.target.value)} />
        </AdminRow>

        <AdminRow>
<AdminInput label={t.userRatingLabel} type="number" step="0.1" required value={formData.rating_stars} onChange={(e) => updateField('rating_stars', e.target.value)} />
        <AdminInput label={t.authorLabel} required value={formData.author_name} onChange={(e) => updateField('author_name', e.target.value)} />
        </AdminRow>

        <AdminInput label={t.tagsLabel} placeholder={t.tagsPlaceholder} value={formData.tags} onChange={(e) => updateField('tags', e.target.value)} />

        <MediaUploader
          label={`${t.coverImageLabel} ${editingId ? t.coverImageEditSuffix : ''}`}
          hint={t.coverImageHint}
          accept="image/*"
          ref={coverInput}
          previewUrl={image ? imagePreviewUrl : savedCase?.img_url}
          previewFeedback={previewFeedback}
          errors={errors.image}
          disabled={isProcessing}
          onChange={setImage}
        />

        <MediaUploader
          label={t.mapLabel}
          hint={t.mapDimensionsHint}
          accept="image/*"
          ref={mapInput}
          previewUrl={map ? mapPreviewUrl : formData.clear_map ? null : savedCase?.map_url}
          previewFeedback={previewFeedback}
          errors={[...(errors.map ?? []), ...(errors.clear_map ?? [])]}
          disabled={isProcessing}
          onChange={file => {
            setMap(file);
            if (file) updateField('clear_map', false);
          }}
        />
        {savedCase?.map_url && (
          <AdminCheckbox
            id="admin-clear-case-map"
            labelTitle={t.removeMap}
            checked={formData.clear_map}
            disabled={isProcessing}
            onChange={event => {
              updateField('clear_map', event.target.checked);
              if (event.target.checked) {
                setMap(null);
                if (mapInput.current) mapInput.current.value = '';
              }
            }}
          />
        )}

      </form>
    </EntityDashboard>
  );
}
