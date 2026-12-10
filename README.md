# Strapi plugin title formatter

This plugin adds a **Title Formatter** custom field to Strapi v5: a small rich-text input for titles with **bold**, *italic* and <u>underline</u> styles, optional line breaks and a preview of the stored output (HTML or Markdown).

The project is forked from [@SKLINET/strapi-plugin-bold-title-editor](https://github.com/SKLINET/strapi-plugin-bold-title-editor)

## Features
* **Output options:** store the value as HTML or Markdown.
* **Formats:** bold, italic, underline, each one can be enabled or disabled per field.
* **Line breaks:** optional, can be disabled per field.
* **Actions:** toolbar with active state, preview of the code output, clear formatting.
* **Accessible editor** (WCAG 2.1 AA) with labels and messages translated in English and Italian.
* **Server validation:** a document service middleware checks length, `required` and allowed markup (only `b`, `strong`, `i`, `em`, `u` and `br`, no attributes, no links or images) on `create`, `update`, `clone` and `publish`, including components and dynamic zones.

## Requirements
* Strapi `^5.1.1` (peer dependencies: `@strapi/strapi`, `@strapi/utils`, `react`, `react-dom`, `react-router-dom`, `styled-components`).
* Node.js `>=20.0.0 <=26.x.x` (same as Strapi 5). CI runs on Node 20, 22, 24 and 26.

## Installation

```sh
# Using NPM
npm install @davideddr/strapi-plugin-title-formatter
```

`@strapi/utils` (`^5.1.1`) is a peer dependency: it is already present in every Strapi project, so nothing else is needed. If your package manager complains about peer ranges, install with `--legacy-peer-deps`.

Then, you'll need to build your admin panel:

```sh
# Using Yarn
yarn build

# Or using NPM
npm run build
```

## Configuration
Add a field of type **Title Formatter** (Custom tab) in the Content-Type Builder, then open its advanced settings.

![title formatter config screenshot](./title-formatter-config.png)

| Option | Default | Description |
| --- | --- | --- |
| `required` | `false` | The entry cannot be saved if the field is empty. |
| `options.minLength` | `0` | Minimum number of **visible** characters. |
| `options.maxLength` | `255` | Maximum number of **visible** characters. |
| `options.enableBold` | `true` | Enables bold. |
| `options.enableItalic` | `true` | Enables italic. |
| `options.enableUnderline` | `true` | Enables underline. |
| `options.output` | `html` | Format of the stored value: `html` or `markdown`. |
| `options.allowLineBreaks` | `true` | Allows line breaks. When disabled, line breaks (Enter, pasted newlines, blocks) become single spaces. |

Visible characters are the characters of the text without tags or Markdown syntax, with HTML entities decoded. A line break counts as 1 character.

### Backward compatibility
Fields created with a previous version have no `enable*` keys in their schema: a missing key means **enabled**, only an explicit `false` disables a format. Existing fields keep all formats until you change them. A missing `output` is `html`, a missing `allowLineBreaks` is `true`.

## Stored value
The editor normalizes the value every time it is saved.

| | HTML (`output: html`) | Markdown (`output: markdown`) |
| --- | --- | --- |
| Bold | `<b>text</b>` | `**text**` |
| Italic | `<i>text</i>` | `*text*` |
| Underline | `<u>text</u>` | `<u>text</u>` |
| Line break | `<br>` | two spaces + newline (`a  ⏎ b`); a break on a line without text (consecutive breaks, or at the start) is a backslash + newline (`\`) |
| Special characters | escaped (`&lt;`, `&gt;`, `&amp;`) | Markdown characters escaped with `\`; at the start of a line also `#`, `-`/`+` followed by a space, `1.`, `---`, `===`, `~~~` (`10\. Tips`, `\#1`, `\- 20%`), so a renderer never turns the title into a list, heading or rule |

Tags are always nested in the order bold, italic, underline. An empty value (or one made only of line breaks) is stored as an empty string. Trailing line breaks are removed.

In Markdown, `a`, Enter, Enter, `c` is stored as `a  ⏎ \ ⏎ c` (`⏎` is a newline): a line of only spaces is a blank line in Markdown and would start a new paragraph, while a line with a lone `\` is a hard break, so N consecutive breaks render as N `<br>` in CommonMark renderers (checked with markdown-it and micromark) and are never turned into paragraphs. Values saved with the previous format (`  ⏎` repeated) are still read, with the same number of breaks, and are rewritten in the new format the next time they are saved. The format needs a CommonMark renderer; renderers that ignore the backslash break show the `\` literally.

The editor reads Markdown with its own parser of this subset (`**`, `*`, `<u>`, breaks, `\` escapes), not a general Markdown library: headings, lists, links, images, code and raw HTML other than `<b>`, `<strong>`, `<i>`, `<em>`, `<u>`, `<br>` are read as plain text. Where CommonMark does not accept `*` as emphasis (next to punctuation inside a word, as in `a<b>"b"</b>c`, or between two styled runs that touch), the editor writes `<b>` / `<i>` instead of `**` / `*`.

### Length limit
The field is a `string` column: the stored value, **markup included**, can be at most **255 characters** long, whatever `maxLength` you set. For example `<b>abc</b>` is 3 visible characters but 10 stored characters.

Strapi's native validation (checked in `@strapi/core` 5.x) reads `minLength` and `maxLength` from the root of the attribute, while the Content-Type Builder saves this field's settings under `options`. So the native validation does not apply `options.minLength` or `options.maxLength`: it only applies the default limit of 255 characters of a `string` attribute, counted on the stored value, markup included. The plugin middleware (see below) applies `options.minLength` and `options.maxLength` on the visible text.

Keep the stored value under 255 characters: leave room for the tags (a field with many styled words can need 20 or more extra characters), otherwise a value that the editor shows as valid can be rejected for its stored length.

## Server validation
The plugin registers a document service middleware that runs on `create`, `update`, `clone` and `publish` for every content type that uses the field, including fields inside components (single and repeatable) and dynamic zones at any depth. It checks:
* the stored length is at most 255 characters (counted in code points);
* the visible length is within `options.minLength` and `options.maxLength` (the root `minLength` and `maxLength` of the attribute are used as a fallback);
* `required` fields have visible text (null, empty or markup-only values are rejected);
* the value contains no markup other than `<b>`, `<strong>`, `<i>`, `<em>`, `<u>` (opening and closing, no attributes, any case) and `<br>`, `<br/>`, `<br />`. Any other tag (`<img onerror=...>`, `<script>`, `<a href>`), a tag with attributes (`<b onclick=...>`), comments, CDATA or an unterminated tag (`<img`) is rejected, in HTML and in Markdown output (the editor escapes every `<` of the text as `&lt;` in both, so a `<` followed by a letter, `/`, `!` or `?` can only open an allowed tag; a `<` that is plain text for HTML, such as `a < b`, `<>` or `3<4`, is accepted). The allowed tags must be balanced and properly nested (`<b>x`, `</u>`, `<b><i>x</b></i>` are rejected). In Markdown output unescaped `[`, `]` and backtick are rejected too (links, images and code: the editor writes them as `\[`, `\]`, `` \` ``). A backslash right before `<` (`\<b>x</b>`, `<b>x\</b>`) is rejected too in Markdown: the editor writes `<` as `&lt;` and CommonMark would render it unbalanced. Text with entities (`&lt;img&gt;`) is accepted. The tags of a disabled format (`enableBold: false` rejects `<b>` and `<strong>`, `enableItalic` `<i>` and `<em>`, `enableUnderline` `<u>`, `allowLineBreaks: false` `<br>`) are rejected too, because the editor never produces them. Drafts are checked as well.

On `publish` the params carry no data, so the middleware loads the current draft (all locales for `locale: '*'`, the requested ones for a list of locales) and applies the full rules, as for a write with `status: 'published'`. An `update` with `status: 'published'` does the same: Strapi publishes the whole stored draft, not only `data`, so the middleware loads the draft, merges `data` over it the way Strapi stores it and validates the result, e.g. a partial update of another field is rejected if the stored draft has a title under `minLength`. Top-level fields in `data` replace the stored ones; a component (single, repeatable or in a dynamic zone, at any depth) sent with the `id` of the stored one is merged with it column by column, because Strapi updates only the sent columns (`{ id: 5, other: 'x' }` keeps the stored `title`, which is validated); one sent without `id` is new and is validated as sent. A component with an `id` that is not stored in the document is rejected by Strapi itself. A draft that does not comply is not published and the request fails with a `ValidationError`. Content types without Draft & Publish or without title-formatter fields do not trigger any extra query.

`clone` validates the `data` that overrides the copied fields with the draft rules (the copy is a draft); the copied source is not re-validated. On drafts (content types with Draft & Publish and status other than `published`) `minLength` and `required` are not applied, like Strapi's native validation. Errors are returned as a Strapi `ValidationError` (HTTP 400) with the path of the field.

Limits:
* The middleware **does not sanitize** the value: it rejects what is not allowed and stores the rest as received. It is a safety net, not a replacement for sanitizing in the frontend (see below). Values already stored before this check are not migrated: they are rejected the next time they are saved or published.
* In Markdown output, the syntax is not parsed: `**` and `*` are not checked, but unescaped `[`, `]` and backtick are rejected, so links, images and code cannot be stored. Only raw HTML tags and these characters are inspected. A backslash does not hide a tag: `\<img src=x onerror=alert(1)>` is rejected (the editor always writes `<` as `&lt;`).
* An `update` with `status: 'published'` on a locale that does not exist yet makes Strapi copy the non-localized fields from another locale; those copied values are not in `data` and are not validated.
* On `publish` and `update` with `status: 'published'` the draft is loaded with the components that lead to a plugin field. For cyclic component schemas (a component that contains itself) the populate is unrolled up to 8 levels: plugin fields nested deeper in a stored draft are not loaded and so not validated on publish (writes validate the whole submitted data).

## Usage

![title formatter editor screenshot](./title-formatter.png)

### Sanitize the value in your frontend
**Always sanitize the value before rendering it as HTML** (for example with [DOMPurify](https://github.com/cure53/DOMPurify)). The editor escapes the text, but the value can also be written through the API without going through the editor, and `v-html` / `dangerouslySetInnerHTML` render whatever they receive. The server rejects disallowed tags, but data stored before the validation or written outside Strapi's document service is not covered.

Allow exactly `b`, `strong`, `i`, `em`, `u` and `br`, and no attributes. The editor writes `<b>` and `<i>`, but `<strong>` and `<em>` are accepted by the server, and in Markdown output the editor can also write `<b>`, `<i>` and `<u>` (see below), so a sanitizer that allows fewer tags would strip valid titles.

### HTML
#### React/Next.js

```tsx
import DOMPurify from 'dompurify'

const clean = DOMPurify.sanitize(title, {
  ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 'br'],
  ALLOWED_ATTR: [],
})

<h1 dangerouslySetInnerHTML={{ __html: clean }} />
<h3><a href="#" dangerouslySetInnerHTML={{ __html: clean }} /></h3>
```

#### Vue
```vue
<script setup lang="ts">
import DOMPurify from 'dompurify'

const props = defineProps<{ title: string }>()
const clean = computed(() =>
  DOMPurify.sanitize(props.title, {
    ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 'br'],
    ALLOWED_ATTR: [],
  }),
)
</script>

