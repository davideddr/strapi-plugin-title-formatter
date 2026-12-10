import { describe, expect, it, vi } from 'vitest';
import { errors } from '@strapi/utils';
import { FIELD_UID } from '../../../shared';
import { createDocumentValidation } from '../document-validation';

const field = (extra: Record<string, unknown> = {}) => ({ type: 'string', customField: FIELD_UID, ...extra });

const setup = (drafts: unknown[], attributes: Record<string, unknown>, draftAndPublish = true) => {
  const findMany = vi.fn().mockResolvedValue(drafts);
  const strapi = { components: {}, documents: vi.fn(() => ({ findMany })) };
  const middleware = createDocumentValidation(strapi as never);
  const next = vi.fn().mockResolvedValue('ok');
  const publish = (params: Record<string, unknown> = { documentId: 'doc1' }) =>
    middleware(
      { action: 'publish', uid: 'api::a.a', params, contentType: { attributes: attributes as never, options: { draftAndPublish } } },
      next
    );
  return { findMany, next, publish, strapi };
};

describe('publish validation', () => {
  const attributes = { title: field({ options: { minLength: 3, maxLength: 5 } }) };

  it('lets a valid draft through', async () => {
    const { publish, next, findMany } = setup([{ title: '<b>abcd</b>' }], attributes);
    await expect(publish()).resolves.toBe('ok');
    expect(next).toHaveBeenCalledOnce();
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ status: 'draft', filters: { documentId: 'doc1' } }));
  });

  it('rejects a draft under minLength with the field path', async () => {
    const { publish, next } = setup([{ title: 'ab' }], attributes);
    const error = (await publish().catch((e: unknown) => e)) as errors.ValidationError;
    expect(error).toBeInstanceOf(errors.ValidationError);
    expect((error.details as { errors: { path: unknown }[] }).errors[0].path).toEqual(['title']);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a draft over maxLength', async () => {
    const { publish } = setup([{ title: 'abcdef' }], attributes);
    await expect(publish()).rejects.toThrow(/at most 5/);
  });

  it('rejects an empty required field', async () => {
    const { publish } = setup([{ title: null }], { title: field({ required: true }) });
    await expect(publish()).rejects.toThrow(/must not be empty/);
  });

  it('rejects a required field with only markup', async () => {
    const { publish } = setup([{ title: '<b></b>' }], { title: field({ required: true }) });
    await expect(publish()).rejects.toThrow(/must not be empty/);
  });

  it('allows an empty optional field', async () => {
    const { publish } = setup([{ title: null }], attributes);
    await expect(publish()).resolves.toBe('ok');
  });

  it('validates fields inside components, populating them', async () => {
    const findMany = vi.fn().mockResolvedValue([{ block: { t: '' } }]);
    const strapi = {
      components: { 'x.y': { attributes: { t: field({ required: true }) } } },
      documents: vi.fn(() => ({ findMany })),
    };
    const middleware = createDocumentValidation(strapi as never);
    const ctx = {
      action: 'publish',
      uid: 'api::a.a',
      params: { documentId: 'd' },
      contentType: { attributes: { block: { type: 'component', component: 'x.y' } }, options: { draftAndPublish: true } },
    };
    const error = (await middleware(ctx as never, vi.fn()).catch((e: unknown) => e)) as errors.ValidationError;
    expect((error.details as { errors: { path: unknown }[] }).errors[0].path).toEqual(['block', 't']);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ populate: { block: true } }));
  });

  it('validates every locale and stops on the first invalid one', async () => {
    const { publish, findMany } = setup([{ title: 'abc' }, { title: 'a' }], attributes);
    await expect(publish({ documentId: 'd', locale: '*' })).rejects.toThrow(/at least 3/);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ locale: '*' }));
  });

  it('filters the requested locales', async () => {
    const { publish, findMany } = setup([{ title: 'abc' }], attributes);
    await publish({ documentId: 'd', locale: ['it', 'en'] });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ locale: '*', filters: { documentId: 'd', locale: { $in: ['it', 'en'] } } })
    );
  });

  it('passes the single locale through', async () => {
    const { publish, findMany } = setup([{ title: 'abc' }], attributes);
    await publish({ documentId: 'd', locale: 'it' });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ locale: 'it' }));
  });

  it('makes no query without plugin fields or without draft and publish', async () => {
    const plain = setup([], { name: { type: 'string' } });
    await plain.publish();
    const noDnp = setup([], attributes, false);
    await noDnp.publish();
    expect(plain.findMany).not.toHaveBeenCalled();
    expect(noDnp.findMany).not.toHaveBeenCalled();
    expect(plain.next).toHaveBeenCalledOnce();
    expect(noDnp.next).toHaveBeenCalledOnce();
  });
});

