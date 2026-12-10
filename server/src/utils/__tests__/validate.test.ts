import { describe, expect, it } from 'vitest';
import { FIELD_UID } from '../../../../shared';
import { checkValue, hasPluginFields, validateData } from '../validate';

const field = (extra: Record<string, unknown> = {}) => ({ type: 'string', customField: FIELD_UID, ...extra });

describe('checkValue', () => {
  it('accepts values within min/max counted on visible text', () => {
    expect(checkValue('<b>abcde</b>', field({ minLength: 5, maxLength: 5 }))).toBeNull();
  });

  it('rejects too short and too long values', () => {
    expect(checkValue('<b>abc</b>', field({ minLength: 5 }))).toMatch(/at least 5/);
    expect(checkValue('<b>abcdef</b>', field({ maxLength: 5 }))).toMatch(/at most 5/);
  });

  it('reads minLength and maxLength from options', () => {
    expect(checkValue('abc', field({ options: { minLength: 5 } }))).toMatch(/at least 5/);
    expect(checkValue('abcdef', field({ options: { maxLength: 5 } }))).toMatch(/at most 5/);
    expect(checkValue('<b>abcde</b>', field({ options: { minLength: 5, maxLength: 5 } }))).toBeNull();
  });

  it('prefers options over the root and falls back to the root', () => {
    expect(checkValue('abcdef', field({ options: { maxLength: 10 }, maxLength: 5 }))).toBeNull();
    expect(checkValue('abcdef', field({ options: { output: 'html' }, maxLength: 5 }))).toMatch(/at most 5/);
  });

  it('applies no limit when neither position defines one', () => {
    expect(checkValue('a', field({ options: {} }))).toBeNull();
    expect(checkValue('a'.repeat(200), field({ options: { minLength: null, maxLength: null } }))).toBeNull();
  });

  it('skips minLength on drafts but not maxLength', () => {
    expect(checkValue('abc', field({ minLength: 5 }), { isDraft: true })).toBeNull();
    expect(checkValue('abcdef', field({ maxLength: 5 }), { isDraft: true })).toMatch(/at most 5/);
  });

  it('does not reject empty values on optional fields', () => {
    for (const value of [null, undefined, '', '<b></b>']) {
      expect(checkValue(value, field({ minLength: 5 }))).toBeNull();
    }
  });

  it('rejects empty-looking values on required fields', () => {
    expect(checkValue('<b></b>', field({ required: true }))).toMatch(/empty/);
    for (const value of [null, undefined, '']) {
      expect(checkValue(value, field({ required: true }))).toMatch(/empty/);
      expect(checkValue(value, field({ required: true }), { isDraft: true })).toBeNull();
    }
  });

  it('rejects a raw value over 255 characters even if the visible text is short', () => {
    const long = '<b>a</b>'.repeat(40); // 40 visible characters, 280 stored
    expect(long.length).toBeGreaterThan(255);
    expect(checkValue(long, field({ maxLength: 500 }))).toMatch(/255/);
  });

  it('handles markdown output', () => {
    const md = field({ options: { output: 'markdown' }, maxLength: 5 });
    expect(checkValue('**abcde**', md)).toBeNull();
    expect(checkValue('**abcdef**', md)).toMatch(/at most 5/);
  });

  it('accepts and measures the backslash break of consecutive breaks', () => {
    const md = field({ options: { output: 'markdown' }, maxLength: 4 });
    expect(checkValue('a  \n\\\nc', md)).toBeNull(); // a, 2 breaks, c: 4 visible characters
    expect(checkValue('a  \n\\\nc', field({ options: { output: 'markdown' }, maxLength: 3 }))).toMatch(/at most 3/);
  });

  it('defaults to html and rejects non-strings', () => {
    expect(checkValue('<b>ab</b>', field({ maxLength: 2 }))).toBeNull();
    expect(checkValue(42, field())).toMatch(/string/);
  });
});

