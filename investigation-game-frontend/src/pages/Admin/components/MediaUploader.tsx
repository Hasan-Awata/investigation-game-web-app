import { notificationIcons } from '@/components/notificationIcons';
import { forwardRef, useId, useState } from 'react';
import toast from 'react-hot-toast';
import { AdminFileInput } from './AdminUI';
import { validateImageSize, validateAudioSize } from '../utils/validators';
import adminForms from '../forms/Shared/AdminForms.module.css';
import { useCaseMediaState } from '@/hooks/useCaseMedia';

interface MediaUploaderProps {
  label: string;
  hint?: string;
  accept: 'image/*' | 'audio/*';
  previewUrl?: string | null;
  maxSizeMB?: number;
  errors?: string[];
  disabled?: boolean;
  previewFeedback?: { loading: string; unavailable: string };
  onChange: (file: File | null) => void;
}

const MediaUploader = forwardRef<HTMLInputElement, MediaUploaderProps>(({
  label, hint, accept, previewUrl: source, maxSizeMB, errors, disabled, previewFeedback, onChange
}, ref) => {
  const { url: previewUrl, pending } = useCaseMediaState(source, true);
  const [unreadableUrl, setUnreadableUrl] = useState('');
  const errorId = useId();
  const showError = Boolean(errors?.length);
  const previewFailed = previewFeedback && source && !pending && (!previewUrl || previewUrl === unreadableUrl);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) { onChange(null); return; }

    const error = accept === 'image/*' ? validateImageSize(file, maxSizeMB) : validateAudioSize(file);

    if (!error) {
      onChange(file);
    } else {
      toast.error(error, { icon: notificationIcons.validationError });
      onChange(null);
      e.target.value = ''; 
    }
  };

  return (
    <div className={adminForms['media-uploader-group']}>
      <AdminFileInput
        label={label}
        hint={hint}
        accept={accept}
        disabled={disabled}
        aria-invalid={showError || undefined}
        aria-describedby={showError ? errorId : undefined}
        ref={ref}
        onChange={handleFileChange}
      />
      
      {showError && <p id={errorId} role="alert">{errors?.join(' ')}</p>}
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
