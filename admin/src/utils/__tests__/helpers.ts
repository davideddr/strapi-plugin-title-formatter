import { OutputFormat, parseHtml, toEditorHtml } from '../formatter';

/** Test helper: visible text of a stored value (tags removed, decoded). Line breaks are `\n`. */
export const toPlainText = (value: string | null | undefined, output: OutputFormat = 'html'): string =>
  parseHtml(toEditorHtml(value, output))
    .map((node) => (node.type === 'break' ? '\n' : node.text))
    .join('');

/** Test helper: number of visible characters (a line break counts as 1). */
export const getVisibleLength = (value: string | null | undefined, output: OutputFormat = 'html'): number =>
  toPlainText(value, output).length;
