import React, { useState, useRef, useEffect, useCallback, useId } from 'react';
import styled from 'styled-components';
import { useIntl } from 'react-intl';
import { Field, Flex, Typography, IconButton, inputFocusStyle } from '@strapi/design-system';
import { Earth, Bold, Code, Cross, Italic, ArrowClockwise, Underline } from '@strapi/icons';
import { getRangeFromPoint, prepareDrop } from '../utils/selection';
import ReactContentEditable from './ContentEditable';
import { getTranslation } from '../utils/getTranslation';
import { getVisibleLength } from '../../../shared';
import {
  normalizeValue,
  clearFormatting,
  toEditorHtml,
  transferToFragment,
  NO_MARKS,
  type Marks,
  type OutputFormat,
} from '../utils/formatter';

interface FieldOptions {
  output?: OutputFormat;
  allowLineBreaks?: boolean;
  enableBold?: boolean;
  enableItalic?: boolean;
  enableUnderline?: boolean;
  minLength?: number;
  maxLength?: number;
}

interface InputProps {
  name: string;
  value?: string;
  onChange: (e: { target: { name: string; value: string } }) => void;
  attribute: {
    options?: FieldOptions;
    pluginOptions?: { i18n?: { localized?: boolean } };
  };
  required?: boolean;
  disabled?: boolean;
  error?: string;
  label?: string;
  placeholder?: string;
  hint?: string;
}

const ContentEditable = styled(ReactContentEditable)<{ $hasError?: boolean }>`
  flex: 1;
  width: 100%;
  font-size: ${({ theme }) => theme.fontSizes[2]};
  line-height: ${({ theme }) => theme.lineHeights[2]};
  border-radius: ${({ theme }) => theme.borderRadius};
  border: 1px solid ${({ theme, $hasError }) => ($hasError ? theme.colors.danger600 : theme.colors.neutral200)};
  background: ${({ theme }) => theme.colors.neutral0};
  padding: ${({ theme }) => `${theme.spaces[2]} ${theme.spaces[4]}`};
  color: ${({ theme }) => theme.colors.neutral800};
  ${inputFocusStyle()}

  &:empty::before,
  &:has(> br:only-child)::before {
    content: attr(data-placeholder);
    color: ${({ theme }) => theme.colors.neutral500};
    pointer-events: none;
  }

  b, strong {
    font-weight: ${({ theme }) => theme.fontWeights.bold};
  }
`;

const Preview = styled.div`
  background: ${({ theme }) => theme.colors.neutral100};
  border: 1px solid ${({ theme }) => theme.colors.neutral200};
  padding: ${({ theme }) => `${theme.spaces[2]} ${theme.spaces[4]}`};
  border-radius: ${({ theme }) => theme.borderRadius};
  font-size: ${({ theme }) => theme.fontSizes[2]};
  line-height: ${({ theme }) => theme.lineHeights[1]};
  color: ${({ theme }) => theme.colors.neutral500};
`;

// Message descriptors: ids are prefixed with the plugin id, texts live in translations/*.json.
// The defaultMessage is the English fallback for locales without a translation file.
const message = (id: string, defaultMessage: string) => ({ id: getTranslation(id), defaultMessage });

const MESSAGES = {
  editorLabel: message('input.editor.label', 'Formatted text'),
  toolbarLabel: message('input.toolbar.label', 'Text formatting'),
  bold: message('input.toolbar.bold', 'Bold'),
  italic: message('input.toolbar.italic', 'Italic'),
  underline: message('input.toolbar.underline', 'Underline'),
  clear: message('input.toolbar.clear', 'Clear formatting'),
  preview: message('input.toolbar.preview', 'Preview saved value'),
  tooShort: message(
    'input.error.too-short',
    'Too short (minimum {min, plural, one {# character} other {# characters}})',
  ),
  tooLong: message(
    'input.error.too-long',
    'Too long (maximum {max, plural, one {# character} other {# characters}})',
  ),
  countWithMax: message('input.counter.with-max', '{current} / {max} characters'),
  count: message('input.counter.simple', '{current, plural, one {# character} other {# characters}}'),
};

type MarkName = keyof Marks;

const MARK_KEYS: Record<string, MarkName> = { b: 'bold', i: 'italic', u: 'underline' };

