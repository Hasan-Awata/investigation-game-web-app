import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import TemplateRenderer, { PAPER_WIDTH } from '@/features/evidence/presentation/TemplateRenderer';
import { latestTemplates, templateDefinition } from '@/features/evidence/presentation/catalog';
import { documentAssetOptions } from '@/features/evidence/presentation/templates/documentAssets';
import type { Field, ScalarField, Template } from '@/features/evidence/model';
import { useConfirm } from '@/pages/Admin/components/AdminUI/ConfirmContext';
import MediaUploader from '@/pages/Admin/components/MediaUploader';
import type { ValidationErrors } from '@/utils/Result';
import admin from '../../AdminDashboard.module.css';
import styles from './TemplateEditor.module.css';

interface Props {
  type: string;
  template?: Template;
  files: Record<string, File>;
  errors: ValidationErrors;
  characters: { id: number; name: string; img_url?: string | null }[];
  onChange: (template: Template, files: Record<string, File>) => void;
}

export default function TemplateEditor({ type, template, files, errors, characters, onChange }: Props) {
  const { i18n } = useTranslation();
  const locale = i18n.language?.startsWith('ar') ? 'ar' : 'en';
  const tr = (en: string, ar: string) => locale === 'ar' ? ar : en;
  const confirm = useConfirm();
  const fieldId = useId();
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const [urls, setUrls] = useState<Map<File, string>>(new Map());
  const [rowKeys, setRowKeys] = useState<Record<string, string[]>>({});
  const nextRowKey = useRef(0);
  const [zoom, setZoom] = useState(0.5);
  const preview = useRef<HTMLDivElement>(null);
  const imageInputs = useRef<Record<string, HTMLInputElement | null>>({});
  const choices = latestTemplates(type);
  const definition = template && templateDefinition(template.id, template.version);
  const filtered = choices.filter(entry => [entry.name.en, entry.name.ar, entry.category.en, entry.category.ar].some(text => text.toLowerCase().includes(query.trim().toLowerCase())));

  useEffect(() => {
    if (Object.keys(files).length === 0) return;
    const created = new Map(Object.values(files).map(file => [file, URL.createObjectURL(file)]));
    const frame = requestAnimationFrame(() => setUrls(created));
    return () => {
      cancelAnimationFrame(frame);
      created.forEach(url => URL.revokeObjectURL(url));
    };
  }, [files]);

  useEffect(() => {
    const element = preview.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setZoom(Math.min(1, entry.contentRect.width / PAPER_WIDTH)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [definition]);

  const update = (key: string, value: Template['values'][string]) => {
    if (template) onChange({ ...template, values: { ...template.values, [key]: value } }, files);
  };

  const select = async (id: string) => {
    const target = choices.find(entry => entry.id === id);
    if (!target || target.id === definition?.id) return;
    if (template && !await confirm({ message: tr('Replace this document with the selected template?', 'هل تريد استبدال هذا المستند بالقالب المحدد؟') })) return;
    setNotice('');
    setRowKeys({});
    const values = Object.fromEntries(target.fields.flatMap(field =>
      field.kind === 'asset' && field.default ? [[field.key, field.default]] : []));
    onChange({ id: target.id, version: target.version, values }, {});
  };

  const prefill = async (characterId: string) => {
    const character = characters.find(entry => String(entry.id) === characterId);
    const mapping = definition?.characterPrefill;
    if (!character || !template || !mapping) return;
    const { name, portrait: portraitField } = mapping;
    if ((template.values[name] || (portraitField && (template.values[portraitField] || files[portraitField]))) &&
      !await confirm({ message: tr('Replace the fields copied from the case character?', 'هل تريد استبدال الحقول المنسوخة من شخصية القضية؟') })) return;
    const portrait = portraitField ? character.img_url || '' : '';
    const managed = /\/api\/case-media\/\d+\/[a-f0-9]{64}\.(?:jpe?g|png|webp)(?:$|[?#])/i.test(portrait);
    setNotice(portrait && !managed ? tr('Upload a managed copy of this photograph to include it.', 'ارفع نسخة من هذه الصورة لإضافتها إلى المستند.') : '');
    const remainingFiles = { ...files };
    const values = { ...template.values, [name]: character.name };
    if (portraitField) {
      delete remainingFiles[portraitField];
      const input = imageInputs.current[`${fieldId}-${portraitField}`];
      if (input) input.value = '';
      values[portraitField] = managed ? portrait : '';
    }
    onChange({ ...template, values }, remainingFiles);
  };

  const issue = (path: string, id?: string) => errors[path]?.length ? <span className={styles.error} id={id} role="alert">{errors[path].join(' ')}</span> : null;
  const scalar = (field: ScalarField, value: string, change: (value: string) => void, id: string, path: string) => {
    const errorId = `${id}-error`;
    const invalid = Boolean(errors[path]?.length);
    const accessibility = { 'aria-invalid': invalid, 'aria-describedby': invalid ? errorId : undefined };
    const editor = field.kind === 'asset' || field.kind === 'choice'
      ? <select id={id} className={admin['admin-input']} {...accessibility} required={field.required} value={value} onChange={event => change(event.target.value)}>
          <option value="">{tr('None', 'بدون')}</option>
          {(field.kind === 'asset' ? documentAssetOptions(field.group).map(([key, asset]) => [key, asset.label] as const) : Object.entries(field.options)).map(([key, label]) => <option key={key} value={key}>{label[locale]}</option>)}
        </select>
      : field.kind === 'textarea'
      ? <textarea id={id} className={admin['admin-input']} dir="auto" {...accessibility} required={field.required} maxLength={field.max} rows={5} value={value} onChange={event => change(event.target.value)} />
      : <input id={id} className={admin['admin-input']} dir={field.kind === 'date' ? 'ltr' : 'auto'} {...accessibility} required={field.required} maxLength={field.max} type={field.kind === 'date' ? 'date' : 'text'} value={value} onChange={event => change(event.target.value)} />;
    return <label key={field.key} htmlFor={id}>{field.label[locale]}{field.required && ' *'}{editor}{issue(path, errorId)}</label>;
  };

  const imageField = (field: ScalarField, value: string, key: string, id: string,
    change: (value: string, files: Record<string, File>) => void) => {
    const path = `metadata.template.values.${key}`;
    return <div key={id}>
      <MediaUploader key={`${definition?.id}:${id}`} ref={input => { imageInputs.current[id] = input; }}
        label={field.label[locale]} accept="image/*"
        errors={[...(errors[path] ?? []), ...(errors[`template_images.${key}`] ?? [])]}
        onChange={file => {
          const next = { ...files };
          if (file) next[key] = file;
          else delete next[key];
          if (key === definition?.characterPrefill?.portrait) setNotice('');
          change(value, next);
        }} />
      {(value || files[key]) && <button type="button" onClick={() => {
        const next = { ...files };
        delete next[key];
        const input = imageInputs.current[id];
        if (input) input.value = '';
        change('', next);
      }}>{tr('Remove image', 'إزالة الصورة')}</button>}
    </div>;
  };

  const previewValues: Template['values'] = Object.fromEntries(Object.entries(template?.values ?? {}).map(([key, value]) => {
    if (!Array.isArray(value)) return [key, value];
    const group = definition?.fields.find((field): field is Extract<Field, { kind: 'rows' }> =>
      field.key === key && field.kind === 'rows');
    const images = group?.fields.filter(field => field.kind === 'image') ?? [];
    const rows = value.map((row, index) => {
      const current = { ...row };
      for (const field of images) {
        const url = urls.get(files[`${key}.${index}.${field.key}`]);
        if (url) current[field.key] = url;
      }
      return current;
    });
    return [key, rows];
  }));
  for (const [key, file] of Object.entries(files)) {
    const url = urls.get(file);
    if (url && !key.includes('.')) previewValues[key] = url;
  }
  const previewTemplate = template && { ...template, values: previewValues };

  return <div className={styles.editor}>
    <div className={styles.fields}>
      <label>{tr('Find a template', 'البحث عن قالب')}<input className={admin['admin-input']} type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <label>{tr('Evidence template', 'قالب الدليل')}
        <select className={admin['admin-input']} value={definition?.id ?? ''} onChange={e => void select(e.target.value)}>
          <option value="" disabled>{tr('Choose a template', 'اختر قالبًا')}</option>
          {Array.from(new Set(filtered.map(entry => entry.category[locale]))).sort().map(category => <optgroup key={category} label={category}>
            {filtered.filter(entry => entry.category[locale] === category).sort((a, b) => a.name[locale].localeCompare(b.name[locale], locale)).map(entry => <option key={entry.id} value={entry.id}>{entry.name[locale]}</option>)}
          </optgroup>)}
          {definition && !filtered.some(entry => entry.id === definition.id) && <option value={definition.id}>{definition.name[locale]}</option>}
        </select>
      </label>
      {['metadata.template', 'metadata.template.id', 'metadata.template.version'].map(path => <div key={path} hidden={!errors[path]?.length}>{issue(path)}</div>)}
      {!filtered.length && <p role="status">{choices.length
        ? tr('No templates match your search.', 'لا توجد قوالب تطابق البحث.')
        : tr('No templates are available for this evidence type.', 'لا توجد قوالب متاحة لهذا النوع من الأدلة.')}</p>}
      {template && definition && <>
        {characters.length > 0 && definition.characterPrefill && <label>{tr('Copy from a case character', 'نسخ معلومات شخصية من القضية')}
          <select className={admin['admin-input']} value="" onChange={e => void prefill(e.target.value)}>
            <option value="">{tr('Choose a character', 'اختر شخصية')}</option>
            {characters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
          </select>
        </label>}
        {notice && <p role="status">{notice}</p>}
        {definition.fields.map(field => {
          const value = template.values[field.key];
          const id = `${fieldId}-${field.key}`;
          const path = `metadata.template.values.${field.key}`;
          if (field.kind === 'image') return imageField(field, typeof value === 'string' ? value : '', field.key, id,
            (next, nextFiles) => onChange({ ...template, values: { ...template.values, [field.key]: next } }, nextFiles));
          if (field.kind !== 'rows') return scalar(field, typeof value === 'string' ? value : '', next => update(field.key, next), id, path);
          const rows = Array.isArray(value) ? value : [];
          const keys = rowKeys[field.key] ?? rows.map((_, index) => `saved-${index}`);
          const updateRow = (index: number, column: string, next: string, nextFiles = files) => {
            const updated = rows.map((row, position) => position === index ? { ...row, [column]: next } : row);
            onChange({ ...template, values: { ...template.values, [field.key]: updated } }, nextFiles);
          };
          const remove = (index: number) => {
            const nextFiles = { ...files };
            rows.forEach((_, position) => {
              if (position < index) return;
              field.fields.filter(column => column.kind === 'image').forEach(column => {
                const currentKey = `${field.key}.${position}.${column.key}`;
                delete nextFiles[currentKey];
                const following = files[`${field.key}.${position + 1}.${column.key}`];
                if (following) nextFiles[currentKey] = following;
              });
            });
            setRowKeys(previous => ({ ...previous, [field.key]: keys.filter((_, position) => position !== index) }));
            onChange({ ...template, values: { ...template.values, [field.key]: rows.filter((_, position) => position !== index) } }, nextFiles);
          };
          return <fieldset key={id} className={styles.rows}>
            <legend>{field.label[locale]}</legend>
            {issue(path)}
            {rows.map((row, index) => <div key={keys[index]} className={styles.row}>
              {field.fields.map(column => {
                const key = `${field.key}.${index}.${column.key}`;
                const inputId = `${id}-${keys[index]}-${column.key}`;
                const updateColumn = (next: string, nextFiles?: Record<string, File>) => updateRow(index, column.key, next, nextFiles);
                return column.kind === 'image'
                  ? imageField(column, row[column.key] || '', key, inputId, updateColumn)
                  : scalar(column, row[column.key] || '', updateColumn, inputId, `metadata.template.values.${key}`);
              })}
              <button type="button" onClick={() => remove(index)}>{tr(`Remove row ${index + 1}`, `إزالة الصف ${index + 1}`)}</button>
            </div>)}
            <button type="button" onClick={() => {
              const key = `new-${nextRowKey.current++}`;
              setRowKeys(previous => ({ ...previous, [field.key]: [...keys, key] }));
              update(field.key, [...rows, {}]);
            }}>{tr('Add row', 'إضافة صف')}</button>
          </fieldset>;
        })}
      </>}
    </div>
    {previewTemplate && <section className={styles.preview} ref={preview} aria-label={tr('Evidence preview', 'معاينة الدليل')}>
      <div style={{ zoom: zoom || 0.5 }}><TemplateRenderer template={previewTemplate} /></div>
    </section>}
  </div>;
}
