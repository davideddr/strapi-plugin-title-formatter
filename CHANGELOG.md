# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - Unreleased

The release date is set when the version is tagged.

### Added
- Field options `output` (`html` or `markdown`, default `html`) and `allowLineBreaks` (default `true`). With line breaks disabled, Enter, pasted newlines and blocks become spaces.
- Server-side validation: a document service middleware on `create`, `update`, `clone` and `publish` checks the stored length (max 255, counted in code points) and the visible length against `options.minLength`, `options.maxLength` (root `minLength` and `maxLength` as fallback) and `required`, for top-level fields and for components and dynamic zones at any depth. Errors are `ValidationError` with the field path. On `update` with `status: 'published'` and on `publish`, the draft is merged with the submitted data by component `id` (single and repeatable components, dynamic zone items with the same `id` and `__component`, at any depth), so a partial update such as `{ id, other: 'x' }` cannot publish a stored title that breaks the rules. On `publish`, and on `update` with `status: 'published'`, the current draft (every requested locale) is loaded and must pass the full rules, so a draft under `minLength`, over `maxLength` or with an empty `required` field cannot be published.
- Markup whitelist in the same middleware: any markup other than `<b>`, `<strong>`, `<i>`, `<em>`, `<u>` (no attributes) and `<br>` is rejected with a `ValidationError`: other tags, attributes, comments, CDATA and unterminated tags (a `<` that is plain text, like `a < b`, is accepted), unbalanced or crossed allowed tags, and unescaped `[`, `]` and backtick in Markdown output (links, images, code). Tags of disabled formats are rejected too. In Markdown a backslash right before `<` is rejected (`\<img ...>`, `\<b>x</b>`, `<b>x\</b>`). Entities (`&lt;img&gt;`) are accepted. Nothing is sanitized: keep sanitizing in the frontend.
- Shared module (`shared/`) with constants, the visible-length helper and the markup check, used by both admin and server. The character counter and the server use the same function.
- Accessible editor (WCAG 2.1 AA): design system `Field` components, ARIA attributes, toolbar with active state, visible character counter, English and Italian translations.
- Paste and drop insert at the caret, as normalized text.
- Test suite (Vitest) for the formatter, the shared module and the server validation.
- ESLint flat config, `lint` script, `.nvmrc` (Node 22), `.npmrc` (`legacy-peer-deps`) and a GitHub Actions workflow (lint, typecheck, test, build, verify) on a Node 20, 22, 24 and 26 matrix, with read-only permissions and actions pinned to commit SHAs.
- `@strapi/utils` `^5.1.1` as peer dependency.
- README: options, stored format, length limit, server validation, sanitization and safe rendering, development.
- Package `keywords`.

### Changed
- Title parsing and serialization extracted into a formatter util. Output is normalized: text is escaped, tags are nested as bold, italic, underline.
- Markdown output is read by a built-in parser of the supported subset (`**`, `*`, `<u>`, breaks, `\` escapes). `showdown` and `@types/showdown` are removed from the dependencies. In Markdown `_` is no longer emphasis when reading: the editor always writes it escaped, and a value written by hand as `_x_` is now read as literal text. Every single newline is a line break.
- Markdown output: text that Markdown would turn into a block (`10. Tips`, `#1 in chart`, `- 20%`, `---`, `===`) is escaped at the start of a line when saved and never loses its first characters when the field is edited again. Emphasis that CommonMark does not accept next to punctuation (`a**"b"**c`) is written with `<b>` / `<i>`, so Markdown values can contain `<b>` and `<i>` besides `<u>`: frontend sanitizers must allow them.
- Markdown output: consecutive Enter no longer become a paragraph. A break on a line without text (second and following breaks, or at the start) is stored as a backslash + newline (`a  \n\\\nc` for `a`, Enter, Enter, `c`); a single break after text stays two spaces + newline as in 1.0.6. Values saved with the 1.0.6 format (`  \n` repeated) are still read with the same number of breaks and rewritten when saved. The new format needs a CommonMark renderer: renderers that ignore the backslash break show the `\` literally. HTML output is unchanged.
- The editor never inserts the stored value as raw HTML: it is rebuilt from the parsed text, so a stored `<img onerror=...>` cannot create elements in the admin. It never puts `<p>` in its DOM.
- `enableUnderline` now defaults to `true`, like bold and italic. Fields without `enable*` keys keep all formats enabled.
- Existing values are normalized (tags and escaping) the first time they are saved from the editor. Values stored before the validation that contain markup that is not allowed are rejected the next time they are saved or published. This includes Markdown values saved with 1.0.6 that contain unescaped `[`, `]` or backticks (for example `[Video] Offerta` or ``Usa `npm` ``): they are rejected with a 400 until the field is opened in the admin and saved again, because the editor rewrites them with the characters escaped.
- Node: `engines.node` is `>=20.0.0 <=26.x.x` (same as Strapi 5); `.nvmrc` stays on 22. Dev tooling: `vitest` `^4.1.12`.
- Content-Type Builder chunk renamed to `title-formatter-input`.

### Fixed
- The caret is preserved while typing and Enter is handled in the editor. Bold, italic or underline switched on at an empty caret are kept after Enter.
- Clear formatting keeps line breaks; trailing breaks and Markdown break spaces no longer accumulate.
- Disabled formats are filtered out when the value is saved.
- Build: the emitted type declarations no longer point to the unpublished `shared` folder (the `constants` and `pluginId` re-export modules are gone; admin and server import `shared` directly).

### Removed
- Example server boilerplate (controller, service, route).
- `console.log` calls from the editor.
- `showdown` and `@types/showdown` dependencies.
