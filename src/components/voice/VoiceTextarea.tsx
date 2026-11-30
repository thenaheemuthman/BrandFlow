import {
  useEffect,
  useId,
  useRef,
  type ChangeEvent,
  type TextareaHTMLAttributes,
} from 'react';
import { VoiceCaptureButton } from './VoiceCaptureButton';
import { useVoiceFieldRegistry } from './VoiceRecordingManager';

export interface VoiceTextareaProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
  value: string;
  onChange?: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  onValueChange?: (nextValue: string) => void;
  voiceLabel?: string;
  voiceModule?: string;
  voiceBrandId?: string | null;
  voiceEnabled?: boolean;
  containerClassName?: string;
}

/**
 * Reusable controlled textarea wrapper with an integrated top-right microphone button.
 * - Preserves existing `onChange` / `onValueChange` handlers, validation, dirty state, and save behavior.
 * - Subscribes only to the static field registry context so metering updates never re-render forms.
 * - Guarantees clear right-side padding (`!pr-12`) so text never collides with the microphone trigger.
 */
export function VoiceTextarea({
  value,
  onChange,
  onValueChange,
  voiceLabel,
  voiceModule,
  voiceBrandId,
  voiceEnabled = true,
  containerClassName = '',
  className = '',
  disabled,
  readOnly,
  onSelect,
  onKeyUp,
  onClick,
  onBlur,
  ...rest
}: VoiceTextareaProps) {
  const registry = useVoiceFieldRegistry();
  const reactId = useId();
  const fieldId = `voice-textarea-${reactId}`;

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const onValueChangeRef = useRef(onValueChange);
  onValueChangeRef.current = onValueChange;

  const selectionRef = useRef<{ start: number | null; end: number | null }>({
    start: null,
    end: null,
  });

  const captureSelection = () => {
    const el = textareaRef.current;
    if (!el) return;
    selectionRef.current = {
      start: typeof el.selectionStart === 'number' ? el.selectionStart : null,
      end: typeof el.selectionEnd === 'number' ? el.selectionEnd : null,
    };
  };

  const resolvedLabel =
    voiceLabel ||
    rest['aria-label'] ||
    rest.placeholder?.replace(/\.+$/, '').slice(0, 50) ||
    'Text field';

  const registerField = registry?.registerField;
  const resolvedBrandId = voiceBrandId ?? registry?.activeBrandId ?? null;

  useEffect(() => {
    if (!registerField || !voiceEnabled) return;
    return registerField({
      fieldId,
      brandId: resolvedBrandId,
      fieldLabel: resolvedLabel,
      moduleName: voiceModule,
      getValue: () => valueRef.current ?? '',
      getSelection: () => selectionRef.current,
      applyValue: (nextValue: string, nextCursorPosition: number) => {
        if (onValueChangeRef.current) {
          onValueChangeRef.current(nextValue);
        } else if (onChangeRef.current) {
          const el = textareaRef.current;
          const syntheticEvent = {
            target: { ...(el ?? {}), value: nextValue, name: rest.name ?? '' },
            currentTarget: { ...(el ?? {}), value: nextValue, name: rest.name ?? '' },
          } as unknown as ChangeEvent<HTMLTextAreaElement>;
          onChangeRef.current(syntheticEvent);
        }

        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          try {
            el.focus();
            el.setSelectionRange(nextCursorPosition, nextCursorPosition);
            selectionRef.current = {
              start: nextCursorPosition,
              end: nextCursorPosition,
            };
          } catch {
            // Ignore focus/selection errors on detached elements
          }
        });
      },
    });
  }, [
    fieldId,
    registerField,
    resolvedBrandId,
    resolvedLabel,
    rest.name,
    voiceEnabled,
    voiceModule,
  ]);

  const showVoiceButton = Boolean(registry && voiceEnabled && !readOnly);
  const topMarginClasses = containerClassName
    ? ''
    : (className.match(/\bmt-\S+\b/g) ?? []).join(' ');
  const cleanedTextareaClass = className.replace(/\bmt-\S+\b/g, '').trim();

  return (
    <div className={`relative ${topMarginClasses} ${containerClassName}`.trim()}>
      <textarea
        ref={textareaRef}
        value={value}
        disabled={disabled}
        readOnly={readOnly}
        onChange={(e) => {
          captureSelection();
          if (onValueChange) {
            onValueChange(e.target.value);
          }
          if (onChange) {
            onChange(e);
          }
        }}
        onSelect={(e) => {
          captureSelection();
          onSelect?.(e);
        }}
        onKeyUp={(e) => {
          captureSelection();
          onKeyUp?.(e);
        }}
        onClick={(e) => {
          captureSelection();
          onClick?.(e);
        }}
        onBlur={(e) => {
          captureSelection();
          onBlur?.(e);
        }}
        className={`${cleanedTextareaClass} ${showVoiceButton ? '!pr-12' : ''}`.trim()}
        {...rest}
      />
      {showVoiceButton && (
        <div className="pointer-events-auto absolute right-2 top-2 z-10">
          <VoiceCaptureButton
            fieldId={fieldId}
            fieldLabel={resolvedLabel}
            disabled={Boolean(disabled)}
          />
        </div>
      )}
    </div>
  );
}
