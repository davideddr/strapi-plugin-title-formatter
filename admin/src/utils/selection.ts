/**
 * Caret helpers for a contenteditable root. Offsets are counted in text characters,
 * with every `<br>` counting as 1, so they survive an innerHTML rewrite.
 */

const measure = (fragment: DocumentFragment): number =>
  (fragment.textContent ?? '').length + fragment.querySelectorAll('br').length;

/** Caret offset inside `root`, or null when the selection is not inside it. */
export const getCaretOffset = (root: Node): number | null => {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.endContainer)) return null;

  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.endContainer, range.endOffset);
  return measure(before.cloneContents());
};

/** Moves the caret to `offset` (clamped to the content length) inside `root`. */
export const setCaretOffset = (root: Node, offset: number): void => {
  const selection = window.getSelection();
  if (!selection) return;

  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let remaining = offset;
  let placed = false;

  for (let node = walker.nextNode(); node && !placed; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const length = (node.textContent ?? '').length;
      if (remaining <= length) {
        range.setStart(node, remaining);
        placed = true;
      } else {
        remaining -= length;
      }
    } else if (node.nodeName === 'BR') {
      if (remaining === 0) {
        range.setStartBefore(node);
        placed = true;
      } else {
        remaining -= 1;
      }
    }
  }

  if (!placed) {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
};

const FORMAT_COMMANDS = ['bold', 'italic', 'underline'] as const;

/**
 * Inserts an explicit `<br>` at the caret (replacing the selection), inside any nested
 * `<b>/<i>/<u>`. At the end of the content a second `<br>` is added as a sentinel: a lone
 * trailing `<br>` does not render a new line in a contenteditable. The sentinel is never
 * serialized (trailing breaks are dropped by `normalizeValue`).
 *
 * The insertion goes through `execCommand('insertHTML')`, so it is a single step of the native
 * undo/redo history (the browser also fires the `input` event). Formats toggled at an empty
 * caret (bold/italic/underline "pending", on or off) are lost by the insertion and re-applied afterwards.
 * Returns false when the selection is not inside `root`.
 */
export const insertLineBreak = (root: HTMLElement): boolean => {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;

  const rest = range.cloneRange();
  rest.collapse(false);
  rest.setEnd(root, root.childNodes.length);
  const tail = rest.cloneContents();
  // "End" = no text after the caret (trailing breaks do not count): Chrome absorbs a lone <br> inserted before a trailing one.
  const atEnd = (tail.textContent ?? '').length === 0;
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  const start = measure(before.cloneContents());
  // Full typing style before the insertion, so a format switched off at the caret is restored as off.
  const style = FORMAT_COMMANDS.map((command) => [command, document.queryCommandState(command)] as const);

  if (document.execCommand('insertHTML', false, atEnd ? '<br><br>' : '<br>')) {
    if (atEnd) {
      // The caret ends after both inserted breaks: move it back between them.
      setCaretOffset(root, start + 1);
    }
    // The insertion resets the typing style: toggle every format that now differs from before (pending on and pending off).
    style.forEach(([command, wasOn]) => {
      if (document.queryCommandState(command) !== wasOn) document.execCommand(command);
    });
    return true;
  }

  // Fallback when the browser refuses the command: manual insertion (not in the undo history).
  range.deleteContents();
  const br = document.createElement('br');
  range.insertNode(br);
  if (atEnd) br.after(document.createElement('br'));
  const caret = document.createRange();
  caret.setStartAfter(br);
  caret.collapse(true);
  selection.removeAllRanges();
  selection.addRange(caret);
  root.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
};

/** Collapsed range at the viewport point (where a drop happens), or null when the browser cannot tell. */
export const getRangeFromPoint = (x: number, y: number): Range | null => {
  if (typeof document.caretPositionFromPoint === 'function') {
    const position = document.caretPositionFromPoint(x, y);
    if (!position) return null;
    const range = document.createRange();
    range.setStart(position.offsetNode, position.offset);
    range.collapse(true);
    return range;
  }
  return document.caretRangeFromPoint?.(x, y) ?? null;
};

/**
 * Puts the caret at `target` ahead of a drop. When `moveSelection` is true (the drag started in
 * this editor) the dragged selection is deleted first, so the text moves instead of being copied.
 * Returns false when nothing must be inserted (target outside the editor, or inside the dragged text).
 */
export const prepareDrop = (root: HTMLElement, target: Range, moveSelection: boolean): boolean => {
  const selection = window.getSelection();
  if (!selection || !root.contains(target.startContainer)) return false;
  if (moveSelection && selection.rangeCount > 0 && !selection.isCollapsed) {
    const source = selection.getRangeAt(0);
    if (source.comparePoint(target.startContainer, target.startOffset) === 0) return false;
    // `target` is a live range: it follows the DOM change made by the deletion.
    document.execCommand('delete');
  }
  selection.removeAllRanges();
  selection.addRange(target);
  return true;
};
