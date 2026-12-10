import { describe, expect, it } from 'vitest';
import {
  ALL_MARKS,
  NO_MARKS,
  transferToFragment,
  clearFormatting,
  normalizeValue,
  parseHtml,
  plainTextToHtml,
  toHtml,
  toMarkdown,
  toEditorHtml,
} from '../formatter';
import { getVisibleLength, toPlainText } from './helpers';

const text = (t: string, marks = NO_MARKS) => ({ type: 'text' as const, text: t, marks });

describe('escape', () => {
  it('escapes < and & in text', () => {
    expect(normalizeValue('a &lt; b &amp; c')).toBe('a &lt; b &amp; c');
  });

  it('never emits markup for an XSS payload typed as text', () => {
    const payload = '&lt;img src=x onerror=alert(1)&gt;';
    const html = normalizeValue(payload);
    expect(html).toBe(payload);
    expect(html).not.toContain('<img');
  });

  it('never emits markup for the payload in markdown', () => {
    const md = normalizeValue('&lt;img src=x onerror=alert(1)&gt;', { output: 'markdown' });
    expect(md).not.toContain('<img');
    expect(md).toContain('&lt;img');
  });

  it('plainTextToHtml escapes and converts newlines', () => {
    expect(plainTextToHtml('<img src=x onerror=alert(1)>\nb')).toBe(
      '&lt;img src=x onerror=alert(1)&gt;<br>b',
    );
  });

  it('drops script and style content', () => {
    expect(normalizeValue('a<script>alert(1)</script><style>x{}</style>b')).toBe('ab');
  });
});

describe('nesting order b > i > u', () => {
  const nodes = [text('x', { bold: true, italic: true, underline: true })];

  it('html', () => {
    expect(toHtml(nodes)).toBe('<b><i><u>x</u></i></b>');
  });

  it('markdown', () => {
    expect(toMarkdown(nodes)).toBe('***<u>x</u>***');
  });

  it('normalizes any input order', () => {
    expect(normalizeValue('<u><i><b>x</b></i></u>')).toBe('<b><i><u>x</u></i></b>');
  });
});

describe('round-trip', () => {
  it('html -> nodes -> html is stable', () => {
    const html = '<b>Ciao</b> <i>bel</i><br><u>mondo</u>';
    expect(toHtml(parseHtml(html))).toBe(html);
  });

  it('is idempotent through normalizeValue', () => {
    const once = normalizeValue('<strong>a</strong><em>b</em><div>c</div>');
    expect(normalizeValue(once)).toBe(once);
  });
});

describe('enabled marks filter', () => {
  const enabled = { ...ALL_MARKS, bold: false };

  it('drops disabled bold, keeps others', () => {
    expect(normalizeValue('<b>a</b><i>b</i>', { enabled })).toBe('a<i>b</i>');
  });

  it('drops disabled strong too', () => {
    expect(normalizeValue('<strong>a</strong>', { enabled })).toBe('a');
  });

  it('all disabled gives plain text', () => {
    expect(normalizeValue('<b><i><u>a</u></i></b>', { enabled: NO_MARKS })).toBe('a');
  });
});

describe('tag normalization', () => {
  it('strong -> b, em -> i', () => {
    expect(normalizeValue('<strong>a</strong> <em>b</em>')).toBe('<b>a</b> <i>b</i>');
  });

  it('div and p become line breaks between blocks', () => {
    expect(normalizeValue('<div>a</div><div>b</div>')).toBe('a<br>b');
    expect(normalizeValue('<p>a</p><p>b</p>')).toBe('a<br>b');
  });

  it('strips unknown tags and attributes', () => {
    expect(normalizeValue('<span style="color:red" onclick="x()">a</span>')).toBe('a');
  });
});

