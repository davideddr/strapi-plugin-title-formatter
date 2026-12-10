/**
 * Constants and pure helpers shared by the admin and the server.
 * No DOM, no runtime dependencies: do not add any.
 */

export const PLUGIN_ID = 'title-formatter';
export const FIELD_UID = 'plugin::title-formatter.title-formatter';

/** Maximum length of the stored (raw) value: the `string` column limit. */
export const MAX_RAW_LENGTH = 255;

export type OutputFormat = 'html' | 'markdown';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  euro: '€',
  trade: '™',
  OElig: 'Œ',
  oelig: 'œ',
  Scaron: 'Š',
  scaron: 'š',
};

// HTML Latin-1 named entities, in code point order from U+00A0 (nbsp is above).
// shortcut: not the full HTML5 table (the admin parser knows ~2000 names), sistemare se emergono titoli con altre entità con nome
const LATIN1_NAMES = (
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro ' +
  'para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil ' +
  'Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave ' +
  'Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml ' +
  'igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute ' +
  'thorn yuml'
).split(' ');
LATIN1_NAMES.forEach((name, index) => {
  if (name !== 'nbsp') NAMED_ENTITIES[name] = String.fromCharCode(0xa0 + index);
});

const decodeEntity = (entity: string, body: string): string => {
  if (body[0] === '#') {
    const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  }
  return NAMED_ENTITIES[body] ?? entity;
};

// One pass, left to right: decoded text is never re-interpreted as markup.
const HTML_TOKENS = /<br\s*\/?>|<\/?[a-z][^>]*>|&(#x?[0-9a-f]+|[a-z][a-z0-9]*);/gi;
// A backslash escapes any ASCII punctuation (the editor writes `\#`, `10\.` at the start of a line too).
// `<b> <i> <strong> <em>` are what the editor writes where CommonMark does not allow `*`.
const MARKDOWN_TOKENS =
  / *\r?\n|\\\r?\n|\\([!-/:-@[-`{-~])|\*|<\/?(?:u|b|strong|i|em)>|<br\s*\/?>|&(#x?[0-9a-f]+|[a-z][a-z0-9]*);/gi;

/** Visible text of a stored value (tags/markdown removed, entities decoded). Line breaks are `\n`. */
export const toPlainText = (value: string | null | undefined, output: OutputFormat = 'html'): string => {
  if (!value) return '';
  if (output === 'markdown') {
    return value.replace(MARKDOWN_TOKENS, (match, escaped?: string, entity?: string) => {
      if (escaped !== undefined) return escaped;
      if (entity !== undefined) return decodeEntity(match, entity);
      return match.includes('\n') || /^<br/i.test(match) ? '\n' : '';
    });
  }
  return value.replace(HTML_TOKENS, (match, entity?: string) => {
    if (entity !== undefined) return decodeEntity(match, entity);
    return /^<br/i.test(match) ? '\n' : '';
  });
};

/** Number of visible characters (a line break counts as 1). */
export const getVisibleLength = (value: string | null | undefined, output: OutputFormat = 'html'): number =>
  toPlainText(value, output).length;

export interface AllowedMarkup {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  lineBreaks?: boolean;
}

// Tags the editor can produce, without attributes. Case-insensitive: `<B>` renders like `<b>`.
const ALLOWED_TAG = /<(?:\/?(b|strong|i|em|u)|(br)\s*\/?)>/iy;
const TAG_FORMAT: Record<string, keyof AllowedMarkup> = {
  b: 'bold',
  strong: 'bold',
  i: 'italic',
  em: 'italic',
  u: 'underline',
  br: 'lineBreaks',
};

/**
 * First piece of markup in `value` that the editor would never produce, or null.
 * The editor escapes every `<` of the text as `&lt;` (HTML and Markdown). A `<` is markup only when followed by
 * a letter, `/`, `!` or `?` (`a < b`, `<>`, `<4` are text for the HTML parser): that markup must be
 * `<b> <strong> <i> <em> <u>` (and their closing tags, no attributes) or `<br>`, `<br/>`, `<br />`, and the
 * allowed tags must be balanced and properly nested (`<br>` has no closing tag).
 * Anything else (other tags, attributes, comments, CDATA, unterminated tags, stray or crossed tags) is reported.
 * Tags of a format switched off in `allowed` (e.g. `bold: false`) are reported too.
 * In Markdown the editor escapes `[`, `]` and backtick (`\[`): unescaped ones (links, images, code) are reported.
 */
export const findDisallowedMarkup = (
  value: string | null | undefined,
  allowed: AllowedMarkup = {},
  output: OutputFormat = 'html'
): string | null => {
  if (!value) return null;
  const open: string[] = [];

  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (output === 'markdown') {
      // The editor writes `<` as `&lt;`, never as `\<`: CommonMark renders `\<b>x</b>` unbalanced, so it is rejected.
      if (char === '\\') {
        if (value[i + 1] === '<') return '\\<';
        i++;
        continue;
      }
      if (char === '[' || char === ']' || char === '`') return char;
    }
    if (char !== '<' || !/[A-Za-z/!?]/.test(value[i + 1] ?? '')) continue;

    ALLOWED_TAG.lastIndex = i;
    const match = ALLOWED_TAG.exec(value);
    if (!match) return value.slice(i, i + 20);
    const name = (match[1] ?? match[2]).toLowerCase();
    if (allowed[TAG_FORMAT[name]] === false) return match[0];
    if (name !== 'br') {
      if (!match[0].startsWith('</')) open.push(name);
      else if (open.pop() !== name) return match[0];
    }
    i += match[0].length - 1;
  }
  return open.length ? `<${open[open.length - 1]}>` : null;
};
