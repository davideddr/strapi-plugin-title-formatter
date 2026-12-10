/**
 * Reader for the Markdown subset the editor writes (and that older versions wrote):
 * `**` bold, `*` italic, `<u>` underline, a break as `  \n` or `\` + newline, backslash escapes.
 * `<b> <strong> <i> <em>` and `<br>` are read too (the serializer falls back to them, see `toMarkdown`).
 *
 * Everything else is text: no blocks (`#`, `-`, `1.`), links, images, code or raw HTML, so a value can never
 * produce an element other than `strong`, `em`, `u` and `br`. The output is escaped HTML for the editor.
 * Pure string code, no DOM and no dependencies.
 */

type EmphasisMark = 'bold' | 'italic';

type Token =
  | { kind: 'text'; html: string }
  | { kind: 'break' }
  | { kind: 'tag'; mark: EmphasisMark | 'underline'; open: boolean }
  | { kind: 'delim'; count: number; remaining: number; canOpen: boolean; canClose: boolean; active: boolean };

const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;
const UNICODE_PUNCTUATION = /[\p{P}\p{S}]/u;
const ENTITY = /^&(?:#x?[0-9a-f]+|[a-z][a-z0-9]*);/i;
const TAG = /^<(\/?)(u|b|strong|i|em)>/i;
const BREAK_TAG = /^<br\s*\/?>/i;
const TAG_MARKS: Record<string, EmphasisMark | 'underline'> = {
  u: 'underline',
  b: 'bold',
  strong: 'bold',
  i: 'italic',
  em: 'italic',
};

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escapeChar = (char: string): string => HTML_ESCAPES[char] ?? char;

export const firstChar = (text: string): string => (text ? String.fromCodePoint(text.codePointAt(0) as number) : '');
export const lastChar = (text: string): string => Array.from(text.slice(-2)).pop() ?? '';

// The start and the end of the text count as whitespace, as in CommonMark.
const isSpace = (char: string): boolean => char === '' || /\s/.test(char);
const isPunctuation = (char: string): boolean => char !== '' && UNICODE_PUNCTUATION.test(char);

/** CommonMark: a `*` run can open emphasis when it is left-flanking. `prev`/`next` are the chars around the run. */
export const isLeftFlanking = (prev: string, next: string): boolean =>
  !isSpace(next) && (!isPunctuation(next) || isSpace(prev) || isPunctuation(prev));

/** CommonMark: a `*` run can close emphasis when it is right-flanking. */
export const isRightFlanking = (prev: string, next: string): boolean =>
  !isSpace(prev) && (!isPunctuation(prev) || isSpace(next) || isPunctuation(next));

const tokenizeLine = (line: string, out: Token[]) => {
  const pushText = (html: string) => {
    const last = out[out.length - 1];
    if (last && last.kind === 'text') last.html += html;
    else out.push({ kind: 'text', html });
  };

  let i = 0;
  while (i < line.length) {
    const char = line[i];
    const rest = line.slice(i);

    if (char === '\\' && ASCII_PUNCTUATION.test(line[i + 1] ?? '')) {
      pushText(escapeChar(line[i + 1]));
      i += 2;
    } else if (char === '*') {
      let end = i;
      while (line[end] === '*') end++;
      const prev = lastChar(line.slice(0, i));
      const next = firstChar(line.slice(end));
      const count = end - i;
      out.push({
        kind: 'delim',
        count,
        remaining: count,
        canOpen: isLeftFlanking(prev, next),
        canClose: isRightFlanking(prev, next),
        active: true,
      });
      i = end;
    } else if (char === '<') {
      const tag = TAG.exec(rest);
      const lineBreak = BREAK_TAG.exec(rest);
      if (tag) {
        out.push({ kind: 'tag', mark: TAG_MARKS[tag[2].toLowerCase()], open: !tag[1] });
        i += tag[0].length;
      } else if (lineBreak) {
        out.push({ kind: 'break' });
        i += lineBreak[0].length;
      } else {
        pushText('&lt;');
        i += 1;
      }
    } else if (char === '&') {
      const entity = ENTITY.exec(rest);
      pushText(entity ? entity[0] : '&amp;');
      i += entity ? entity[0].length : 1;
    } else {
      pushText(escapeChar(char));
      i += 1;
    }
  }
};

// CommonMark "process emphasis", only for `*`. Returns the ranges (token indexes) covered by each mark.
const resolveEmphasis = (tokens: Token[]) => {
  const spans: { from: number; to: number; mark: EmphasisMark }[] = [];

  tokens.forEach((closer, closerIndex) => {
    if (closer.kind !== 'delim' || !closer.canClose) return;
    while (closer.remaining > 0) {
      let openerIndex = closerIndex - 1;
      for (; openerIndex >= 0; openerIndex--) {
        const opener = tokens[openerIndex];
        if (opener.kind !== 'delim' || !opener.active || !opener.canOpen || opener.remaining === 0) continue;
        // Rule of 3: runs that can both open and close do not match when their lengths add up to a multiple of 3.
        const sum = opener.count + closer.count;
        const bothMultiples = opener.count % 3 === 0 && closer.count % 3 === 0;
        if (!((opener.canClose || closer.canOpen) && sum % 3 === 0 && !bothMultiples)) break;
      }
      if (openerIndex < 0) break;

      const opener = tokens[openerIndex] as Extract<Token, { kind: 'delim' }>;
      const used = opener.remaining >= 2 && closer.remaining >= 2 ? 2 : 1;
      spans.push({ from: openerIndex, to: closerIndex, mark: used === 2 ? 'bold' : 'italic' });
      opener.remaining -= used;
      closer.remaining -= used;
      // Delimiters between a matched pair can no longer match: what is left of them is literal text.
      for (let k = openerIndex + 1; k < closerIndex; k++) {
        const between = tokens[k];
        if (between.kind === 'delim') between.active = false;
      }
    }
  });

  return spans;
};

/**
 * Markdown (output format) -> HTML for the editor: only `strong`, `em`, `u` and `br`, text escaped.
 * Each line break is a `<br>` (a single `\n` too, as older versions did), blank lines add nothing,
 * a line of only spaces or only `\` is a break of its own (consecutive breaks).
 */
export const markdownToHtml = (value: string): string => {
  const lines = value.split(/\r\n|\r|\n/);
  const tokens: Token[] = [];

  lines.forEach((raw, index) => {
    let line = raw;
    const isLast = index === lines.length - 1;
    let hardBreak = false;
    if (!isLast) {
      // Odd run of trailing backslashes: the last one is a break, the others are escaped backslashes.
      if (/(?:^|[^\\])(?:\\\\)*\\$/.test(line)) {
        line = line.slice(0, -1).replace(/ +$/, '');
        hardBreak = true;
      } else if (/ {2,}$/.test(line)) {
        line = line.replace(/ +$/, '');
        hardBreak = true;
      }
    }
    if (!isLast && line.trim() === '') {
      // Spaces at the edge of a break line are not content; a blank line is a paragraph end, not a break.
      if (hardBreak) tokens.push({ kind: 'break' });
      return;
    }
    tokenizeLine(line, tokens);
    if (!isLast) tokens.push({ kind: 'break' });
  });

  while (tokens.length > 0 && tokens[tokens.length - 1].kind === 'break') tokens.pop();

  const spans = resolveEmphasis(tokens);
  const open = { bold: 0, italic: 0, underline: 0 };
  let html = '';
  let run = '';
  let runMarks = '';

  const flush = () => {
    if (!run) return;
    let wrapped = run;
    if (runMarks[2] === 'u') wrapped = `<u>${wrapped}</u>`;
    if (runMarks[1] === 'i') wrapped = `<em>${wrapped}</em>`;
    if (runMarks[0] === 'b') wrapped = `<strong>${wrapped}</strong>`;
    html += wrapped;
    run = '';
  };

  tokens.forEach((token, index) => {
    if (token.kind === 'tag') {
      open[token.mark] = Math.max(0, open[token.mark] + (token.open ? 1 : -1));
      return;
    }
    if (token.kind === 'break') {
      flush();
      html += '<br>';
      return;
    }
    const covered = (mark: EmphasisMark) => spans.some((s) => s.mark === mark && s.from < index && index < s.to);
    const marks = `${open.bold || covered('bold') ? 'b' : '-'}${open.italic || covered('italic') ? 'i' : '-'}${
      open.underline ? 'u' : '-'
    }`;
    const text = token.kind === 'text' ? token.html : '*'.repeat(token.remaining);
    if (!text) return;
    if (marks !== runMarks) flush();
    runMarks = marks;
    run += text;
  });
  flush();

  return html;
};