describe('write validation', () => {
  const attributes = { title: field({ options: { minLength: 3 } }) };
  const run = (action: string, params: Record<string, unknown>) => {
    const { strapi } = setup([], attributes);
    return createDocumentValidation(strapi as never)(
      { action, uid: 'api::a.a', params, contentType: { attributes: attributes as never, options: { draftAndPublish: true } } },
      vi.fn().mockResolvedValue('ok')
    );
  };

  it('applies full rules on create and update with status published', async () => {
    await expect(run('create', { data: { title: 'ab' }, status: 'published' })).rejects.toThrow(/at least 3/);
    await expect(run('update', { data: { title: 'ab' }, status: 'published' })).rejects.toThrow(/at least 3/);
  });

  it('skips minLength on draft writes', async () => {
    await expect(run('create', { data: { title: 'ab' } })).resolves.toBe('ok');
  });
});

describe('markup validation in the middleware', () => {
  const attributes = { title: field() };
  const run = (action: string, params: Record<string, unknown>) => {
    const { next } = setup([], attributes);
    const middleware = createDocumentValidation({ components: {}, documents: vi.fn() } as never);
    return middleware({ action, uid: 'api::a.a', params, contentType: { attributes: attributes as never, options: { draftAndPublish: true } } }, next);
  };

  it.each(['create', 'update'])('rejects disallowed markup on %s', async (action) => {
    await expect(run(action, { data: { title: '<img src=x onerror=alert(1)>' } })).rejects.toBeInstanceOf(errors.ValidationError);
    await expect(run(action, { data: { title: '<b>ok</b>' } })).resolves.toBe('ok');
  });

  it('rejects a draft with disallowed markup on publish', async () => {
    const { publish } = setup([{ title: '<script>alert(1)</script>' }], attributes);
    await expect(publish()).rejects.toThrow(/not allowed/);
  });
});

