import { parse, NodeType } from 'node-html-parser';
import type { HTMLElement, Node as HtmlNode } from 'node-html-parser';
import { firstChar, isLeftFlanking, isRightFlanking, lastChar, markdownToHtml } from './markdown';

/**
 * Pure parsing/serialization helpers for the formatted title.
 * No DOM access (node-html-parser only), so it can be tested in a plain Node environment.
 */

export type OutputFormat = 'html' | 'markdown';

export type Marks = { bold: boolean; italic: boolean; underline: boolean };

export type TextNode = { type: 'text'; text: string; marks: Marks };
export type BreakNode = { type: 'break' };
export type ParsedNode = TextNode | BreakNode;

export type ParseOptions = {
  /** Marks allowed by the field options. Defaults to all enabled. */
  enabled?: Marks;
  /** When false, line breaks and blocks become spaces. Defaults to true. */
  allowLineBreaks?: boolean;
};

export type NormalizeOptions = ParseOptions & { output?: OutputFormat };

export const NO_MARKS: Marks = { bold: false, italic: false, underline: false };
export const ALL_MARKS: Marks = { bold: true, italic: true, underline: true };

const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'META']);
const BLOCK_TAGS = new Set(['DIV', 'P']);

const sameMarks = (a: Marks, b: Marks): boolean =>
  a.bold === b.bold && a.italic === b.italic && a.underline === b.underline;

const mergeText = (nodes: ParsedNode[]): ParsedNode[] =>
  nodes.reduce<ParsedNode[]>((acc, node) => {
    const last = acc[acc.length - 1];
    if (node.type === 'text' && last && last.type === 'text' && sameMarks(last.marks, node.marks)) {
      acc[acc.length - 1] = { ...last, text: last.text + node.text };
    } else {
      acc.push(node);
    }
    return acc;
  }, []);

/**
 * Markdown (output format) -> HTML to feed the editor. HTML values are returned as is
 * (the editor sanitizes them before touching the DOM, see ContentEditable).
 * Markdown is read by our own parser of the supported subset: the result is always escaped
 * `strong`/`em`/`u`/`br`, never blocks (`#`, `-`, `1.`), links, images or raw HTML.
 */
export const toEditorHtml = (value: string | null | undefined, output: OutputFormat = 'html'): string => {
  if (!value) return '';
  return output === 'markdown' ? markdownToHtml(value) : value;
};

/**
 * Parses an HTML string into a flat list of text/break nodes.
 * Nested styles are inherited, `<strong>`/`<em>` are normalized to bold/italic,
 * `<div>`/`<p>` are treated as line breaks between blocks.
 */