describe('line breaks', () => {
  it('allowLineBreaks true (default) keeps breaks', () => {
    expect(normalizeValue('a<br>b')).toBe('a<br>b');
    expect(normalizeValue('a<br>b', { allowLineBreaks: true })).toBe('a<br>b');
  });

  it('allowLineBreaks false turns br and blocks into a space', () => {
    expect(normalizeValue('a<br>b', { allowLineBreaks: false })).toBe('a b');
    expect(normalizeValue('<div>a</div><div>b</div>', { allowLineBreaks: false })).toBe('a b');
  });

  it('allowLineBreaks false does not double spaces', () => {
    expect(normalizeValue('a<br><br>b', { allowLineBreaks: false })).toBe('a b');
  });

  it('markdown break is two spaces + newline', () => {
    expect(normalizeValue('a<br>b', { output: 'markdown' })).toBe('a  \nb');
  });
});

describe('trailing break', () => {
  it('drops the placeholder <br> Chrome adds at the end', () => {
    expect(normalizeValue('a<br><br>')).toBe('a');
    expect(normalizeValue('a<br>')).toBe('a');
    expect(normalizeValue('a<br>b<br>')).toBe('a<br>b');
  });

  it('keeps the visible length free of trailing breaks', () => {
    expect(getVisibleLength(normalizeValue('ab<br><br>'))).toBe(2);
  });
});

describe('markdown break round trip', () => {
  it('does not accumulate spaces before the break', () => {
    const once = normalizeValue(toEditorHtml('a  \nb', 'markdown'), { output: 'markdown' });
    expect(once).toBe('a  \nb');
    expect(normalizeValue(toEditorHtml(once, 'markdown'), { output: 'markdown' })).toBe(once);
  });
});

describe('clearFormatting', () => {
  it('removes marks and keeps line breaks', () => {
    expect(clearFormatting('<b>a</b><br><i>b</i>')).toBe('a<br>b');
    expect(clearFormatting('**a**  \n*b*', 'markdown')).toBe('a  \nb');
  });

  it('empty', () => {
    expect(clearFormatting('')).toBe('');
    expect(clearFormatting(null)).toBe('');
  });
});

describe('visible length', () => {
  it('ignores tags (html)', () => {
    expect(getVisibleLength('<b>Ciao</b>')).toBe(4);
  });

  it('decodes entities', () => {
    expect(getVisibleLength('a &amp; b')).toBe(5);
  });

  it('counts a line break as 1', () => {
    expect(getVisibleLength('a<br>b')).toBe(3);
    expect(toPlainText('a<br>b')).toBe('a\nb');
  });

  it('ignores markers (markdown)', () => {
    expect(getVisibleLength('**Ciao**', 'markdown')).toBe(4);
    expect(getVisibleLength('***<u>Ciao</u>***', 'markdown')).toBe(4);
  });

  it('empty / null', () => {
    expect(getVisibleLength('')).toBe(0);
    expect(getVisibleLength(null)).toBe(0);
    expect(getVisibleLength(undefined, 'markdown')).toBe(0);
  });
});

describe('empty value', () => {
  it('empty string', () => {
    expect(normalizeValue('')).toBe('');
  });

  it('only <br>', () => {
    expect(normalizeValue('<br>')).toBe('');
    expect(normalizeValue('<br><br>')).toBe('');
    expect(normalizeValue('<div><br></div>', { output: 'markdown' })).toBe('');
  });
});

describe('Enter inside styles (html)', () => {
  it('keeps a simple break', () => {
    expect(normalizeValue('a<br>b')).toBe('a<br>b');
  });

  it('keeps a break inside nested styles and round-trips', () => {
    const once = normalizeValue('<b><i><u>a<br>b</u></i></b>');
    expect(once).toBe('<b><i><u>a</u></i></b><br><b><i><u>b</u></i></b>');
    expect(normalizeValue(once)).toBe(once);
  });

  it('drops the sentinel <br> at the end, also inside styles', () => {
    expect(normalizeValue('<b>a<br><br></b>')).toBe('<b>a</b>');
    expect(normalizeValue('a<br>b<br><br>')).toBe('a<br>b');
  });

  it('keeps an inner empty line', () => {
    expect(normalizeValue('a<br><br>b')).toBe('a<br><br>b');
  });
});

