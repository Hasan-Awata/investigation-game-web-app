import { useRef, useState } from 'react';
import { useAdminContext } from '@/pages/Admin/context/AdminContext.shared';
import { useAdminForm } from '@/pages/Admin/hooks/useAdminForm';
import { useObjectUrl } from '@/pages/Admin/hooks/useObjectUrl';
import { useAdminTranslation } from '@/pages/Admin/hooks/useAdminTranslation';
import EntityDashboard from '@/pages/Admin/components/EntityDashboard';
import MediaUploader from '@/pages/Admin/components/MediaUploader';
import TemplateEditor from './Shared/TemplateEditor';
import { readTemplate, templateDefinition } from '@/features/evidence/presentation/catalog';
import { useTranslation } from 'react-i18next';
import EvidenceMetadataFields from './Shared/EvidenceMetadataFields';
import { AdminCheckbox, AdminInput } from '@/pages/Admin/components/AdminUI';
import type { AdminEvidence } from '@/types/evidence';
import type { ValidationErrors } from '@/utils/Result';
import adminForms from './Shared/AdminForms.module.css';
import adminDashboard from '../AdminDashboard.module.css';

const isPaper = (type: string) => type === 'document' || type === 'forensic';

const getEvidenceMetadataTemplate = (evidenceType: string): Record<string, unknown> => {
  if (evidenceType === 'testimony') {
    return {
      agency: "",
      title: "",
      date: "",
      case_number: "",
      subject_name: "",
      interviewer: "",
      context: "",
      transcript: ""
    };
  }

  return {};
};

const initialFormState = {
  title: '',
  description: '',
  evidence_type: 'document',
  metadata: {} as Record<string, unknown>,
  is_initial: true,
  is_vital_for_conviction: false,
  img_url: null as string | null,
  audio_url: null as string | null,
  clear_img: false,
  clear_audio: false,
};