describe('update with status published', () => {
  const attributes = { title: field({ options: { minLength: 3 } }), other: { type: 'string' } };
  const run = (drafts: unknown[], params: Record<string, unknown>) => {
    const { strapi, next, findMany } = setup(drafts, attributes);
    const middleware = createDocumentValidation(strapi as never);
    const result = middleware(
      { action: 'update', uid: 'api::a.a', params, contentType: { attributes: attributes as never, options: { draftAndPublish: true } } },
      next
    );
    return { result, next, findMany };
  };

  it('rejects a partial update that would publish an invalid stored draft', async () => {
    const { result, next, findMany } = run([{ title: 'ab', other: 'y' }], {
      documentId: 'd',
      data: { other: 'x' },
      status: 'published',
    });
    await expect(result).rejects.toThrow(/at least 3/);
    expect(next).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ status: 'draft' }));
  });

  it('lets the data fix the stored draft', async () => {
    const { result } = run([{ title: 'ab' }], { documentId: 'd', data: { title: 'abcd' }, status: 'published' });
    await expect(result).resolves.toBe('ok');
  });

  it('does not load the draft for a draft update', async () => {
    const { result, findMany } = run([{ title: 'ab' }], { documentId: 'd', data: { other: 'x' } });
    await expect(result).resolves.toBe('ok');
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('clone validation', () => {
  const attributes = { title: field({ options: { minLength: 3 } }) };
  const run = (data: unknown) => {
    const { strapi, next } = setup([], attributes);
    return createDocumentValidation(strapi as never)(
      { action: 'clone', uid: 'api::a.a', params: { documentId: 'd', data }, contentType: { attributes: attributes as never, options: { draftAndPublish: true } } },
      next
    );
  };

  it('rejects disallowed markup in the overriding data', async () => {
    await expect(run({ title: '<img src=x onerror=alert(1)>' })).rejects.toBeInstanceOf(errors.ValidationError);
  });

  it('applies draft rules to the copy', async () => {
    await expect(run({ title: 'ab' })).resolves.toBe('ok');
  });
});

describe('nested components', () => {
  const components = {
    'x.outer': { attributes: { inner: { type: 'component', component: 'x.inner', repeatable: true } } },
    'x.inner': { attributes: { title: field({ required: true }) } },
  };
  const attributes = { section: { type: 'component', component: 'x.outer' }, zone: { type: 'dynamiczone', components: ['x.outer'] } };
  const build = (drafts: unknown[]) => {
    const findMany = vi.fn().mockResolvedValue(drafts);
    const strapi = { components, documents: vi.fn(() => ({ findMany })) };
    const middleware = createDocumentValidation(strapi as never);
    const call = (action: string, params: Record<string, unknown>) =>
      middleware({ action, uid: 'api::a.a', params, contentType: { attributes: attributes as never, options: { draftAndPublish: true } } }, vi.fn());
    return { call, findMany };
  };

  it('validates a field that exists only two levels deep', async () => {
    const { call } = build([]);
    const error = (await call('create', { data: { section: { inner: [{ title: 'ok' }, { title: '<img src=x onerror=alert(1)>' }] } } }).catch(
      (e: unknown) => e
    )) as errors.ValidationError;
    expect((error.details as { errors: { path: unknown }[] }).errors[0].path).toEqual(['section', 'inner', 1, 'title']);
  });

  it('validates a nested component inside a dynamic zone', async () => {
    const { call } = build([]);
    await expect(
      call('update', { documentId: 'd', data: { zone: [{ __component: 'x.outer', inner: [{ title: '<script>' }] }] } })
    ).rejects.toThrow(/not allowed/);
  });

  it('populates the nested components on publish and validates them', async () => {
    const { call, findMany } = build([{ section: { inner: [{ title: '' }] } }]);
    await expect(call('publish', { documentId: 'd' })).rejects.toThrow(/must not be empty/);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        populate: {
          section: { populate: { inner: true } },
          zone: { on: { 'x.outer': { populate: { inner: true } } } },
        },
      })
    );
  });

  it('validates the merged nested draft on update with status published', async () => {
    const { call } = build([{ section: { inner: [{ title: '' }] }, other: 1 }]);
    await expect(call('update', { documentId: 'd', data: { other: 2 }, status: 'published' })).rejects.toThrow(/must not be empty/);
  });

  it('does not loop on a cyclic component schema', async () => {
    const cyclic = {
      'x.a': { attributes: { b: { type: 'component', component: 'x.b' }, title: field() } },
      'x.b': { attributes: { a: { type: 'component', component: 'x.a' } } },
    };
    const findMany = vi.fn().mockResolvedValue([]);
    const middleware = createDocumentValidation({ components: cyclic, documents: vi.fn(() => ({ findMany })) } as never);
    const ctx = {
      action: 'publish',
      uid: 'api::a.a',
      params: { documentId: 'd' },
      contentType: { attributes: { root: { type: 'component', component: 'x.a' } } as never, options: { draftAndPublish: true } },
    };
    await expect(middleware(ctx, vi.fn().mockResolvedValue('ok'))).resolves.toBe('ok');
    expect(findMany).toHaveBeenCalledOnce();
  });
});

