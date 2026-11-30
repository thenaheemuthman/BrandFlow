import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  Replace,
  RotateCcw,
  Square,
  TextCursorInput,
  Trash2,
  X,
} from 'lucide-react';
import { formatRecordingDuration } from '../../utils/voiceInputLogic';
import {
  useVoiceLiveMeter,
  useVoiceRecordingManager,
} from './VoiceRecordingManager';

const WAVEFORM_BARS = [0.45, 0.72, 0.95, 1, 0.85, 0.65, 0.9, 0.75, 0.55, 0.82, 0.6, 0.4];

export function VoiceTranscriptReview() {
  const manager = useVoiceRecordingManager();
  const meter = useVoiceLiveMeter();
  const [viewMode, setViewMode] = useState<'refined' | 'raw'>('refined');
  const [copied, setCopied] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const headingId = useId();
  const descriptionId = useId();
  const refinedTabId = useId();
  const rawTabId = useId();
  const tabPanelId = useId();
  const refinedEditorRef = useRef<HTMLTextAreaElement | null>(null);
  const refinedTabRef = useRef<HTMLButtonElement | null>(null);
  const rawTabRef = useRef<HTMLButtonElement | null>(null);

  const session = manager?.activeSession ?? null;

  // Reset tab & focus editor smoothly when entering review
  useEffect(() => {
    if (session?.status === 'review') {
      setViewMode('refined');
      setCopied(false);
      setAnnouncement(`Transcript ready for review for ${session.fieldLabel}.`);
      const timer = setTimeout(() => {
        refinedEditorRef.current?.focus();
      }, 40);
      return () => clearTimeout(timer);
    }
    if (session?.status === 'recording') {
      setAnnouncement(`Recording voice note for ${session.fieldLabel}.`);
    } else if (session?.status === 'processing') {
      setAnnouncement('Transcribing and refining your voice recording.');
    } else if (session?.status === 'error' && session.errorMessage) {
      setAnnouncement(session.errorMessage);
    }
    return undefined;
  }, [session?.sessionId, session?.status, session?.fieldLabel, session?.errorMessage]);

  // Allow Escape to safely close non-destructive error or permission states without wiping active transcripts
  useEffect(() => {
    if (!manager || !session) return undefined;
    if (session.status !== 'error' && session.status !== 'requesting_permission') {
      return undefined;
    }
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (session.status === 'requesting_permission') {
          manager.cancelCapture();
        } else {
          manager.discardSession();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [manager, session]);

  if (!manager || !session) return null;

  const targetMounted = manager.isFieldMounted(session.fieldId, session.brandId);
  const existingValue = targetMounted ? manager.getFieldCurrentValue(session.fieldId) : '';
  const hasExistingContent = existingValue.trim().length > 0;
  const hasCursorInside =
    hasExistingContent &&
    typeof session.selectionStart === 'number' &&
    session.selectionStart >= 0 &&
    session.selectionStart <= existingValue.length;

  const activeText =
    viewMode === 'raw' && session.result
      ? session.result.rawTranscription
      : session.editedTranscript;

  const handleCopy = async () => {
    const text = activeText.trim();
    if (!text) return;
    let didCopy = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        didCopy = true;
      }
    } catch {
      // Fall through to iframe-safe textarea copy fallback
    }
    if (!didCopy && typeof document !== 'undefined') {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      try {
        didCopy = document.execCommand('copy');
      } catch {
        didCopy = false;
      } finally {
        document.body.removeChild(textarea);
      }
    }
    if (didCopy) {
      setCopied(true);
      setAnnouncement(
        `${viewMode === 'raw' ? 'Raw' : 'Refined'} transcript copied to clipboard.`,
      );
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      if (viewMode === 'refined') {
        setViewMode('raw');
        rawTabRef.current?.focus();
      } else {
        setViewMode('refined');
        refinedTabRef.current?.focus();
      }
    }
  };

  if (session.status === 'completed') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed inset-x-3 bottom-3 z-[70] flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900 shadow-lg sm:inset-x-auto sm:bottom-5 sm:right-5 sm:max-w-sm"
      >
        <Check className="h-4 w-4 shrink-0 text-emerald-600" strokeWidth={2} />
        <span className="truncate">Inserted into {session.fieldLabel}</span>
      </div>
    );
  }

  const remainingSeconds = Math.max(0, meter.maxDurationSeconds - meter.elapsedSeconds);
  const progressRatio = Math.min(
    1,
    Math.max(0, meter.elapsedSeconds / Math.max(1, meter.maxDurationSeconds)),
  );
  const nearingLimit = session.status === 'recording' && remainingSeconds <= 15;

  const statusMeta =
    session.status === 'recording'
      ? {
          label: 'Recording',
          badgeClass: 'text-rose-700',
          dotClass: 'animate-pulse bg-rose-600',
        }
      : session.status === 'processing'
        ? {
            label: 'Transcribing',
            badgeClass: 'text-blue-700',
            dotClass: 'animate-pulse bg-blue-600',
          }
        : session.status === 'requesting_permission'
          ? {
              label: 'Mic check',
              badgeClass: 'text-blue-700',
              dotClass: 'animate-pulse bg-blue-600',
            }
          : session.status === 'error'
            ? {
                label: 'Attention',
                badgeClass: 'text-amber-800',
                dotClass: 'bg-amber-600',
              }
            : {
                label: 'Review',
                badgeClass: 'text-emerald-700',
                dotClass: 'bg-emerald-600',
              };

  return (
    <aside
      role="dialog"
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      className="fixed inset-x-2 bottom-2 z-[70] flex max-h-[86dvh] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-[440px] sm:max-w-[calc(100vw-2.5rem)] sm:max-h-[min(85dvh,640px)]"
    >
      {/* Screen-reader live state announcer */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {/* Pinned Header */}
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className={`inline-flex items-center gap-1.5 font-semibold ${statusMeta.badgeClass}`}>
              <span
                aria-hidden="true"
                className={`inline-block h-2 w-2 shrink-0 rounded-full ${statusMeta.dotClass}`}
              />
              {statusMeta.label}
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="truncate font-medium text-slate-500">
              {session.moduleName ? `${session.moduleName} · Voice Input` : 'Voice Input'}
            </span>
          </div>
          <h2
            id={headingId}
            className="mt-0.5 truncate text-sm font-semibold text-slate-900"
          >
            {session.fieldLabel}
          </h2>
          <p id={descriptionId} className="sr-only">
            Voice recording and transcript review dialog for {session.fieldLabel}.
          </p>
        </div>

        <button
          type="button"
          onClick={manager.discardSession}
          aria-label="Close voice input panel"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Scrollable Body (keeps header & action buttons visible when mobile keyboard opens) */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
        {/* Requesting Permission */}
        {session.status === 'requesting_permission' && (
          <div className="space-y-3">
            <div className="flex items-start gap-3 rounded-xl border border-blue-200/80 bg-blue-50/70 p-3.5 text-sm text-blue-950">
              <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-blue-600" strokeWidth={1.75} />
              <div className="min-w-0">
                <p className="font-medium">Waiting for microphone permission</p>
                <p className="mt-0.5 text-xs text-blue-800">
                  Allow microphone access in Chrome if prompted to begin recording.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Active Recording */}
        {session.status === 'recording' && (
          <div className="space-y-3">
            <div className="rounded-xl border border-rose-200/80 bg-rose-50/70 p-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-600 text-white shadow-xs">
                    <Mic className="h-4 w-4" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-rose-900">
                      {nearingLimit ? `Ending soon (${remainingSeconds}s left)` : 'Listening…'}
                    </p>
                    <p className="mt-0.5 flex items-baseline gap-1.5 font-mono tabular-nums">
                      <span className="text-sm font-semibold text-rose-950">
                        {formatRecordingDuration(meter.elapsedSeconds)}
                      </span>
                      <span className="text-xs text-rose-700">
                        / {formatRecordingDuration(meter.maxDurationSeconds)} max
                      </span>
                    </p>
                  </div>
                </div>

                {/* Live Compositor-Only Audio Level Meter (zero layout reflow) */}
                <div
                  className="flex h-8 shrink-0 items-center gap-1"
                  aria-hidden="true"
                >
                  {WAVEFORM_BARS.map((weight, idx) => {
                    const scale = Math.min(1, Math.max(0.2, 0.2 + meter.audioLevel * weight * 0.85));
                    return (
                      <span
                        key={idx}
                        style={{ transform: `scaleY(${scale})` }}
                        className="h-7 w-1 origin-center rounded-full bg-rose-600 transition-transform duration-75 will-change-transform"
                      />
                    );
                  })}
                </div>
              </div>

              {/* Elapsed / Max Recording Window Progress Track */}
              <div
                aria-hidden="true"
                className="mt-3 h-1 w-full overflow-hidden rounded-full bg-rose-200/80"
              >
                <div
                  style={{ transform: `scaleX(${Math.max(0.02, progressRatio)})` }}
                  className={`h-full w-full origin-left transition-transform duration-300 ${
                    nearingLimit ? 'bg-amber-600' : 'bg-rose-600'
                  }`}
                />
              </div>
            </div>

            <p className="text-xs leading-relaxed text-slate-600">
              Speak naturally for up to 3 minutes. Filler words are cleaned up while keeping your exact meaning.
            </p>
          </div>
        )}

        {/* Processing */}
        {session.status === 'processing' && (
          <div className="space-y-3">
            <div className="flex items-start gap-3 rounded-xl border border-blue-200/80 bg-blue-50/70 p-3.5">
              <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-blue-600" strokeWidth={1.75} />
              <div className="min-w-0">
                <p className="text-sm font-medium text-blue-950">
                  Transcribing &amp; refining{' '}
                  {session.recordedClip
                    ? `(${formatRecordingDuration(session.recordedClip.durationSeconds)})`
                    : ''}
                  …
                </p>
                <p className="mt-1 text-xs leading-relaxed text-blue-800">
                  1. Speech transcription · 2. Cleaning filler words without inventing details.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Error State (preserves original recording for one-click retry) */}
        {session.status === 'error' && (
          <div className="space-y-3">
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-950"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" strokeWidth={1.75} />
              <p>{session.errorMessage ?? 'Unable to transcribe audio. Please try again.'}</p>
            </div>

            {session.audioUrl && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">
                    Saved recording
                  </span>
                  {session.recordedClip && (
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      {formatRecordingDuration(session.recordedClip.durationSeconds)}
                    </span>
                  )}
                </div>
                <audio
                  controls
                  preload="metadata"
                  src={session.audioUrl}
                  aria-label={`Saved voice recording for ${session.fieldLabel}`}
                  className="block h-10 w-full"
                />
              </div>
            )}
          </div>
        )}

        {/* Review State (never auto-inserts without explicit user confirmation) */}
        {session.status === 'review' && session.result && (
          <div className="space-y-3">
            {/* Refined vs Raw Tab Bar + Copy Action */}
            <div className="flex items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="Transcript view"
                className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 text-xs"
              >
                <button
                  ref={refinedTabRef}
                  id={refinedTabId}
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'refined'}
                  aria-controls={tabPanelId}
                  tabIndex={viewMode === 'refined' ? 0 : -1}
                  onClick={() => setViewMode('refined')}
                  onKeyDown={handleTabKeyDown}
                  className={`min-h-[32px] rounded-md px-3 py-1 font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    viewMode === 'refined'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Refined
                </button>
                <button
                  ref={rawTabRef}
                  id={rawTabId}
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'raw'}
                  aria-controls={tabPanelId}
                  tabIndex={viewMode === 'raw' ? 0 : -1}
                  onClick={() => setViewMode('raw')}
                  onKeyDown={handleTabKeyDown}
                  className={`min-h-[32px] rounded-md px-3 py-1 font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    viewMode === 'raw'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Raw
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleCopy()}
                disabled={!activeText.trim()}
                aria-label={
                  copied
                    ? 'Copied transcript'
                    : `Copy ${viewMode} transcript`
                }
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-50 ${
                  copied
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" strokeWidth={2} />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            {/* Active Tab Panel */}
            <div
              id={tabPanelId}
              role="tabpanel"
              aria-labelledby={viewMode === 'refined' ? refinedTabId : rawTabId}
            >
              {viewMode === 'refined' ? (
                <div>
                  <label htmlFor="voice-refined-editor" className="sr-only">
                    Refined transcription
                  </label>
                  <textarea
                    ref={refinedEditorRef}
                    id="voice-refined-editor"
                    rows={4}
                    value={session.editedTranscript}
                    onChange={(e) => manager.updateEditedTranscript(e.target.value)}
                    placeholder="Edit your refined transcript before inserting..."
                    className="min-h-[108px] w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 sm:min-h-[124px]"
                  />
                  <p className="mt-1.5 text-xs text-slate-500">
                    Review or edit before inserting. Nothing is inserted automatically.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm leading-relaxed text-slate-800 whitespace-pre-wrap">
                    {session.result.rawTranscription}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      manager.updateEditedTranscript(session.result!.rawTranscription);
                      setViewMode('refined');
                      setTimeout(() => refinedEditorRef.current?.focus(), 20);
                    }}
                    className="inline-flex min-h-[34px] items-center rounded-md px-1 text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    Use raw text in editable transcript
                  </button>
                </div>
              )}
            </div>

            {/* Audio Playback */}
            {session.audioUrl && (
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 py-2.5">
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-slate-600">
                  <span className="font-medium">Recording playback</span>
                  {session.recordedClip && (
                    <span className="font-mono tabular-nums text-slate-500">
                      {formatRecordingDuration(session.recordedClip.durationSeconds)}
                    </span>
                  )}
                </div>
                <audio
                  controls
                  preload="metadata"
                  src={session.audioUrl}
                  aria-label={`Playback recording for ${session.fieldLabel}`}
                  className="block h-10 w-full"
                />
              </div>
            )}

            {/* Unmounted Field Recovery Warning */}
            {!targetMounted && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-950"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" strokeWidth={1.75} />
                <span>
                  The original field is no longer open. Copy your transcript above so nothing is lost.
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pinned Footer Actions (always visible, mobile-touch safe) */}
      <div className="shrink-0 border-t border-slate-100 bg-slate-50/60 px-4 py-3">
        {session.status === 'requesting_permission' && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={manager.cancelCapture}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:min-h-[38px]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Cancel</span>
            </button>
          </div>
        )}

        {session.status === 'recording' && (
          <div className="flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={manager.cancelCapture}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 whitespace-nowrap transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:min-h-[38px]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Cancel</span>
            </button>
            <button
              type="button"
              onClick={manager.stopCapture}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shadow-xs transition-colors hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 focus-visible:ring-offset-1 sm:flex-none sm:min-h-[38px]"
            >
              <Square className="h-3.5 w-3.5 fill-current" strokeWidth={1.75} />
              <span>Stop &amp; Transcribe</span>
            </button>
          </div>
        )}

        {session.status === 'processing' && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={manager.cancelCapture}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 whitespace-nowrap transition-colors hover:bg-slate-100 sm:min-h-[38px]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Cancel</span>
            </button>
          </div>
        )}

        {session.status === 'error' && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={manager.discardSession}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-100 sm:min-h-[36px]"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Discard</span>
            </button>
            <div className="flex flex-wrap items-center gap-2">
              {targetMounted && (
                <button
                  type="button"
                  onClick={() => void manager.recordAgain()}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-100 sm:min-h-[36px]"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Record Again</span>
                </button>
              )}
              {session.recordedClip && (
                <button
                  type="button"
                  onClick={() => void manager.retryTranscription()}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shadow-xs hover:bg-blue-700 sm:min-h-[36px]"
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Retry Transcription</span>
                </button>
              )}
            </div>
          </div>
        )}

        {session.status === 'review' && session.result && (
          <div className="space-y-2.5">
            {targetMounted && (
              <div className="flex flex-wrap items-center gap-2">
                {!hasExistingContent ? (
                  <button
                    type="button"
                    disabled={!activeText.trim()}
                    onClick={() => manager.insertTranscript('replace', activeText)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shadow-xs transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 disabled:opacity-50 sm:min-h-[38px]"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>Insert into Field</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={!activeText.trim()}
                      onClick={() => manager.insertTranscript('add', activeText)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shadow-xs transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 disabled:opacity-50 sm:w-auto sm:flex-1 sm:min-h-[38px]"
                      title="Recommended: append to existing field content without erasing it"
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>Add to Field</span>
                    </button>
                    {hasCursorInside && (
                      <button
                        type="button"
                        disabled={!activeText.trim()}
                        onClick={() => manager.insertTranscript('cursor', activeText)}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 whitespace-nowrap transition-colors hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-50 sm:flex-none sm:min-h-[38px]"
                        title="Insert at your last cursor position"
                      >
                        <TextCursorInput className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>At Cursor</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!activeText.trim()}
                      onClick={() => manager.insertTranscript('replace', activeText)}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50/60 px-3 py-2 text-xs font-medium text-amber-900 whitespace-nowrap transition-colors hover:bg-amber-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 disabled:opacity-50 sm:flex-none sm:min-h-[38px]"
                      title="Replace all existing text in this field"
                    >
                      <Replace className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Replace</span>
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={manager.discardSession}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 whitespace-nowrap transition-colors hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Discard</span>
              </button>
              {targetMounted && (
                <button
                  type="button"
                  onClick={() => void manager.recordAgain()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap transition-colors hover:bg-slate-200/70 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Record Again</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