<template>
  <h1 v-html="clean" />
</template>
```
In SSR (Nuxt) `dompurify` needs a DOM. Without server-side sanitization do not render the title in SSR: wrap it in `<ClientOnly>` (or sanitize on the server, for example with `isomorphic-dompurify`), otherwise the unsanitized value reaches the page HTML. Use DOMPurify 3.5.0 or later and, for Markdown, markdown-it 14.3.3 or later.

### Markdown
The Markdown value is **not** a general Markdown document. It contains only the subset below, and the server rejects the rest:
* `**bold**`, `*italic*`, written by the editor; where CommonMark does not accept `*` as emphasis (next to punctuation inside a word) the editor writes `<b>` / `<i>` instead, so the value can contain `<b>`, `<i>` and `<u>` (and `<strong>`, `<em>`, `<br>`, accepted by the server) as raw HTML;
* hard breaks (two spaces + newline, or a lone `\`), and `\` escapes of ASCII punctuation;
* **no links, no images, no code**: unescaped `[`, `]` and backtick are rejected by the server, so `[x](javascript:alert(1))` and `![a](x"onerror="...)` cannot be stored through the document service (values written outside it, or before the validation, can still contain them);
* `_` is plain text, not emphasis. Every single newline is a line break.

How to render it safely:
* Do **not** render it with `showdown` or `marked` without a sanitizer: they turn Markdown links into `<a href="javascript:...">` and images into `<img>`, and showdown does not escape quotes in URLs.
* Use a renderer that is safe by default, such as `react-markdown` (with `rehype-sanitize`) or `markdown-it` with `html: false` (default), `linkify: false` (keep it off: the title has no links) and `validateLink`. Never set `html: true` without sanitizing the output.
* The raw `<b>`, `<i>`, `<u>` and `<br>` need raw HTML support (`rehype-raw`, or `html: true` plus DOMPurify with the tag list above): without it they are shown as text.
* Hard breaks with `\` need a CommonMark renderer.
* Disable links and images in the renderer as well (`disallowedElements`, `allowedElements`): the title has none.

#### React

```tsx
import ReactMarkdown from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'