export const parseHtml = (html: string, options: ParseOptions = {}): ParsedNode[] => {
  const enabled = options.enabled ?? ALL_MARKS;
  const allowLineBreaks = options.allowLineBreaks ?? true;
  const out: ParsedNode[] = [];
  let pendingBreak = false;

  const pushBreak = () => {
    if (allowLineBreaks) {
      out.push({ type: 'break' });
      return;
    }
    const last = out[out.length - 1];
    if (!last || (last.type === 'text' && last.text.endsWith(' '))) return;
    out.push({ type: 'text', text: ' ', marks: NO_MARKS });
  };

  // Implicit break between blocks: never at the start, never doubled.
  const flush = () => {
    if (pendingBreak) {
      const last = out[out.length - 1];
      if (last && last.type !== 'break') pushBreak();
      pendingBreak = false;
    }
  };

  const walk = (node: HtmlNode, marks: Marks) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === NodeType.TEXT_NODE) {
        const raw = child.text;
        // Whitespace with newlines is source formatting, not content.
        if (/^\s*$/.test(raw) && /[\r\n]/.test(raw)) return;
        const text = raw.replace(/\r\n|\r|\n/g, ' ');
        if (!text) return;
        flush();
        out.push({ type: 'text', text, marks });
        return;
      }

      if (child.nodeType !== NodeType.ELEMENT_NODE) return;

      const element = child as HTMLElement;
      const tag = element.tagName;

      if (SKIPPED_TAGS.has(tag)) return;

      if (tag === 'BR') {
        flush();
        pushBreak();
        return;
      }

      if (BLOCK_TAGS.has(tag)) {
        pendingBreak = true;
        walk(element, marks);
        pendingBreak = true;
        return;
      }

      const next: Marks = { ...marks };
      if (tag === 'B' || tag === 'STRONG') next.bold = marks.bold || enabled.bold;
      else if (tag === 'I' || tag === 'EM') next.italic = marks.italic || enabled.italic;
      else if (tag === 'U') next.underline = marks.underline || enabled.underline;

      walk(element, next);
    });
  };

  walk(parse(html), NO_MARKS);
  return mergeText(out);
};

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const escapeMarkdown = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\*_`[\]])/g, '\\$1');

/** HTML fragment to insert in the editor for pasted or dropped data: the HTML flavour wins over plain text. */
export const transferToFragment = (html: string, plainText: string, options: ParseOptions): string =>
  normalizeValue(html || plainTextToHtml(plainText), options);

/** Plain text (e.g. clipboard text/plain) -> safe HTML: escaped, newlines as `<br>`. */
export const plainTextToHtml = (text: string): string =>
  escapeHtml(text).replace(/\r\n|\r|\n/g, '<br>');

/** Serializes to HTML. Text is escaped; tags are nested in the fixed order b > i > u. */
export const toHtml = (nodes: ParsedNode[]): string =>
  nodes.reduce((acc, node) => {
    if (node.type === 'break') return `${acc}<br>`;
    let html = escapeHtml(node.text);
    if (node.marks.underline) html = `<u>${html}</u>`;
    if (node.marks.italic) html = `<i>${html}</i>`;
    if (node.marks.bold) html = `<b>${html}</b>`;
    return acc + html;
  }, '');

/**
 * Line-start text that a CommonMark renderer would turn into a block: `#` (heading), `-`/`+`/`N.`/`N)` (list),
 * `---`/`===` (rule, setext heading), `~~~` (fence). The first char is escaped (`\#`, `10\.`).
 * `>`, `*`, `_` and backtick are already escaped by `escapeMarkdown`.
 */