describe('update with status published: components merged by id, like Strapi', () => {
  const components = {
    'x.sec': {
      attributes: { title: field({ options: { minLength: 3 } }), other: { type: 'string' }, deep: { type: 'component', component: 'x.leaf' } },
    },
    'x.leaf': { attributes: { label: field({ options: { minLength: 3 } }), n: { type: 'string' } } },
  };
  const attributes = {
    section: { type: 'component', component: 'x.sec' },
    items: { type: 'component', component: 'x.sec', repeatable: true },
    zone: { type: 'dynamiczone', components: ['x.sec', 'x.leaf'] },
  };
  const run = (draft: unknown, data: unknown) => {
    const findMany = vi.fn().mockResolvedValue([draft]);
    const middleware = createDocumentValidation({ components, documents: vi.fn(() => ({ findMany })) } as never);
    const next = vi.fn().mockResolvedValue('ok');
    const result = middleware(
      {
        action: 'update',
        uid: 'api::a.a',
        params: { documentId: 'd', data, status: 'published' },
        contentType: { attributes: attributes as never, options: { draftAndPublish: true } },
      },
      next
    );
    return { result, next };
  };
  const pathOf = async (result: Promise<unknown>) =>
    ((await result.catch((e: unknown) => e)) as errors.ValidationError & { details: { errors: { path: unknown }[] } }).details.errors[0].path;

  it('validates the stored title of a single component sent with its id and other columns only', async () => {
    const { result, next } = run({ section: { id: 5, title: 'ab', other: 'o' } }, { section: { id: 5, other: 'x' } });
    expect(await pathOf(result)).toEqual(['section', 'title']);
    expect(next).not.toHaveBeenCalled();
  });

  it('lets the sent columns fix the stored ones', async () => {
    const { result } = run({ section: { id: 5, title: 'ab' } }, { section: { id: 5, title: 'abcd' } });
    await expect(result).resolves.toBe('ok');
  });

  it('accepts a valid stored component sent with other columns only', async () => {
    const { result } = run({ section: { id: 5, title: 'abcd' } }, { section: { id: '5', other: 'x' } });
    await expect(result).resolves.toBe('ok');
  });

  it('merges recursively into sub-components', async () => {
    const draft = { section: { id: 5, title: 'abcd', deep: { id: 9, label: 'ab' } } };
    const { result } = run(draft, { section: { id: 5, other: 'x', deep: { id: 9, n: '1' } } });
    expect(await pathOf(result)).toEqual(['section', 'deep', 'label']);
  });

  it('keeps the stored sub-component when the data does not send it', async () => {
    const draft = { section: { id: 5, title: 'abcd', deep: { id: 9, label: 'ab' } } };
    const { result } = run(draft, { section: { id: 5, other: 'x' } });
    expect(await pathOf(result)).toEqual(['section', 'deep', 'label']);
  });

  it('merges each repeatable element with the stored one with the same id', async () => {
    const draft = { items: [{ id: 1, title: 'abcd' }, { id: 2, title: 'ab' }] };
    const { result } = run(draft, { items: [{ id: 1, other: 'x' }, { id: 2, other: 'y' }] });
    expect(await pathOf(result)).toEqual(['items', 1, 'title']);
  });

  it('validates a repeatable element without id as sent (new)', async () => {
    const draft = { items: [{ id: 1, title: 'ab' }] };
    // The stored element is dropped by Strapi (not sent): only the new one counts.
    const { result } = run(draft, { items: [{ other: 'x' }] });
    await expect(result).resolves.toBe('ok');
    const bad = run(draft, { items: [{ title: 'ab' }] });
    expect(await pathOf(bad.result)).toEqual(['items', 0, 'title']);
  });

  it('merges a dynamic zone element only with the same __component and id', async () => {
    const draft = { zone: [{ __component: 'x.sec', id: 3, title: 'ab' }, { __component: 'x.leaf', id: 3, label: 'abcd' }] };
    const partial = run(draft, { zone: [{ __component: 'x.sec', id: 3, other: 'x' }] });
    expect(await pathOf(partial.result)).toEqual(['zone', 0, 'title']);
    // Same id, other component type: not the stored x.sec element, validated as sent.
    const otherType = run(draft, { zone: [{ __component: 'x.leaf', id: 3, n: '1' }] });
    await expect(otherType.result).resolves.toBe('ok');
    const added = run(draft, { zone: [{ __component: 'x.sec', other: 'x' }] });
    await expect(added.result).resolves.toBe('ok');
  });

  it('validates a component with an id that is not stored as sent', async () => {
    const { result } = run({ section: { id: 5, title: 'ab' } }, { section: { id: 6, other: 'x' } });
    await expect(result).resolves.toBe('ok');
  });

  it('lets a null component through', async () => {
    const { result } = run({ section: { id: 5, title: 'ab' } }, { section: null });
    await expect(result).resolves.toBe('ok');
  });

  it('accepts an empty repeatable or dynamic zone over an invalid stored draft', async () => {
    const draft = { items: [{ id: 1, title: 'ab' }], zone: [{ __component: 'x.sec', id: 3, title: 'ab' }] };
    const { result } = run(draft, { items: [], zone: [] });
    await expect(result).resolves.toBe('ok');
  });

  it('merges 20k stored and 20k sent elements in linear time', async () => {
    const N = 20000;
    const items = Array.from({ length: N }, (_, i) => ({ id: i + 1, title: 'abcd' }));
    const zone = Array.from({ length: N }, (_, i) => ({ __component: 'x.sec', id: i + 1, title: 'abcd' }));
    const start = performance.now();
    const { result } = run(
      { items, zone },
      { items: items.map(({ id }) => ({ id, other: 'x' })), zone: zone.map(({ id, __component }) => ({ id, __component, other: 'x' })) }
    );
    await expect(result).resolves.toBe('ok');
    expect(performance.now() - start).toBeLessThan(500);
  });
});
