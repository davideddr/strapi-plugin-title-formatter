import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { hasPluginFields, isPluginField, validateData } from './utils/validate';
import type { FieldIssue } from './utils/validate';

const WRITE_ACTIONS = ['create', 'update', 'clone'];

// shortcut: populate unrolls cyclic component schemas up to this depth, deeper drafts are not loaded on publish; raise if a real schema needs more
const MAX_POPULATE_DEPTH = 8;

type Attributes = Parameters<typeof hasPluginFields>[0];

interface Context {
  action: string;
  uid: string;
  params: Record<string, unknown>;
  contentType: { attributes: Attributes; options?: { draftAndPublish?: boolean } };
}

/** Document service middleware: validates the plugin fields on create, update and publish. */
export const createDocumentValidation = (strapi: Core.Strapi) => {
  const getComponentAttributes = (uid: string) => strapi.components[uid as keyof typeof strapi.components]?.attributes;
  // Content type uid -> has plugin fields. Schemas do not change at runtime: computed once, lazily.
  const hasFields = new Map<string, boolean>();

  const throwIfInvalid = (issues: FieldIssue[]) => {
    if (issues.length === 0) return;
    throw new errors.ValidationError(issues.map((issue) => issue.message).join('; '), {
      errors: issues.map(({ path, message }) => ({ path, message, name: 'ValidationError' })),
    });
  };

  // Populate of the components and dynamic zones that lead to a plugin field, at any depth.
  // Branches without plugin fields are skipped; a cyclic schema is unrolled up to MAX_POPULATE_DEPTH.
  const buildPopulate = (attributes: Attributes, depth = 0): Record<string, unknown> => {
    const populate: Record<string, unknown> = {};
    if (depth >= MAX_POPULATE_DEPTH) return populate;

    const forComponent = (uid: string | undefined) => {
      const componentAttributes = uid ? getComponentAttributes(uid) : undefined;
      if (!componentAttributes) return undefined;
      const nested = buildPopulate(componentAttributes, depth + 1);
      const relevant = Object.keys(nested).length > 0 || Object.values(componentAttributes).some(isPluginField);
      return relevant ? nested : undefined;
    };

    for (const [name, attribute] of Object.entries(attributes)) {
      if (attribute?.type === 'component') {
        const nested = forComponent(attribute.component);
        if (nested) populate[name] = Object.keys(nested).length > 0 ? { populate: nested } : true;
      } else if (attribute?.type === 'dynamiczone') {
        const on: Record<string, unknown> = {};
        for (const uid of attribute.components ?? []) {
          const nested = forComponent(uid);
          if (nested) on[uid] = Object.keys(nested).length > 0 ? { populate: nested } : {};
        }
        if (Object.keys(on).length > 0) populate[name] = { on };
      }
    }
    return populate;
  };

  /** Loads the current drafts of the document, with the components that hold plugin fields. */
  const loadDrafts = async (ctx: Context): Promise<unknown[]> => {
    const { documentId, locale } = ctx.params as { documentId?: string; locale?: string | string[] };
    if (!documentId) return [];

    const locales = Array.isArray(locale) ? locale : undefined;
    const drafts = await strapi.documents(ctx.uid as never).findMany({
      filters: { documentId, ...(locales ? { locale: { $in: locales } } : {}) },
      locale: locales ? '*' : locale,
      status: 'draft',
      populate: buildPopulate(ctx.contentType.attributes),
    } as never);
    return drafts as unknown[];
  };

  /** The publish params carry no data: the drafts about to be published are loaded and validated. */
  const validatePublish = async (ctx: Context) => {
    for (const draft of await loadDrafts(ctx)) {
      throwIfInvalid(validateData(draft, ctx.contentType.attributes, getComponentAttributes, { isDraft: false }));
    }
  };

  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

  const sameId = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    a.id !== undefined && a.id !== null && String(a.id) === String(b.id);

  /**
   * One component sent in `data`. With an `id` that matches the stored component, Strapi updates only the sent
   * columns (`updateComponent`), so the stored component is merged with the sent one, at any depth.
   * Without an `id` it is a new component and is validated as sent; an `id` that is not stored in this
   * document is rejected by Strapi itself ("not related to the entity"), so it is validated as sent too.
   */
  const mergeComponent = (sent: unknown, stored: unknown, attributes: Attributes | undefined): unknown =>
    attributes && isObject(sent) && isObject(stored) && sameId(sent, stored) ? mergeEntry(stored, sent, attributes) : sent;

  /** Stored draft + `data` the way Strapi would store them: top-level fields replaced, components merged by `id`. */
  const mergeEntry = (stored: Record<string, unknown>, patch: Record<string, unknown>, attributes: Attributes): Record<string, unknown> => {
    const merged: Record<string, unknown> = { ...stored, ...patch };

    /** The stored list indexed once by key (first one wins, like `find`), so the merge is linear. */
    const indexStored = (name: string, keyOf: (candidate: Record<string, unknown>) => string): Map<string, Record<string, unknown>> => {
      const index = new Map<string, Record<string, unknown>>();
      const list = stored[name];
      if (Array.isArray(list)) {
        for (const candidate of list) {
          if (!isObject(candidate)) continue;
          const key = keyOf(candidate);
          if (!index.has(key)) index.set(key, candidate);
        }
      }
      return index;
    };
    const hasId = (item: Record<string, unknown>) => item.id !== undefined && item.id !== null;

    for (const [name, attribute] of Object.entries(attributes)) {
      const sent = patch[name];
      if (!(name in patch) || sent === null || sent === undefined) continue;

      if (attribute?.type === 'component') {
        const componentAttributes = attribute.component ? getComponentAttributes(attribute.component) : undefined;
        if (attribute.repeatable && Array.isArray(sent)) {
          const index = indexStored(name, (candidate) => String(candidate.id));
          merged[name] = sent.map((item) => mergeComponent(item, isObject(item) && hasId(item) ? index.get(String(item.id)) : undefined, componentAttributes));
        } else if (!attribute.repeatable) {
          merged[name] = mergeComponent(sent, stored[name], componentAttributes);
        }
      } else if (attribute?.type === 'dynamiczone' && Array.isArray(sent)) {
        // In a dynamic zone the element is told apart by `__component` and `id`.
        const index = indexStored(name, (candidate) => `${String(candidate.__component)}:${String(candidate.id)}`);
        merged[name] = sent.map((item) => {
          if (!isObject(item)) return item;
          const previous = hasId(item) ? index.get(`${String(item.__component)}:${String(item.id)}`) : undefined;
          return mergeComponent(item, previous, getComponentAttributes(String(item.__component)));
        });
      }
    }
    return merged;
  };

  /**
   * Update with `status: 'published'`: Strapi saves the draft and then publishes it through an internal call
   * that skips this middleware, so the whole draft is published, not only `data`. The stored draft
   * is merged with `data` as Strapi does (a component sent with the `id` of the stored one is merged
   * column by column, one sent without `id` is new) and the result is validated.
   */
  const validateUpdateAndPublish = async (ctx: Context, data: unknown) => {
    const patch = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
    const drafts = await loadDrafts(ctx);
    const merged = drafts.length > 0 ? drafts.map((draft) => mergeEntry(draft as Record<string, unknown>, patch, ctx.contentType.attributes)) : [patch];
    for (const entry of merged) {
      throwIfInvalid(validateData(entry, ctx.contentType.attributes, getComponentAttributes, { isDraft: false }));
    }
  };

  return async (ctx: Context, next: () => Promise<unknown>) => {
    const isWrite = WRITE_ACTIONS.includes(ctx.action);
    if (!isWrite && ctx.action !== 'publish') return next();

    let enabled = hasFields.get(ctx.uid);
    if (enabled === undefined) {
      enabled = hasPluginFields(ctx.contentType.attributes, getComponentAttributes);
      hasFields.set(ctx.uid, enabled);
    }
    if (!enabled) return next();

    if (isWrite) {
      const params = ctx.params as { data?: unknown; status?: string };
      const draftAndPublish = Boolean(ctx.contentType.options?.draftAndPublish);
      const publishing = draftAndPublish && params.status === 'published';
      if (ctx.action === 'update' && publishing) {
        await validateUpdateAndPublish(ctx, params.data);
      } else {
        // Clone: `data` overrides the copied fields; the source was validated when it was saved and the copy is a draft.
        const isDraft = draftAndPublish && !publishing;
        throwIfInvalid(validateData(params.data, ctx.contentType.attributes, getComponentAttributes, { isDraft }));
      }
    } else if (ctx.contentType.options?.draftAndPublish) {
      await validatePublish(ctx);
    }
    return next();
  };
};