const escapeLineStart = (md: string): string => {
  const [, space, rest] = /^([ \t]*)([\s\S]*)$/.exec(md) as RegExpExecArray;
  if (/^(?:#|~~~|[-+=](?:[-=\s]|$))/.test(rest)) return `${space}\\${rest}`;
  const number = /^(\d{1,9})([.)])(?=\s|$)/.exec(rest);
  if (number) return `${space}${number[1]}\\${rest.slice(number[1].length)}`;
  return md;
};

const LEAD_CORE_TRAIL = /^(\s*)([\s\S]*?)(\s*)$/;
const hasEmphasis = (marks: Marks): boolean => marks.bold || marks.italic;

/** First char the node starts with once serialized (`*` for any emphasised run, `<` for `<u>`). */
const startsWith = (node: ParsedNode | undefined): string => {
  if (!node) return '';
  if (node.type === 'break') return '\n';
  const [, lead, core] = LEAD_CORE_TRAIL.exec(node.text) as RegExpExecArray;
  if (lead) return lead[0];
  if (!core) return '';
  if (hasEmphasis(node.marks)) return '*';
  return node.marks.underline ? '<' : firstChar(escapeMarkdown(core));
};

/**
 * Serializes to Markdown: `**`, `*`, `***`, `<u>` (nested b > i > u).
 * Markers wrap each text run only: breaks and the whitespace at the edges of a run stay outside,
 * otherwise the markdown is not valid (`** a **`, `***x  ***`).
 * A break after text on the same line is two spaces + newline. A break on a line without text (start of
 * the value or right after another break) is a backslash + newline: a line of spaces is a blank line
 * and would end the paragraph, while `\` is a hard break, so N consecutive breaks stay N `<br>`.
 * Text at the start of a line is escaped when it would become a block (`escapeLineStart`).
 * Where CommonMark does not allow emphasis (`a**"b"**c`, two runs with touching markers) the run is written
 * with `<b>`/`<i>` instead, which every renderer reads the same way.
 */
export const toMarkdown = (nodes: ParsedNode[]): string => {
  let acc = '';
  nodes.forEach((node, index) => {
    if (node.type === 'break') {
      const line = acc.slice(acc.lastIndexOf('\n') + 1);
      acc += `${/\S/.test(line) ? '  ' : '\\'}\n`;
      return;
    }
    const [, lead, core, trail] = LEAD_CORE_TRAIL.exec(node.text) as RegExpExecArray;
    const atLineStart = /(?:^|\n)[ \t]*$/.test(acc);
    if (!core) {
      acc += escapeMarkdown(node.text);
      return;
    }
    const escaped = escapeMarkdown(core);
    if (!hasEmphasis(node.marks) && !node.marks.underline) {
      const text = lead + escaped + trail;
      if (!atLineStart) {
        acc += text;
      } else {
        // Whitespace already written on this line counts as indentation of the text.
        const lineStart = acc.lastIndexOf('\n') + 1;
        acc = acc.slice(0, lineStart) + escapeLineStart(acc.slice(lineStart) + text);
      }
      return;
    }
    let md = node.marks.underline ? `<u>${escaped}</u>` : escaped;
    if (hasEmphasis(node.marks)) {
      const prev = lastChar(acc + lead);
      const next = startsWith(nodes[index + 1]);
      const first = node.marks.underline ? '<' : firstChar(escaped);
      const last = node.marks.underline ? '>' : lastChar(escaped);
      // A `*` next to the marker of another run is ambiguous too (`**a*****b***`).
      const valid = prev !== '*' && next !== '*' && isLeftFlanking(prev, first) && isRightFlanking(last, next);
      if (valid) {
        if (node.marks.italic) md = `*${md}*`;
        if (node.marks.bold) md = `**${md}**`;
      } else {
        if (node.marks.italic) md = `<i>${md}</i>`;
        if (node.marks.bold) md = `<b>${md}</b>`;
      }
    }
    acc += lead + md + trail;
  });
  // Four spaces (or a tab) at the very start of the value are an indented code block; mid-value lines are a paragraph continuation.
  return acc.replace(/^( {4}|\t)/, (indent) => (indent === '\t' ? '&#9;' : '&#32;   '));
};

const serialize = (nodes: ParsedNode[], output: OutputFormat): string =>
  output === 'markdown' ? toMarkdown(nodes) : toHtml(nodes);

const isEmpty = (nodes: ParsedNode[]): boolean =>
  nodes.every((node) => node.type === 'break' || node.text === '');

/**
 * Editor HTML -> value to store. Filters disabled marks, normalizes tags,
 * escapes text and returns '' when there is no content.
 */
export const normalizeValue = (html: string, options: NormalizeOptions = {}): string => {
  const nodes = parseHtml(html, options);
  // Trailing breaks are never content: Chrome adds a placeholder <br> after insertLineBreak at the end.
  while (nodes.length > 0 && nodes[nodes.length - 1].type === 'break') nodes.pop();
  if (isEmpty(nodes)) return '';
  return serialize(nodes, options.output ?? 'html');
};

/** Removes every mark from a stored value, keeping the text and the line breaks. */
export const clearFormatting = (value: string | null | undefined, output: OutputFormat = 'html'): string => {
  const nodes = parseHtml(toEditorHtml(value, output)).map((node): ParsedNode =>
    node.type === 'text' ? { ...node, marks: NO_MARKS } : node,
  );
  return normalizeValue(toHtml(mergeText(nodes)), { output });
};
