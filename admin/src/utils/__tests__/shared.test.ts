import { describe, expect, it } from 'vitest';
import { FIELD_UID, MAX_RAW_LENGTH, PLUGIN_ID, findDisallowedMarkup, getVisibleLength as sharedLength } from '../../../../shared';
import { clearFormatting, normalizeValue, plainTextToHtml } from '../formatter';
import { getVisibleLength as adminLength } from './helpers';

const html = [
  'plain',
  '<b>bold</b> text',
  '<b>a<i>b<u>c</u></i></b>',
  'a &lt; b &amp; c &quot;d&quot;',
  '&lt;b&gt;not a tag&lt;/b&gt;',
  'one<br>two<br>three',
  '<b>x</b><br><i>y</i>',
  '&#39;quote&#39; &nbsp;x',
  '',
];
const markdown = [
  'plain',
  '**bold** text',
  '***bold italic***',
  '**a*b<u>c</u>***',
  'a &lt; b &amp; c',
  'one  \ntwo  \nthree',
  '\\*not italic\\* and \\_x\\_',
  '**x**  \n*y*',
  'a  \n\\\nc',
  'a  \n\\\n\\\nc',
  '\\\n\\\nc',
  '**a**  \n\\\n*c*',
  'a\\\\  \n\\\nc',
  'a  \n  \nc',
  '&lt;u&gt;text&lt;/u&gt;',
  '10\\. Consigli utili',
  '\\#1 in classifica',
  '\\- 20% di sconto',
  '\\---',
  '\\===',
  'a<b>"b"</b>c',
  '<b>a</b>*b*',
  '<i>a</i><em>b</em><strong>c</strong>',
  'a<br>b',
  '&#32;   a',
  '',
];

describe('shared module', () => {
  it('exposes constants used by the admin', () => {
    expect(PLUGIN_ID).toBe('title-formatter');
    expect(FIELD_UID).toBe('plugin::title-formatter.title-formatter');
    expect(MAX_RAW_LENGTH).toBe(255);
  });

  it.each(html)('html length matches the admin: %j', (value) => {
    expect(sharedLength(value, 'html')).toBe(adminLength(value, 'html'));
  });

  it.each(markdown)('markdown length matches the admin: %j', (value) => {
    expect(sharedLength(value, 'markdown')).toBe(adminLength(value, 'markdown'));
  });

  it('handles empty values', () => {
    expect(sharedLength(null)).toBe(0);
    expect(sharedLength(undefined, 'markdown')).toBe(0);
  });
});

describe('markup whitelist vs editor output', () => {
  const inputs = [
    '<b>a</b>', '<i>a</i>', '<u>a</u>', '<b><i><u>a</u></i></b>', 'a<br>b', '<b>a<br>b</b>', '<div>a</div><p>b</p>',
    'a &lt; b &amp; c', '&lt;img src=x onerror=alert(1)&gt;', '<strong>a</strong><em>b</em>', 'a<br><br>b',
    '<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '<a href="x">y</a>', 'a < b', '<b onclick=x>a</b>',
    ' <b> a </b> ', '<!-- c -->x',
    'a<b>"b"</b>c', '<b>a<i>b</i></b>', '10. x', '#1 x', '- 20%', '---', '===', '    a', '![a](x"onerror=alert(1))', '[x](y)', '`c`',
  ];
  const outputs = ['html', 'markdown'] as const;

  it.each(inputs.flatMap((i) => outputs.map((o) => [i, o] as const)))('accepts what the editor produces from %j (%s)', (input, output) => {
    expect(findDisallowedMarkup(normalizeValue(input, { output }), {}, output)).toBeNull();
  });

  it('accepts clearFormatting, plain text and disabled formats output', () => {
    expect(findDisallowedMarkup(clearFormatting('<b>a</b><br><i>b</i>'))).toBeNull();
    expect(findDisallowedMarkup(plainTextToHtml('a < b\nc & d <img>'))).toBeNull();
    const off = { enabled: { bold: false, italic: false, underline: false }, allowLineBreaks: false };
    expect(findDisallowedMarkup(normalizeValue('<b>a</b><i>b</i><u>c</u><br>d', off), { bold: false, italic: false, underline: false, lineBreaks: false })).toBeNull();
    expect(findDisallowedMarkup(normalizeValue('<b>a</b>', { enabled: { bold: false, italic: true, underline: true } }), { bold: false })).toBeNull();
  });
});