describe('validateData', () => {
  const components: Record<string, Record<string, unknown>> = {
    'shared.hero': { title: field({ maxLength: 3 }), other: { type: 'string' } },
    'shared.plain': { name: { type: 'string' } },
  };
  const getComponent = (uid: string) => components[uid];
  const attributes = {
    title: field({ maxLength: 3 }),
    plain: { type: 'string' },
    hero: { type: 'component', component: 'shared.hero' },
    heroes: { type: 'component', component: 'shared.hero', repeatable: true },
    zone: { type: 'dynamiczone', components: ['shared.hero', 'shared.plain'] },
  };

  it('returns no issues for valid data and ignores other attributes', () => {
    expect(validateData({ title: 'abc', plain: 'x'.repeat(300) }, attributes, getComponent)).toEqual([]);
  });

  it('reports top-level fields with path', () => {
    const issues = validateData({ title: '<b>abcd</b>' }, attributes, getComponent);
    expect(issues).toHaveLength(1);
    expect(issues[0].path).toEqual(['title']);
  });

  it('validates single and repeatable components', () => {
    const issues = validateData(
      { hero: { title: 'abcd' }, heroes: [{ title: 'ab' }, { title: 'abcd' }] },
      attributes,
      getComponent
    );
    expect(issues.map((i) => i.path)).toEqual([['hero', 'title'], ['heroes', 1, 'title']]);
  });

  it('validates dynamic zone items and ignores unknown or plain components', () => {
    const issues = validateData(
      {
        zone: [
          { __component: 'shared.plain', name: 'x'.repeat(300) },
          { __component: 'shared.hero', title: 'abcd' },
          { __component: 'shared.unknown', title: 'abcd' },
        ],
      },
      attributes,
      getComponent
    );
    expect(issues.map((i) => i.path)).toEqual([['zone', 1, 'title']]);
  });

  it('validates only keys present in partial updates', () => {
    expect(validateData({ plain: 'x' }, { title: field({ minLength: 5 }) }, getComponent)).toEqual([]);
  });

  it('ignores missing data', () => {
    expect(validateData(undefined, attributes, getComponent)).toEqual([]);
  });
});

describe('hasPluginFields', () => {
  const getComponent = (uid: string) =>
    uid === 'a.with' ? { t: field() } : uid === 'a.without' ? { t: { type: 'string' } } : undefined;

  it('detects fields at top level, in components and in dynamic zones', () => {
    expect(hasPluginFields({ t: field() }, getComponent)).toBe(true);
    expect(hasPluginFields({ c: { type: 'component', component: 'a.with' } }, getComponent)).toBe(true);
    expect(hasPluginFields({ z: { type: 'dynamiczone', components: ['a.without', 'a.with'] } }, getComponent)).toBe(true);
  });

  it('returns false for content types without plugin fields', () => {
    expect(
      hasPluginFields(
        { t: { type: 'string' }, c: { type: 'component', component: 'a.without' }, z: { type: 'dynamiczone', components: ['a.without'] } },
        getComponent
      )
    ).toBe(false);
  });
});

describe('deep components', () => {
  const components: Record<string, Record<string, unknown>> = {
    'a.outer': { mid: { type: 'component', component: 'a.mid', repeatable: true } },
    'a.mid': { zone: { type: 'dynamiczone', components: ['a.leaf'] } },
    'a.leaf': { title: field({ required: true }) },
    'a.loop': { self: { type: 'component', component: 'a.loop' } },
  };
  const get = (uid: string) => components[uid] as never;

  it('finds a plugin field that exists only in depth', () => {
    expect(hasPluginFields({ c: { type: 'component', component: 'a.outer' } }, get)).toBe(true);
  });

  it('terminates on a cyclic schema', () => {
    expect(hasPluginFields({ c: { type: 'component', component: 'a.loop' } }, get)).toBe(false);
  });

  it('validates through component, repeatable component and dynamic zone', () => {
    const data = { c: { mid: [{ zone: [{ __component: 'a.leaf', title: '<img src=x onerror=1>' }] }] } };
    const issues = validateData(data, { c: { type: 'component', component: 'a.outer' } }, get);
    expect(issues).toHaveLength(1);
    expect(issues[0].path).toEqual(['c', 'mid', 0, 'zone', 0, 'title']);
  });

  it('terminates on cyclic data schema', () => {
    const data = { c: { self: { self: { self: {} } } } };
    expect(validateData(data, { c: { type: 'component', component: 'a.loop' } }, get)).toEqual([]);
  });
});