const schema = {
  ...defaultSchema,
  tagNames: ['b', 'strong', 'i', 'em', 'u', 'br'],
  attributes: {},
}

<ReactMarkdown rehypePlugins={[rehypeRaw, [rehypeSanitize, schema]]}>{title}</ReactMarkdown>
```

#### Vue
Render the Markdown with `markdown-it` (`html: true` is needed for `<u>`, `<b>` and `<i>`), then sanitize the result with DOMPurify, allowing only the tags above and no attributes:

```vue
<script setup lang="ts">
import DOMPurify from 'dompurify'
import MarkdownIt from 'markdown-it'

const props = defineProps<{ title: string }>()
const md = new MarkdownIt({ html: true, breaks: false, linkify: false })
md.disable(['link', 'image', 'backticks', 'autolink'])

const clean = computed(() =>
  DOMPurify.sanitize(md.renderInline(props.title), {
    ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 'br'],
    ALLOWED_ATTR: [],
  }),
)
</script>

<template>
  <h1 v-html="clean" />
</template>
```
`renderInline` does not wrap the title in a `<p>`.

## Development
Developed on Node 22 (`nvm use`, see `.nvmrc`); the package supports Node `>=20.0.0 <=26.x.x`. The repo uses npm; `.npmrc` sets `legacy-peer-deps=true` because Strapi peer ranges conflict with npm's strict resolver.

```sh
npm ci
npm run lint        # ESLint
npm run test        # Vitest (admin, shared and server)
npm run test:ts:front && npm run test:ts:back   # type checks
npm run build       # strapi-plugin build
npm run verify      # strapi-plugin verify
npm run watch:link  # develop against a local Strapi project
```

`npm publish` runs lint, test, build and verify through `prepublishOnly`. The same steps run in CI (GitHub Actions) on a Node 20, 22, 24 and 26 matrix.

## Releasing
Bump `version` in `package.json` and set the release date in `CHANGELOG.md` through a PR. Once merged, tag and push:

```sh
git tag vX.Y.Z && git push origin vX.Y.Z
```

The `Release` workflow publishes to npm with trusted publishing (OIDC, no token) and provenance. The tag must match the `package.json` version.

## Changelog
See [CHANGELOG.md](./CHANGELOG.md).
