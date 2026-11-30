import { AlertCircle, Check, Loader2, Mic, Square } from 'lucide-react';
import { useVoiceRecordingManager } from './VoiceRecordingManager';

export interface VoiceCaptureButtonProps {
  fieldId: string;
  fieldLabel: string;
  disabled?: boolean;
  compact?: boolean;
}

export function VoiceCaptureButton({
  fieldId,
  fieldLabel,
  disabled = false,
  compact = false,
}: VoiceCaptureButtonProps) {
  const manager = useVoiceRecordingManager();
  if (!manager) return null;

  const session = manager.activeSession;
  const isThisField = session?.fieldId === fieldId;
  const status = isThisField ? session.status : 'idle';

  const anotherFieldBusy = Boolean(
    session &&
      session.fieldId !== fieldId &&
      (session.status === 'recording' ||
        session.status === 'requesting_permission' ||
        session.status === 'processing'),
  );

  const isDisabled = disabled || anotherFieldBusy || !manager.isSupported;

  const handleClick = () => {
    if (isDisabled) return;
    if (isThisField && status === 'recording') {
      manager.stopCapture();
      return;
    }
    if (isThisField && (status === 'processing' || status === 'requesting_permission')) {
      return;
    }
    void manager.startCaptureForField(fieldId);
  };

  let title = `Dictate into ${fieldLabel}`;
  if (!manager.isSupported) {
    title = manager.unsupportedReason ?? 'Voice input is not supported in this browser.';
  } else if (anotherFieldBusy) {
    title = 'Another voice recording is currently in progress.';
  } else if (status === 'recording') {
    title = `Stop recording for ${fieldLabel}`;
  } else if (status === 'requesting_permission') {
    title = `Requesting microphone permission for ${fieldLabel}`;
  } else if (status === 'processing') {
    title = `Transcribing voice note for ${fieldLabel}`;
  } else if (status === 'review') {
    title = `Voice transcript ready for ${fieldLabel} (click to record again)`;
  } else if (status === 'error') {
    title = `Voice capture error for ${fieldLabel} (click to try again)`;
  } else if (status === 'completed') {
    title = `Voice transcript inserted into ${fieldLabel}`;
  }

  const sizeClass = compact ? 'h-7 w-7' : 'h-8 w-8';

  let visualClasses =
    'border-slate-200 bg-white text-slate-600 shadow-2xs hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 active:scale-95';
  if (!manager.isSupported || anotherFieldBusy || disabled) {
    visualClasses =
      'border-slate-200/80 bg-slate-100/90 text-slate-400 cursor-not-allowed';
  } else if (status === 'recording') {
    visualClasses =
      'border-rose-600 bg-rose-600 text-white shadow-sm ring-2 ring-rose-200 hover:bg-rose-700 active:scale-95';
  } else if (status === 'requesting_permission' || status === 'processing') {
    visualClasses = 'border-blue-200 bg-blue-50 text-blue-700 cursor-wait';
  } else if (status === 'review') {
    visualClasses =
      'border-blue-600 bg-blue-600 text-white shadow-sm hover:bg-blue-700 active:scale-95';
  } else if (status === 'error') {
    visualClasses =
      'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 active:scale-95';
  } else if (status === 'completed') {
    visualClasses = 'border-emerald-300 bg-emerald-50 text-emerald-700';
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isDisabled}
      title={title}
      aria-label={title}
      aria-pressed={status === 'recording'}
      data-voice-trigger="true"
      data-voice-status={status}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-lg border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 after:absolute after:-inset-2 sm:after:-inset-0.5 ${sizeClass} ${visualClasses}`}
    >
      {status === 'recording' ? (
        <Square className="h-3.5 w-3.5 fill-current" strokeWidth={1.75} />
      ) : status === 'processing' || status === 'requesting_permission' ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
      ) : status === 'error' ? (
        <AlertCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
      ) : status === 'completed' ? (
        <Check className="h-3.5 w-3.5" strokeWidth={2} />
      ) : (
        <Mic className="h-3.5 w-3.5" strokeWidth={1.75} />
      )}
    </button>
  );
}
