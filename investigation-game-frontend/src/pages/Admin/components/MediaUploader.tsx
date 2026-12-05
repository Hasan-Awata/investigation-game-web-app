import { forwardRef, useId, useState } from 'react';
import { AdminFileInput } from './AdminUI';
import { useAdminTranslation } from '../hooks/useAdminTranslation';
import adminForms from '../forms/Shared/AdminForms.module.css';
import { useCaseMediaState } from '@/hooks/useCaseMedia';

interface MediaUploaderProps {
  label: string;
  hint?: string;
  accept: 'image/*' | 'audio/*';
  previewUrl?: string | null;
  errors?: string[];
  disabled?: boolean;
  previewFeedback?: { loading: string; unavailable: string };
  onChange: (file: File | null) => void;
}

const MediaUploader = forwardRef<HTMLInputElement, MediaUploaderProps>(({
  label, hint, accept, previewUrl: source, errors, disabled, previewFeedback, onChange
}, ref) => {
  const { adminT } = useAdminTranslation();
  const isImage = accept === 'image/*';
  const { imageHint, audioHint, imageTooLarge, audioTooLarge } = adminT.component.mediaUpload;
  const { url: previewUrl, pending } = useCaseMediaState(source, true);
  const [unreadableUrl, setUnreadableUrl] = useState('');
  const [sizeRejected, setSizeRejected] = useState(false);
  const errorId = useId();
  const error = sizeRejected ? (isImage ? imageTooLarge : audioTooLarge) : errors?.join(' ');
  const previewFailed = previewFeedback && source && !pending && (!previewUrl || previewUrl === unreadableUrl);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const tooLarge = Boolean(file && file.size > (isImage ? 4 : 10) * 1024 * 1024);
    setSizeRejected(tooLarge);
    if (tooLarge) {
      e.target.value = '';
    }
    onChange(tooLarge ? null : file ?? null);
  };

  return (
    <div className={adminForms['media-uploader-group']}>
      <AdminFileInput
        label={label}
        hint={[isImage ? imageHint : audioHint, hint].filter(Boolean).join(' ')}
        accept={isImage ? '.jpg,.jpeg,.png,.webp' : '.mp3,.ogg,.wav'}
        disabled={disabled}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? errorId : undefined}
        ref={ref}
        onChange={handleFileChange}
      />
      
      {error && <p id={errorId} role="alert">{error}</p>}
      {previewFeedback && pending && (
        <div role="status" className={adminForms['media-preview-status']}>
          <progress aria-hidden="true" />
          <span>{previewFeedback.loading}</span>
        </div>
      )}
      {previewFeedback && previewFailed && <p role="status">{previewFeedback.unavailable}</p>}
      {previewUrl && !previewFailed && accept === 'image/*' && (
        <img
          src={previewUrl}
          alt={label}
          onError={() => setUnreadableUrl(previewUrl)}
          className={adminForms['media-uploader-preview']}
        />
      )}
      {previewUrl && !previewFailed && accept === 'audio/*' && (
        <audio
          controls
          aria-label={label}
          src={previewUrl}
          onError={() => setUnreadableUrl(previewUrl)}
          className={adminForms['media-uploader-audio']}
        />
      )}
    </div>
  );
});

MediaUploader.displayName = 'MediaUploader';
export default MediaUploader;