describe('markdown breaks and edge spaces', () => {
  const md = (html: string) => normalizeValue(html, { output: 'markdown' });
  const roundTrip = (value: string) => md(toEditorHtml(value, 'markdown'));

  it('puts the break outside bold', () => {
    expect(md('<b>a<br>b</b>')).toBe('**a**  \n**b**');
    expect(roundTrip('**a**  \n**b**')).toBe('**a**  \n**b**');
  });

  it('puts the break outside italic and bold+italic', () => {
    expect(md('<i>a<br>b</i>')).toBe('*a*  \n*b*');
    expect(md('<b><i>a<br>b</i></b>')).toBe('***a***  \n***b***');
    expect(roundTrip('*a*  \n*b*')).toBe('*a*  \n*b*');
  });

  it('never emits markers around a trailing break', () => {
    expect(md('<b>twomd<br></b>')).toBe('**twomd**');
    expect(md('<b>twomd<br><br></b>')).toBe('**twomd**');
    expect(md('<b>twomd  </b>')).not.toContain('  ***');
  });

  it('moves edge spaces out of the markers', () => {
    expect(md('<b> a </b>')).toBe(' **a** ');
    expect(md('<i>a </i>b')).toBe('*a* b');
    expect(md('a<b> </b>b')).toBe('a b');
  });

  it('parses edge-space output back to the same content', () => {
    const once = md('x<b> a </b>y');
    expect(once).toBe('x **a** y');
    expect(toPlainText(once, 'markdown')).toBe('x a y');
    expect(roundTrip(once)).toBe(once);
  });
});

