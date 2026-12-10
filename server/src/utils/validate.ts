import { FIELD_UID, MAX_RAW_LENGTH, findDisallowedMarkup, getVisibleLength } from '../../../shared';
import type { OutputFormat } from '../../../shared';

/** Minimal view of a Strapi schema attribute: only the properties read here. */
interface Attribute {
  type?: string;
  customField?: string;
  component?: string;
  components?: string[];
  repeatable?: boolean;
  required?: boolean;
  options?: object;
  minLength?: number;
  maxLength?: number;
}
type Attributes = Record<string, Attribute>;
type GetComponentAttributes = (uid: string) => Attributes | undefined;

export interface FieldIssue {
  /** Path of the invalid field inside the submitted data, e.g. ['blocks', 0, 'title']. */
  path: (string | number)[];
  message: string;
}

export interface ValidateOptions {
  /** Draft writes skip `minLength` and `required`, like the native validation does. */
  isDraft?: boolean;
}

export const isPluginField = (attribute: Attribute | undefined): boolean => attribute?.customField === FIELD_UID;

/**
 * Custom field settings declared as `options.*` are saved by the Content-Type Builder under `options`.
 * The root position is kept as a fallback (hand-written schema.json, native attribute settings).
 */
const readLimit = (attribute: Attribute, key: 'minLength' | 'maxLength'): number | undefined => {
  const fromOptions = (attribute.options as Record<string, unknown> | undefined)?.[key];
  const value: unknown = Number.isInteger(fromOptions) ? fromOptions : attribute[key];
  return Number.isInteger(value) ? (value as number) : undefined;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * True when the attributes (or the components they use, at any depth) contain a plugin field.
 * Component schemas can reference each other in a cycle: every component uid is visited once.
 */
export const hasPluginFields = (
  attributes: Attributes,
  getComponentAttributes: GetComponentAttributes,
  visited: Set<string> = new Set()
): boolean => {
  const componentHasField = (uid: string | undefined) => {
    if (!uid || visited.has(uid)) return false;
    visited.add(uid);
    return hasPluginFields(getComponentAttributes(uid) ?? {}, getComponentAttributes, visited);
  };

  return Object.values(attributes).some((attribute) => {
    if (isPluginField(attribute)) return true;
    if (attribute?.type === 'component') return componentHasField(attribute.component);
    if (attribute?.type === 'dynamiczone') return (attribute.components ?? []).some(componentHasField);
    return false;
  });
};

/** Checks one stored value against the attribute settings. Returns an error message or null. */
export const checkValue = (value: unknown, attribute: Attribute, { isDraft = false }: ValidateOptions = {}): string | null => {
  if (value === null || value === undefined || value === '') {
    return !isDraft && attribute.required ? 'must not be empty' : null;
  }
  if (typeof value !== 'string') return 'must be a string';

  const rawLength = [...value].length;
  if (rawLength > MAX_RAW_LENGTH) {
    return `the stored value (text and formatting) is ${rawLength} characters long, the maximum is ${MAX_RAW_LENGTH}`;
  }

  const options = (attribute.options ?? {}) as Record<string, unknown>;
  const output: OutputFormat = options.output === 'markdown' ? 'markdown' : 'html';

  // Not sanitized, only rejected: the editor escapes `<`, so any other markup comes from outside the editor.
  const markup = findDisallowedMarkup(value, {
    bold: options.enableBold !== false,
    italic: options.enableItalic !== false,
    underline: options.enableUnderline !== false,
    lineBreaks: options.allowLineBreaks !== false,
  }, output);
  if (markup) {
    return `contains markup that is not allowed (${JSON.stringify(markup)}): only <b>, <strong>, <i>, <em>, <u> and <br> without attributes are accepted and must be balanced, write other "<" as &lt;${output === 'markdown' ? ' and escape [, ] and backtick with a backslash' : ''}`;
  }

  const length = getVisibleLength(value, output);
  const minLength = readLimit(attribute, 'minLength');
  const maxLength = readLimit(attribute, 'maxLength');
  const { required } = attribute;

  if (!isDraft && length === 0 && required) return 'must not be empty';
  // A value without visible text (e.g. only tags) counts as empty: not rejected on optional fields.
  if (length === 0 && !required) return null;
  if (!isDraft && minLength !== undefined && length < minLength) {
    return `must be at least ${minLength} visible characters long (currently ${length})`;
  }
  if (maxLength !== undefined && length > maxLength) {
    return `must be at most ${maxLength} visible characters long (currently ${length})`;
  }
  return null;
};

/**
 * Validates the plugin fields of one entry, then descends into its components (single and repeatable)
 * and dynamic zones. The recursion follows the submitted data, which is finite, so a cyclic schema
 * cannot make it loop.
 */
const validateEntry = (
  entry: unknown,
  attributes: Attributes,
  getComponentAttributes: GetComponentAttributes,
  basePath: (string | number)[],
  options: ValidateOptions,
  issues: FieldIssue[]
) => {
  if (!isObject(entry)) return;

  for (const [name, attribute] of Object.entries(attributes)) {
    if (!(name in entry)) continue;
    const value = entry[name];

    if (isPluginField(attribute)) {
      const message = checkValue(value, attribute, options);
      if (message) issues.push({ path: [...basePath, name], message: `${name} ${message}` });
    } else if (attribute?.type === 'component' && value !== null && value !== undefined) {
      const componentAttributes = getComponentAttributes(attribute.component);
      if (!componentAttributes) continue;
      if (attribute.repeatable && Array.isArray(value)) {
        value.forEach((item, index) =>
          validateEntry(item, componentAttributes, getComponentAttributes, [...basePath, name, index], options, issues)
        );
      } else {
        validateEntry(value, componentAttributes, getComponentAttributes, [...basePath, name], options, issues);
      }
    } else if (attribute?.type === 'dynamiczone' && Array.isArray(value)) {
      value.forEach((item, index) => {
        const componentAttributes = isObject(item) ? getComponentAttributes(String(item.__component)) : undefined;
        if (componentAttributes) {
          validateEntry(item, componentAttributes, getComponentAttributes, [...basePath, name, index], options, issues);
        }
      });
    }
  }
};

/** Validates the plugin fields in `data`: top level, components and dynamic zones at any depth. */
export const validateData = (
  data: unknown,
  attributes: Attributes,
  getComponentAttributes: GetComponentAttributes,
  options: ValidateOptions = {}
): FieldIssue[] => {
  const issues: FieldIssue[] = [];
  validateEntry(data, attributes, getComponentAttributes, [], options, issues);
  return issues;
};
