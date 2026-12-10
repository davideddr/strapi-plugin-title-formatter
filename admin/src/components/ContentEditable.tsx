import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { normalizeValue, parseHtml, toHtml } from '../utils/formatter';
import { getCaretOffset, insertLineBreak, setCaretOffset } from '../utils/selection';

export type ContentEditableChangeEvent = React.SyntheticEvent<HTMLDivElement> & { target: { value: string } };

type DivProps = Omit<
  React.ComponentPropsWithoutRef<'div'>,
  'onChange' | 'children' | 'contentEditable' | 'dangerouslySetInnerHTML'
>;

export interface ContentEditableProps extends DivProps {
  /** Editor HTML to display. Rewritten in the DOM only when it differs from the current content. */
  html: string;
  /** Receives the raw innerHTML in `event.target.value` (to be normalized by the caller). */
  onChange: (event: ContentEditableChangeEvent) => void;
  disabled?: boolean;
  /** Enter / Shift+Enter insert a `<br>` when true (default), do nothing when false. */
  allowLineBreaks?: boolean;
}

const ContentEditable = forwardRef<HTMLDivElement, ContentEditableProps>(
  ({ html, onChange, disabled = false, allowLineBreaks = true, style, ...rest }, ref) => {
    const divRef = useRef<HTMLDivElement>(null);
    useImperativeHandle(ref, () => divRef.current as HTMLDivElement);

    const emitChange = (event: React.SyntheticEvent<HTMLDivElement>) => {
      const el = divRef.current;
      if (!el) return;
      onChange(Object.assign({}, event, { target: { value: el.innerHTML } }) as ContentEditableChangeEvent);
    };

    // Sync the DOM with the prop only if the normalized content differs, keeping the caret.
    useEffect(() => {
      const el = divRef.current;
      if (!el) return;
      const options = { allowLineBreaks };
      if (normalizeValue(el.innerHTML, options) === normalizeValue(html, options)) return;

      const caret = getCaretOffset(el);
      // Never the raw string: the stored value is rebuilt from the parsed text and marks (only b, i, u, br, escaped text).
      el.innerHTML = toHtml(parseHtml(html, options));
      if (caret !== null) setCaretOffset(el, caret);
    }, [html, allowLineBreaks]);

    // Enter handling: never let the browser create <div>/<p>. Native listener so it also
    // covers virtual keyboards, where keydown does not report "Enter".
    useEffect(() => {
      const el = divRef.current;
      if (!el) return undefined;

      const onBeforeInput = (event: InputEvent) => {
        if (event.inputType !== 'insertParagraph' && event.inputType !== 'insertLineBreak') return;
        // Always handled here: the native behaviour inserts "\n" or blocks, not an explicit <br>.
        event.preventDefault();
        if (allowLineBreaks) insertLineBreak(el);
      };

      el.addEventListener('beforeinput', onBeforeInput);
      return () => el.removeEventListener('beforeinput', onBeforeInput);
    }, [allowLineBreaks]);

    return (
      <div
        {...rest}
        ref={divRef}
        onInput={emitChange}
        contentEditable={!disabled}
        aria-disabled={disabled || undefined}
        // pre-wrap keeps typed spaces as spaces (not &nbsp;); line breaks are always explicit <br>.
        style={{ whiteSpace: 'pre-wrap', ...style }}
      />
    );
  },
);

ContentEditable.displayName = 'ContentEditable';

export default ContentEditable;