describe('markdown consecutive breaks', () => {
  const md = (html: string) => normalizeValue(html, { output: 'markdown' });
  const roundTrip = (value: string) => md(toEditorHtml(value, 'markdown'));
  const brs = (html: string) => (html.match(/<br>/g) ?? []).length;

  it('serializes 1, 2 and 3 breaks in the middle as hard breaks, not blank lines', () => {
    expect(md('a<br>c')).toBe('a  \nc');
    expect(md('a<br><br>c')).toBe('a  \n\\\nc');
    expect(md('a<br><br><br>c')).toBe('a  \n\\\n\\\nc');
  });

  it('never produces a line made only of spaces (a blank line in CommonMark)', () => {
    ['a<br><br>c', 'a<br><br><br><br>c', '<br><br>c', '<b>a</b><br><br><i>c</i>', 'a <br><br> c'].forEach((html) => {
      expect(md(html)).not.toMatch(/(^|\n) *(\n|$)/);
    });
  });

  it.each([1, 2, 3, 5])('round-trips %i breaks in the middle without <p>', (n) => {
    const stored = md(`a${'<br>'.repeat(n)}c`);
    const editor = toEditorHtml(stored, 'markdown');
    expect(editor).toBe(`a${'<br>'.repeat(n)}c`);
    expect(editor).not.toContain('<p>');
    expect(roundTrip(stored)).toBe(stored);
  });

  it.each([1, 2, 3])('round-trips %i breaks at the start', (n) => {
    const stored = md(`${'<br>'.repeat(n)}c`);
    expect(stored).toBe(`${'\\\n'.repeat(n)}c`);
    expect(toEditorHtml(stored, 'markdown')).toBe(`${'<br>'.repeat(n)}c`);
    expect(roundTrip(stored)).toBe(stored);
    expect(getVisibleLength(stored, 'markdown')).toBe(n + 1);
  });

  it('drops breaks at the end (never content)', () => {
    expect(md('a<br><br><br>')).toBe('a');
    expect(md('<br><br>')).toBe('');
  });

  it('keeps the breaks around and inside styles', () => {
    expect(md('<b>a<br><br>c</b>')).toBe('**a**  \n\\\n**c**');
    expect(md('<b>a</b><br><br><i>c</i>')).toBe('**a**  \n\\\n*c*');
    expect(md('<b><i>a</i></b><br><br><br><u>c</u>')).toBe('***a***  \n\\\n\\\n<u>c</u>');
    expect(md('<b><br><br>c</b>')).toBe('\\\n\\\n**c**');
    ['**a**  \n\\\n**c**', '**a**  \n\\\n*c*', '***a***  \n\\\n\\\n<u>c</u>', '\\\n\\\n**c**'].forEach((stored) => {
      expect(roundTrip(stored)).toBe(stored);
      expect(toEditorHtml(stored, 'markdown')).not.toContain('<p>');
    });
  });

  it('keeps both breaks around a space-only run (leading spaces of a line are dropped by Markdown)', () => {
    const stored = md('a<br> <br>c');
    expect(brs(toEditorHtml(stored, 'markdown'))).toBe(2);
    expect(roundTrip(stored)).toBe('a  \n\\\nc');
  });

  it('keeps a literal backslash next to a break', () => {
    const stored = md('a\\<br>b\\<br><br>c');
    expect(stored).toBe('a\\\\  \nb\\\\  \n\\\nc');
    expect(toPlainText(stored, 'markdown')).toBe('a\\\nb\\\n\nc');
    expect(roundTrip(stored)).toBe(stored);
  });

  it('reads legacy values: a  \\n, repeated for consecutive breaks, and a hand-written blank line', () => {
    expect(toEditorHtml('a  \nb', 'markdown')).toBe('a<br>b');
    expect(toEditorHtml('a  \n  \nc', 'markdown')).toBe('a<br><br>c');
    expect(toEditorHtml('a  \n  \n  \nc', 'markdown')).toBe('a<br><br><br>c');
    expect(toEditorHtml('**a**  \n  \n*c*', 'markdown')).toBe('<strong>a</strong><br><br><em>c</em>');
    expect(toEditorHtml('a\n\nc', 'markdown')).toBe('a<br>c');
    expect(getVisibleLength('a  \n  \nc', 'markdown')).toBe(4);
    // Re-saved by the editor: migrated to the new representation, same content.
    expect(roundTrip('a  \n  \nc')).toBe('a  \n\\\nc');
  });

  it('visible length counts every break as 1', () => {
    expect(getVisibleLength('a  \n\\\n\\\nc', 'markdown')).toBe(5);
    expect(getVisibleLength('**a**  \n\\\n**c**', 'markdown')).toBe(4);
  });

  it('html output is unchanged', () => {
    expect(normalizeValue('a<br><br>c')).toBe('a<br><br>c');
    expect(toEditorHtml('a<br><br>c')).toBe('a<br><br>c');
  });

  it('allowLineBreaks false still turns breaks into one space', () => {
    expect(normalizeValue('a<br><br>c', { allowLineBreaks: false, output: 'markdown' })).toBe('a c');
  });
});

describe('allowLineBreaks false', () => {
  it('turns breaks into spaces inside styles', () => {
    expect(normalizeValue('<b>a<br>b</b>', { allowLineBreaks: false })).toBe('<b>a</b> <b>b</b>');
    expect(normalizeValue('<b>a<br>b</b>', { allowLineBreaks: false, output: 'markdown' })).toBe('**a** **b**');
  });
});