describe('markup whitelist', () => {
  const md = field({ options: { output: 'markdown' } });

  it.each([
    '<img src=x onerror=alert(1)>',
    '<script>alert(1)</script>',
    '<a href="https://x.test">x</a>',
    '<b onclick="alert(1)">x</b>',
    '<b/onclick=alert(1)>x</b>',
    '<br class="x">',
    '</br>',
    '<!-- c -->',
    '<![CDATA[x]]>',
    'x <img',
    '<svg/onload=alert(1)>',
    '<iframe src=x>',
    '<br/ x>',
    '<?php x',
  ])('rejects %j in html and markdown', (value) => {
    expect(checkValue(value, field())).toMatch(/not allowed/);
    expect(checkValue(value, md)).toMatch(/not allowed/);
  });

  it('accepts every allowed tag, any case, with entities as text', () => {
    for (const value of [
      '<b>a</b>', '<strong>a</strong>', '<i>a</i>', '<em>a</em>', '<u>a</u>', 'a<br>b', 'a<br/>b', 'a<br />b',
      '<B>a</B>', '<BR>', '<b><i><u>a</u></i></b>', '&lt;img src=x onerror=alert(1)&gt;', 'a &amp; b &lt; c',
    ]) {
      expect(checkValue(value, field())).toBeNull();
    }
    expect(checkValue('**a** <u>b</u> &lt;x&gt;&lt;img&gt;', md)).toBeNull();
  });

  it('rejects the tags of a disabled format and accepts the others', () => {
    expect(checkValue('<b>a</b>', field({ options: { enableBold: false } }))).toMatch(/not allowed/);
    expect(checkValue('<strong>a</strong>', field({ options: { enableBold: false } }))).toMatch(/not allowed/);
    expect(checkValue('<em>a</em>', field({ options: { enableItalic: false } }))).toMatch(/not allowed/);
    expect(checkValue('<u>a</u>', field({ options: { enableUnderline: false } }))).toMatch(/not allowed/);
    expect(checkValue('a<br>b', field({ options: { allowLineBreaks: false } }))).toMatch(/not allowed/);
    expect(checkValue('<i>a</i><u>b</u>', field({ options: { enableBold: false } }))).toBeNull();
  });

  it('applies to drafts and to nested fields', () => {
    expect(checkValue('<img src=x>', field(), { isDraft: true })).toMatch(/not allowed/);
    const issues = validateData(
      { blocks: [{ t: 'ok' }, { t: '<script>' }] },
      { blocks: { type: 'component', component: 'c.c', repeatable: true } },
      () => ({ t: field() })
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].path).toEqual(['blocks', 1, 't']);
  });
});

describe('markup rules (text "<", balanced tags, markdown links, length)', () => {
  const md = field({ options: { output: 'markdown' } });

  it('accepts a "<" that does not open a tag', () => {
    for (const value of ['a < b', '<>', '3<4', 'a <= b', '< b>', '1 <\n2']) {
      expect(checkValue(value, field())).toBeNull();
      expect(checkValue(value, md)).toBeNull();
    }
  });

  it('still rejects a "<" followed by a letter, "/", "!" or "?"', () => {
    for (const value of ['x <img', '<!--', '</br>', '<?xml', '<a', 'a </ b']) {
      expect(checkValue(value, field())).toMatch(/not allowed/);
    }
  });

  it('rejects unbalanced or crossed allowed tags', () => {
    for (const value of ['<b>x', '</u>', 'x</b>', '<b><i>x</b></i>', '<b>x</strong>', '<u><u>x</u>']) {
      expect(checkValue(value, field())).toMatch(/not allowed/);
    }
    expect(checkValue('**a** <u>b', md)).toMatch(/not allowed/);
  });

  it('accepts balanced, nested and repeated tags, with <br> inside', () => {
    for (const value of ['<b>a</b><b>b</b>', '<b><i>x<br>y</i></b>', '<b><b>x</b></b>', 'a<br>b<br/>c']) {
      expect(checkValue(value, field())).toBeNull();
    }
  });

  it('rejects unescaped [, ] and backtick in markdown only', () => {
    for (const value of ['T ![a](x"onerror="alert(1))', '[a](javascript:alert(1))', 'a `code`', 'a]']) {
      expect(checkValue(value, md)).toMatch(/not allowed/);
      expect(checkValue(value, field())).toBeNull();
    }
  });

  it('accepts escaped [, ] and backtick in markdown', () => {
    expect(checkValue('a \\[b\\] \\`c\\` \\\\', md)).toBeNull();
    expect(checkValue('a \\\\[b', md)).toMatch(/not allowed/);
  });

  it('does not let a backslash hide a tag in markdown', () => {
    for (const value of ['\\<img src=x onerror=alert(1)>', '\\\\<img src=x>', 'a \\<script>', '\\</b>']) {
      expect(checkValue(value, md)).toMatch(/not allowed/);
    }
    // A backslash right before `<` is rejected even when the tags are balanced (CommonMark renders them unbalanced).
    for (const value of ['\\<b>x</b>', '<b>x\\</b>']) {
      expect(checkValue(value, md)).toMatch(/not allowed/);
    }
    // What the editor writes for a literal backslash followed by "<" stays valid.
    expect(checkValue('a \\\\&lt;b', md)).toBeNull();
    expect(checkValue('a \\* b', md)).toBeNull();
  });

  it('counts the raw length in code points', () => {
    expect(checkValue('😀'.repeat(255), field())).toBeNull();
    expect(checkValue('😀'.repeat(256), field())).toMatch(/256 characters/);
  });

  it('decodes named entities for the visible length', () => {
    expect(checkValue('caff&egrave;', field({ maxLength: 5 }))).toBeNull();
    expect(checkValue('caff&egrave;', field({ maxLength: 4 }))).toMatch(/currently 5/);
    expect(checkValue('a&hellip;&frac12;&amp;', field({ maxLength: 4 }))).toBeNull();
  });
});