const executeCommand = (commandId: string, value?: string) => {
  // execCommand() is officially obsolete/deprecated but there's no alternative.
  // User agents cannot drop support for execCommand()
  // because so many services require support for it.
  document.execCommand(commandId, false, value);
};

const Input = ({
  name,
  value,
  onChange,
  attribute,
  required,
  disabled,
  error,
  label,
  placeholder,
  hint,
}: InputProps) => {
  const { formatMessage } = useIntl();
  const fieldId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState(false);
  const [touched, setTouched] = useState(false);
  const [active, setActive] = useState<Marks>(NO_MARKS);

  const options = attribute.options ?? {};
  const output: OutputFormat = options.output === 'markdown' ? 'markdown' : 'html';
  const allowLineBreaks = options.allowLineBreaks !== false;
  const { minLength, maxLength } = options;
  // Fields created before these options existed have no `enable*` keys: undefined means enabled.
  const enabled: Marks = {
    bold: options.enableBold !== false,
    italic: options.enableItalic !== false,
    underline: options.enableUnderline !== false,
  };

  const validateLength = (length: number) => {
    if (minLength !== undefined && length < minLength) return formatMessage(MESSAGES.tooShort, { min: minLength });
    if (maxLength !== undefined && length > maxLength) return formatMessage(MESSAGES.tooLong, { max: maxLength });
    return undefined;
  };

  const currentLength = getVisibleLength(value, output);
  const validationError = value || touched ? validateLength(currentLength) : undefined;

  // Toolbar state follows the selection, only while it is inside the editor.
  const refreshActive = useCallback(() => {
    const el = ref.current;
    const anchor = document.getSelection()?.anchorNode;
    if (!el || !anchor || !el.contains(anchor)) return;
    const next: Marks = {
      // The mark names are also the execCommand ids.
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline'),
    };
    setActive((prev) =>
      prev.bold === next.bold && prev.italic === next.italic && prev.underline === next.underline ? prev : next,
    );
  }, []);

  useEffect(() => {
    document.addEventListener('selectionchange', refreshActive);
    return () => document.removeEventListener('selectionchange', refreshActive);
  }, [refreshActive]);

  // Methods.
  const update = (newValue: string) => {
    setTouched(true);
    onChange({ target: { name, value: newValue } });
  };

  const normalizeOptions = { enabled, allowLineBreaks, output };

  const handleOnChange = (event: { target: { value: string } }) => {
    update(normalizeValue(event.target.value, normalizeOptions));
  };

  // Pasted and dropped data share one path. The fragment goes into the editor DOM, so it is always
  // HTML whatever the output format. insertHTML puts it at the caret and fires `input`, which updates the value.
  // Length is not capped here: like typing, an over-long value shows the "too long" error.
  const insertTransfer = (data: DataTransfer): boolean => {
    const fragment = transferToFragment(data.getData('text/html'), data.getData('text/plain'), {
      enabled,
      allowLineBreaks,
    });
    if (!fragment) return false;
    executeCommand('insertHTML', fragment);
    return true;
  };

  const handleOnPaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!disabled) insertTransfer(event.clipboardData);
  };

  // True while the dragged content comes from this editor (a move, not an insertion from outside).
  const draggingFromEditor = useRef(false);

  const handleOnDragStart = () => {
    draggingFromEditor.current = true;
  };

  const handleOnDragEnd = () => {
    draggingFromEditor.current = false;
  };

  const handleOnDrop = (event: React.DragEvent<HTMLDivElement>) => {
    // Never let the browser drop raw nodes (img, a...) in the editor.
    event.preventDefault();
    const el = ref.current;
    const moveSelection = draggingFromEditor.current;
    draggingFromEditor.current = false;
    const target = getRangeFromPoint(event.clientX, event.clientY);
    if (disabled || !el || !target || !prepareDrop(el, target, moveSelection)) return;
    insertTransfer(event.dataTransfer);
  };

  const handleOnToggle = (mark: MarkName) => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el) el.focus();
    // The command fires `input`, which already goes through handleOnChange.
    executeCommand(mark);
    refreshActive();
  };

  const handleOnClear = () => {
    update(clearFormatting(value, output));
  };

  const handleOnPreview = () => {
    setPreview((preview) => !preview);
  };

  const handleOnKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      ref.current?.blur();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      const mark = MARK_KEYS[event.key.toLowerCase()];
      if (mark && !enabled[mark]) event.preventDefault();
    }
  };

  // Keeps the editor selection when a toolbar button is pressed.
  const keepSelection = (event: React.MouseEvent) => event.preventDefault();

  const localized = Boolean(attribute.pluginOptions?.i18n?.localized);

  const showCharacterCount = minLength !== undefined || maxLength !== undefined;

  // Field.Root derives the ids of label, hint and error from its own id.
  const errorMessage = error || validationError;
  const labelId = `${fieldId}-label`;
  const counterId = `${fieldId}-counter`;
  const describedBy =
    [errorMessage ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined, showCharacterCount ? counterId : undefined]
      .filter(Boolean)
      .join(' ') || undefined;

  const markButtons: { mark: MarkName; label: string; icon: React.ReactNode }[] = [
    { mark: 'bold', label: formatMessage(MESSAGES.bold), icon: <Bold /> },
    { mark: 'italic', label: formatMessage(MESSAGES.italic), icon: <Italic /> },
    { mark: 'underline', label: formatMessage(MESSAGES.underline), icon: <Underline /> },
  ];

  return (
    <Field.Root id={fieldId} name={name} error={errorMessage} hint={hint} required={required}>
      {/* The editor is a div: a label click does not focus it natively. */}
      <Field.Label
        onClick={() => ref.current?.focus()}
        action={
          localized ? (
            <Earth width={12} height={12} aria-hidden />
          ) : undefined
        }
      >
        {label}
      </Field.Label>
      {/* shortcut: every button stays in the tab order (no roving tabindex / arrow keys), revisit if the toolbar grows */}
      <Flex gap={2} paddingBottom={2} role="toolbar" aria-label={formatMessage(MESSAGES.toolbarLabel)} aria-controls={fieldId}>
        {markButtons
          .filter(({ mark }) => enabled[mark])
          .map(({ mark, label: buttonLabel, icon }) => (
            <IconButton
              key={mark}
              label={buttonLabel}
              onMouseDown={keepSelection}
              onClick={() => handleOnToggle(mark)}
              aria-pressed={active[mark]}
              disabled={disabled}
            >
              {icon}
            </IconButton>
          ))}
        <IconButton
          label={formatMessage(MESSAGES.clear)}
          onMouseDown={keepSelection}
          onClick={handleOnClear}
          disabled={disabled}
        >
          <ArrowClockwise />
        </IconButton>
        <IconButton
          label={formatMessage(MESSAGES.preview)}
          onClick={handleOnPreview}
          aria-pressed={preview}
          disabled={disabled}
        >
          {preview ? <Cross /> : <Code />}
        </IconButton>
      </Flex>
      <ContentEditable
        ref={ref}
        id={fieldId}
        role="textbox"
        aria-multiline={allowLineBreaks}
        aria-labelledby={label ? labelId : undefined}
        aria-label={label ? undefined : formatMessage(MESSAGES.editorLabel)}
        aria-required={Boolean(required)}
        aria-invalid={Boolean(errorMessage)}
        aria-describedby={describedBy}
        aria-placeholder={placeholder || undefined}
        $hasError={Boolean(errorMessage)}
        html={toEditorHtml(value, output)}
        data-placeholder={placeholder}
        allowLineBreaks={allowLineBreaks}
        onPaste={handleOnPaste}
        onDrop={handleOnDrop}
        onDragStart={handleOnDragStart}
        onDragEnd={handleOnDragEnd}
        onChange={handleOnChange}
        onKeyDown={handleOnKeyDown}
        disabled={disabled}
      />
      {showCharacterCount && (
        // Linked through aria-describedby, not a live region: it must not be announced on every keystroke.
        <Flex justifyContent="flex-end">
          <Typography id={counterId} variant="pi" textColor={validationError ? 'danger600' : 'neutral600'}>
            {maxLength !== undefined
              ? formatMessage(MESSAGES.countWithMax, { current: currentLength, max: maxLength })
              : formatMessage(MESSAGES.count, { current: currentLength })}
          </Typography>
        </Flex>
      )}
      {value && preview && <Preview>{value}</Preview>}
      <Field.Hint />
      {/* Always mounted so the error is announced when it appears; the counter is deliberately not live. */}
      <div aria-live="polite">
        <Field.Error />
      </div>
    </Field.Root>
  );
};

export default Input;