describe('line-start text in markdown (blocks in a CommonMark renderer)', () => {
  const md = (html: string) => normalizeValue(html, { output: 'markdown' });
  const roundTrip = (value: string) => md(toEditorHtml(value, 'markdown'));
  const cases: [string, string][] = [
    ['10. Consigli utili', '10\\. Consigli utili'],
    ['1) uno', '1\\) uno'],
    ['#1 in classifica', '\\#1 in classifica'],
    ['## titolo', '\\## titolo'],
    ['- 20% di sconto', '\\- 20% di sconto'],
    ['+ extra', '\\+ extra'],
    ['---', '\\---'],
    ['===', '\\==='],
    ['~~~', '\\~~~'],
    ['  - indented', '  \\- indented'],
  ];

  it.each(cases)('escapes %j and gets the same text back', (text, stored) => {
    expect(md(text)).toBe(stored);
    expect(toEditorHtml(stored, 'markdown')).toBe(text.replace(/^ +/, (s) => s));
    expect(roundTrip(stored)).toBe(stored);
    expect(getVisibleLength(stored, 'markdown')).toBe(text.length);
  });

  it('escapes at the start of every line, not in the middle', () => {
    expect(md('a<br>- b<br>2. c')).toBe('a  \n\\- b  \n2\\. c');
    expect(md('a - b # c 1. d')).toBe('a - b # c 1. d');
    expect(md('-5 and 1.5 and #')).toBe('-5 and 1.5 and #');
  });

  it('writes the first space of a 4-space indent at the start of the value as an entity (no code block)', () => {
    expect(md('    a')).toBe('&#32;   a');
    expect(md('\ta')).toBe('&#9;a');
    expect(md('a<br>    b')).toBe('a  \n    b');
    expect(toEditorHtml('&#32;   a', 'markdown')).toBe('&#32;   a');
    expect(toPlainText('&#32;   a', 'markdown')).toBe('    a');
    expect(roundTrip('&#32;   a')).toBe('&#32;   a');
  });

  it('does not escape text that starts inside a marker', () => {
    expect(md('<b># a</b>')).toBe('**# a**');
  });

  it('reads old values stored without escapes as plain text (no list, heading or rule)', () => {
    expect(toEditorHtml('10. Consigli utili', 'markdown')).toBe('10. Consigli utili');
    expect(toEditorHtml('#1 in classifica', 'markdown')).toBe('#1 in classifica');
    expect(toEditorHtml('- 20% di sconto', 'markdown')).toBe('- 20% di sconto');
    expect(toEditorHtml('# Title\n\n---\n\n> q', 'markdown')).toBe('# Title<br>---<br>&gt; q');
    expect(toEditorHtml('---', 'markdown')).toBe('---');
    expect(toEditorHtml('===', 'markdown')).toBe('===');
    expect(roundTrip('10. Consigli utili')).toBe('10\\. Consigli utili');
  });
});

