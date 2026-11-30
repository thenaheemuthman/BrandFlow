import {
  useEffect,
  useId,
  useRef,
  type ChangeEvent,
  type InputHTMLAttributes,
} from 'react';
import { VoiceCaptureButton } from './VoiceCaptureButton';
import { useVoiceFieldRegistry } from './VoiceRecordingManager';

export interface VoiceTextInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: string;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  onValueChange?: (nextValue: string) => void;
  voiceLabel?: string;
  voiceModule?: string;
  voiceBrandId?: string | null;
  voiceEnabled?: boolean;
  containerClassName?: string;
}

/**
 * Reusable controlled single-line input wrapper for eligible open-ended instruction/brief fields
 * (e.g. Content Studio refinement notes, Content Calendar planning briefs).
 * Shares VoiceRecordingManager and VoiceCaptureButton while guaranteeing clear right-side padding (`!pr-11`)
 * and mobile touch comfort without colliding with input text.
 */
export function VoiceTextInput({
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
}: VoiceTextInputProps) {
  const registry = useVoiceFieldRegistry();
  const reactId = useId();
  const fieldId = `voice-input-${reactId}`;

  const inputRef = useRef<HTMLInputElement | null>(null);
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
    const el = inputRef.current;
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
    'Instruction field';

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
          const el = inputRef.current;
          const syntheticEvent = {
            target: { ...(el ?? {}), value: nextValue, name: rest.name ?? '' },
            currentTarget: { ...(el ?? {}), value: nextValue, name: rest.name ?? '' },
          } as unknown as ChangeEvent<HTMLInputElement>;
          onChangeRef.current(syntheticEvent);
        }

        requestAnimationFrame(() => {
          const el = inputRef.current;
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
  const cleanedInputClass = className.replace(/\bmt-\S+\b/g, '').trim();
  const hasExplicitMinHeight = /\bmin-h-/.test(cleanedInputClass);

  return (
    <div className={`relative ${topMarginClasses} ${containerClassName}`.trim()}>
      <input
        ref={inputRef}
        type="text"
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
        className={`${cleanedInputClass} ${!hasExplicitMinHeight ? 'min-h-[42px] sm:min-h-[40px]' : ''} ${showVoiceButton ? '!pr-11' : ''}`.trim()}
        {...rest}
      />
      {showVoiceButton && (
        <div className="pointer-events-auto absolute right-1.5 top-1/2 z-10 -translate-y-1/2">
          <VoiceCaptureButton
            fieldId={fieldId}
            fieldLabel={resolvedLabel}
            disabled={Boolean(disabled)}
            compact
          />
        </div>
      )}
    </div>
  );
}