export default function EvidenceForm() {
  const { caseId, selectedCase } = useAdminContext();
  const { adminT } = useAdminTranslation();
  const t = adminT.forms.evidenceForm;
  const previewFeedback = adminT.component.mediaPreview;
  const { i18n } = useTranslation();
  const locale = i18n.language?.startsWith('ar') ? 'ar' : 'en';

  const [image, setImage] = useState<File | null>(null);
  const [audio, setAudio] = useState<File | null>(null);
  const [templateFiles, setTemplateFiles] = useState<Record<string, File>>({});
  const [errors, setErrors] = useState<ValidationErrors>({});
  const imageInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const imagePreviewUrl = useObjectUrl(image);
  const audioPreviewUrl = useObjectUrl(audio);

  const {
    formData, setFormData, updateField, editingId, clearForm, handleSubmit, handleEditInit, handleDelete, isProcessing
  } = useAdminForm({
    entityType: 'evidence',
    initialState: initialFormState,
    basePayload: { case_id: caseId },
    onValidationErrors: setErrors,
    onReset: () => {
      setImage(null);
      setAudio(null);
      setTemplateFiles({});
      if (imageInput.current) imageInput.current.value = '';
      if (audioInput.current) audioInput.current.value = '';
    },
    validator: data => {
      if (!isPaper(data.evidence_type)) return null;
      const selected = readTemplate(data.metadata);
      return selected && templateDefinition(selected.id, selected.version) ? null :
        locale === 'ar' ? 'اختر قالبًا للدليل.' : 'Choose an evidence template.';
    }
  });

  const isDocType = isPaper(formData.evidence_type);
  const supportsImage = formData.evidence_type === 'image' || formData.evidence_type === 'testimony';
  const supportsAudio = formData.evidence_type === 'audio';
  const savedEvidence = selectedCase?.evidences.find(ev => ev.id === editingId);
  const template = readTemplate(formData.metadata);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    const files: Record<string, File | null> = {};
    if (supportsImage && image) files.image = image;
    if (supportsAudio && audio) files.audio = audio;
    if (isDocType && template) Object.entries(templateFiles).forEach(([key, file]) => {
      files[`template_images[${key}]`] = file;
    });
    handleSubmit(e, files);
  };

  const onEdit = (ev: AdminEvidence) => {
    let rawMetadata = ev.metadata;
    const savedTemplate = readTemplate(rawMetadata);
    if (rawMetadata && savedTemplate?.id === 'financial_records' && savedTemplate.version === 1) {
      const values = { ...savedTemplate.values };
      delete values.agent;
      delete values.inquiry_date;
      delete values.handling;
      rawMetadata = { ...rawMetadata, template: { ...savedTemplate, values } };
    }
    handleEditInit(ev, (ed): typeof initialFormState => ({
      title: ed.title,
      description: ed.description || '',
      evidence_type: ed.evidence_type,
      metadata: { ...rawMetadata },
      is_initial: !!ed.is_initial,
      is_vital_for_conviction: !!ed.is_vital_for_conviction,
      img_url: null,
      audio_url: null,
      clear_img: false,
      clear_audio: false,
    }));
  };

  const contextMissing = !caseId || !selectedCase ? (
    <div className={`${adminDashboard['admin-form-container']} glass-panel ${adminForms['admin-missing-context']}`}>
      <h3>{t.missingContextTitle}</h3><p>{t.missingContextDesc}</p>
    </div>
  ) : null;

  const submitLabel = {
    creating: t.commitEvidence,
    editing: t.updateEvidence,
    processing: t.processingData
  };

  return (
    <EntityDashboard<AdminEvidence>
      entityName={t.entityName} listTitle={t.manageTitle} items={selectedCase?.evidences || []}
      editingId={editingId} isProcessing={isProcessing} emptyMessage={t.emptyMessage}
      contextHeader={t.targetCaseHeader(selectedCase?.title || '')} keyExtractor={(ev) => ev.id.toString()}
      onClear={clearForm} onEdit={onEdit} onDelete={(ev) => handleDelete(ev.id, t.deleteConfirm(ev.title))}
      renderItemContent={(ev) => (
        <>
          <span className={adminForms['admin-list-id']}>EX-{ev.id.toString().padStart(3, '0')}</span>
          <strong>{ev.title}</strong>
          <span className={adminForms['admin-list-badge']}>{ev.evidence_type}</span>
        </>
      )}
      contextMissing={contextMissing}
      submitLabel={submitLabel}
    >
      <form id="admin-entity-form" onSubmit={onSubmit} className={adminDashboard['admin-form']}>
        <AdminCheckbox checked={formData.is_initial} onChange={(e) => updateField('is_initial', e.target.checked)} labelTitle={t.initialEvidenceLabel} description={t.initialEvidenceDesc} className={adminForms['status-live']} />
        <AdminCheckbox checked={formData.is_vital_for_conviction} onChange={(e) => updateField('is_vital_for_conviction', e.target.checked)} labelTitle={t.vitalEvidenceLabel} description={t.vitalEvidenceDesc} className={adminForms['status-draft']} />
        <div className={adminDashboard['form-group']}>
          <label htmlFor="admin-evidence-type">{t.masterCategoryLabel}</label>
          <select
            id="admin-evidence-type"
            className={adminDashboard['admin-input']}
            disabled={isProcessing}
            value={formData.evidence_type}
            onChange={(e) => {
              const type = e.target.value;
              updateField('evidence_type', type);
              if (type !== 'image' && type !== 'testimony') {
                setImage(null);
                updateField('img_url', null);
              }
              if (type !== 'audio') {
                setAudio(null);
                updateField('audio_url', null);
              }
              if (isDocType && template && templateDefinition(template.id, template.version)?.types.some(entry => entry === type)) {
                return;
              }
              setTemplateFiles({});
              setFormData(prev => ({
                ...prev,
                metadata: getEvidenceMetadataTemplate(type),
              }));
            }}
          >
            <option value="document">{t.docOption}</option>
            <option value="forensic">{t.forensicOption}</option>
            <option value="testimony">{t.testimonyOption}</option>
            <option value="audio">{t.audioOption}</option>
            <option value="image">{t.imageOption}</option>
          </select>
        </div>
        <AdminInput label={t.evidenceTitleLabel} required value={formData.title} onChange={(e) => updateField('title', e.target.value)} />
        <AdminInput label={t.evidenceDescLabel} value={formData.description} onChange={(e) => updateField('description', e.target.value)} />

        {isDocType
          ? <TemplateEditor key={`${caseId}:${editingId ?? 'new'}`} type={formData.evidence_type} template={template}
              files={templateFiles} errors={errors} characters={selectedCase?.characters ?? []} onChange={(next, files) => {
                updateField('metadata', { ...formData.metadata, template: next });
                setTemplateFiles(files);
              }} />
          : formData.evidence_type === 'testimony' && <EvidenceMetadataFields metadata={formData.metadata} updateMeta={(key, value) => setFormData(prev => ({ ...prev, metadata: { ...prev.metadata, [key]: value } }))} />}


        {([
          { key: 'image', urlField: 'img_url', clear: 'clear_img', supported: supportsImage, saved: savedEvidence?.img_url,
            label: t.evidenceImageLabel, hint: t.imageHint, urlLabel: t.imageUrlLabel, removeLabel: t.removeImage,
            accept: 'image/*', input: imageInput, file: image, preview: imagePreviewUrl, setFile: setImage },
          { key: 'audio', urlField: 'audio_url', clear: 'clear_audio', supported: supportsAudio, saved: savedEvidence?.audio_url,
            label: t.audioLabel, hint: t.audioHint, urlLabel: t.audioUrlLabel, removeLabel: t.removeAudio,
            accept: 'audio/*', input: audioInput, file: audio, preview: audioPreviewUrl, setFile: setAudio },
        ] as const).map(({ key, urlField, clear, supported, saved, label, hint, urlLabel, removeLabel, accept, input, file, preview, setFile }) => {
          if (!supported && !saved) return null;

          const urlError = errors[urlField]?.join(' ');
          const urlErrorId = `admin-evidence-${key}-url-error`;
          const clearFile = () => {
            setFile(null);
            if (input.current) input.current.value = '';
          };

          return <div key={key} className={adminForms['media-uploader-group']}>
            {supported && <>
              <MediaUploader ref={input} label={label} hint={hint} accept={accept}
                previewUrl={file ? preview : formData[clear] ? null : saved}
                previewFeedback={previewFeedback} errors={errors[key]} disabled={isProcessing}
                onChange={next => {
                  setFile(next);
                  if (next) updateField(clear, false);
                }} />
              <AdminInput id={`admin-evidence-${key}-url`} label={urlLabel} disabled={isProcessing} dir="ltr"
                value={formData[urlField] ?? saved ?? ''}
                aria-invalid={Boolean(urlError) || undefined} aria-describedby={urlError ? urlErrorId : undefined}
                onChange={event => {
                  updateField(urlField, event.target.value);
                  updateField(clear, false);
                  clearFile();
                }} />
            </>}
            {urlError && <p id={urlErrorId} role="alert">{urlError}</p>}
            {saved && <AdminCheckbox id={`admin-evidence-${clear}`} labelTitle={removeLabel}
              checked={formData[clear]} disabled={isProcessing}
              onChange={event => {
                updateField(clear, event.target.checked);
                if (event.target.checked) clearFile();
              }} />}
          </div>;
        })}
      </form>
    </EntityDashboard>
  );
}