describe('payloads never reach the editor DOM', () => {
  // Any `<` that is not one of the allowed tags would be an element in the DOM (text `<` is always `&lt;`).
  const dangerous = /<(?!\/?(?:b|strong|i|em|u|br)>)/i;

  it('markdown image with an attribute break-out is text', () => {
    const payload = '![a](x"onerror=alert(1))';
    const html = toEditorHtml(payload, 'markdown');
    expect(html).toBe('![a](x&quot;onerror=alert(1))');
    expect(html).not.toMatch(dangerous);
    const stored = normalizeValue(html, { output: 'markdown' });
    expect(stored).toBe('!\\[a\\](x"onerror=alert(1))');
    expect(toEditorHtml(stored, 'markdown')).toBe(html);
    expect(toPlainText(stored, 'markdown')).toBe(payload);
  });

  it.each(['<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '<a href="javascript:alert(1)">x</a>', '[x](javascript:alert(1))', '<svg onload=alert(1)>'])(
    'markdown value %j renders as text',
    (payload) => {
      const html = toEditorHtml(payload, 'markdown');
      expect(html).not.toMatch(dangerous);
      expect(toPlainText(payload, 'markdown')).not.toContain('\u0000');
    },
  );

  it('html value: the DOM string built by the editor has no dangerous element or attribute', () => {
    ['<img src=x onerror=alert(1)>', '<b onclick=alert(1)>x</b>', '<a href="javascript:alert(1)">x</a>', '<svg onload=alert(1)>a'].forEach(
      (payload) => {
        expect(toHtml(parseHtml(toEditorHtml(payload)))).not.toMatch(dangerous);
      },
    );
    expect(toHtml(parseHtml('<img src=x onerror=alert(1)>a<b onclick=x>b</b>'))).toBe('a<b>b</b>');
  });
});

describe('markdown reader', () => {
  const html = (value: string) => toEditorHtml(value, 'markdown');

  it('reads bold, italic, bold italic, underline', () => {
    expect(html('**a** *b* ***c*** <u>d</u>')).toBe(
      '<strong>a</strong> <em>b</em> <strong><em>c</em></strong> <u>d</u>',
    );
    expect(html('***<u>x</u>***')).toBe('<strong><em><u>x</u></em></strong>');
    expect(html('**a*b<u>c</u>***')).toBe('<strong>a</strong><strong><em>b</em></strong><strong><em><u>c</u></em></strong>');
  });

  it('reads intraword emphasis and literal asterisks', () => {
    expect(html('a**b**c')).toBe('a<strong>b</strong>c');
    expect(html('2 * 3 * 4')).toBe('2 * 3 * 4');
    expect(html('**a')).toBe('**a');
    expect(html('\\*a\\*')).toBe('*a*');
  });

  it('reads <b>, <i>, <strong>, <em> and <br> written as fallback', () => {
    expect(html('a<b>b</b><i>c</i><em>d</em>e<br>f')).toBe('a<strong>b</strong><em>cd</em>e<br>f');
  });

  it('escapes: any ASCII punctuation, a lone backslash stays', () => {
    expect(html('\\#a \\[b\\] \\` \\\\ \\a')).toBe('#a [b] ` \\ \\a');
    expect(html('1\\. a')).toBe('1. a');
  });

  it('keeps entities and escapes everything else', () => {
    expect(html('a &amp; b &lt;i&gt; &copy; R&D < 3 > "q"')).toBe('a &amp; b &lt;i&gt; &copy; R&amp;D &lt; 3 &gt; &quot;q&quot;');
  });

  it('keeps leading and trailing spaces while typing', () => {
    expect(html(' a ')).toBe(' a ');
    expect(html(' ')).toBe(' ');
    expect(html('a  \n b')).toBe('a<br> b');
  });

  it('legacy: raw text written without escapes by older versions', () => {
    expect(html('a < b [c] `d` _e_ #1')).toBe('a &lt; b [c] `d` _e_ #1');
    expect(html('**Titolo**\n*sotto*\n<u>u</u>')).toBe('<strong>Titolo</strong><br><em>sotto</em><br><u>u</u>');
  });

  it('drops breaks at the end of the value', () => {
    expect(html('a  \n')).toBe('a');
    expect(html('a\n\n')).toBe('a');
  });

  it('empty', () => {
    expect(html('')).toBe('');
    expect(toEditorHtml(null, 'markdown')).toBe('');
  });
});

describe('emphasis a CommonMark renderer accepts (A3)', () => {
  const md = (html: string) => normalizeValue(html, { output: 'markdown' });
  const roundTrip = (value: string) => md(toEditorHtml(value, 'markdown'));

  it.each([
    ['a<b>"b"</b>c', 'a<b>"b"</b>c'],
    ['a<b>(b)</b>c', 'a<b>(b)</b>c'],
    ['a<i>"b"</i>c', 'a<i>"b"</i>c'],
    ['<b>a<i>b</i></b>', '<b>a</b>***b***'],
    ['<b>a</b><i>b</i>', '<b>a</b>*b*'],
    ['x<b><u>y</u></b>z', 'x<b><u>y</u></b>z'],
    ['<b>"a"</b>b', '<b>"a"</b>b'],
  ])('falls back to tags for %j', (input, stored) => {
    expect(md(input)).toBe(stored);
    // The editor reads it back as the same content and keeps it stable.
    expect(parseHtml(toEditorHtml(stored, 'markdown'))).toEqual(parseHtml(input));
    expect(roundTrip(stored)).toBe(stored);
    expect(getVisibleLength(stored, 'markdown')).toBe(getVisibleLength(input));
  });

  it.each([
    ['<b>a</b> b', '**a** b'],
    ['a<b>b</b>c', 'a**b**c'],
    ['("<b>x</b>")', '("**x**")'],
    ['<b>"a"</b> b', '**"a"** b'],
    ['a <b>"b"</b> c', 'a **"b"** c'],
    ['<b><i>x</i></b>!', '***x***!'],
  ])('keeps asterisks when they are valid: %j', (input, stored) => {
    expect(md(input)).toBe(stored);
    expect(parseHtml(toEditorHtml(stored, 'markdown'))).toEqual(parseHtml(input));
  });
});

describe('markdown round trip (property)', () => {
  const alphabet = ['a', 'b', ' ', '*', '_', '"', '(', ')', '.', '#', '-', '1', '[', '\\', '<', '&', '>', '~', '='];
  let seed = 7;
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };

  it('keeps text, marks and breaks for generated nodes', () => {
    for (let run = 0; run < 400; run++) {
      const html = Array.from({ length: 1 + random(5) }, () => {
        if (random(6) === 0) return '<br>';
        const text = Array.from({ length: 1 + random(5) }, () => alphabet[random(alphabet.length)]).join('');
        let part = plainTextToHtml(text);
        if (random(2)) part = `<u>${part}</u>`;
        if (random(2)) part = `<i>${part}</i>`;
        if (random(2)) part = `<b>${part}</b>`;
        return part;
      }).join('');
      const stored = normalizeValue(html, { output: 'markdown' });
      // Per char: marks of the visible chars. Markdown drops the spaces right before a break and the marks of edge spaces.
      const chars = (nodes: ReturnType<typeof parseHtml>) =>
        nodes.flatMap((node, i) => {
          if (node.type === 'break') return ['\n'];
          const text = nodes[i + 1]?.type === 'break' ? node.text.replace(/ +$/, '') : node.text;
          const { bold, italic, underline } = node.marks;
          return Array.from(text, (c) => (c === ' ' ? ' ' : `${c}${bold ? 'b' : ''}${italic ? 'i' : ''}${underline ? 'u' : ''}`));
        });
      const expected = chars(parseHtml(normalizeValue(html)));
      expect(chars(parseHtml(toEditorHtml(stored, 'markdown'))), `${html} -> ${JSON.stringify(stored)}`).toEqual(expected);
      expect(getVisibleLength(stored, 'markdown'), JSON.stringify(stored)).toBe(expected.length);
    }
  });
});

describe('transferToFragment (paste and drop)', () => {
  const all = { enabled: { bold: true, italic: true, underline: true }, allowLineBreaks: true };

  it('prefers HTML over plain text and strips anything not allowed', () => {
    expect(transferToFragment('<b>a</b><img src=x onerror=alert(1)><a href="x">b</a>', 'ignored', all)).toBe('<b>a</b>b');
  });

  it('escapes plain text and turns newlines into breaks', () => {
    expect(transferToFragment('', '<i>x</i>\ny', all)).toBe('&lt;i&gt;x&lt;/i&gt;<br>y');
  });

  it('respects disabled formats and line breaks', () => {
    const options = { enabled: { bold: false, italic: true, underline: true }, allowLineBreaks: false };
    expect(transferToFragment('<b>a</b>', '', options)).toBe('a');
    expect(transferToFragment('', 'a\nb', options)).toBe('a b');
  });

  it('returns an empty fragment for empty data (e.g. dropped files)', () => {
    expect(transferToFragment('', '', all)).toBe('');
  });
});
