# Scene JSON v2 — Complete Reference

**When to read this:** you need the authoritative property list, default, enum, or rendering
behavior for pages, elements, frames, paint, fonts, tables, stacks, layouts, backgrounds, or
repeating elements — or you are debugging why a template renders differently from what you intended.

Everything below reflects the implementation in `pdfpost-pdf` (source of truth), with API-layer
behavior noted where it differs. Property names are **case-sensitive camelCase**.

## 1. API payload split vs assembled definition

The full canonical definition (`template_versions.scene_json` / `TemplateDefinition`) is:

```json
{
  "schemaVersion": 2,
  "kind": "scene",
  "unit": "mm",
  "page": { "width": 210, "height": 297 },
  "fonts": { "default": ["Noto Sans CJK SC"] },
  "variables": {},
  "computed": { "row": {}, "root": {} },
  "pages": [ /* ScenePage[] */ ],
  "entry": null,
  "sources": {},
  "assets": {}
}
```

The API/MCP create/update payloads **split** this definition:

| Request field | Goes into assembled definition | Notes |
| --- | --- | --- |
| `layout` | copied verbatim first | Documented shape: `{ unit, page, fonts, pages }` |
| `schemaVersion` (sibling, default `2`) | overwrites `layout.schemaVersion` | `assemble_scene_v2_json` requires `>= 1`; engine treats any value as v2 |
| `kind` | always `"scene"` | `layout.kind: "typst"` is rejected; sibling `kind` is not read |
| `variables` (sibling) | overwrites `layout.variables` | Missing sibling ⇒ `{}` |
| `computed` (sibling) | inserted, or `layout.computed` **removed** | `null`, omitted, or `{}` ⇒ no `computed` |
| `sampleData` | stored separately (`sample_data_json`), not in `scene_json` | Must be an object ≤ 512 KiB |
| `changelog` | stored on version metadata | ≤ 500 chars |

- **Never put `variables`, `computed`, or `schemaVersion` inside `layout`** — they are overwritten or
  removed by assembly.
- `GET /api/v1/templates/{id}/versions/{version_id}` returns the split form: `layout`
  (`{unit, page, fonts, pages}`), `variables`, `computed`, `inputSchema`, `sampleData`,
  `schemaVersion`, `kind`, `pageFormat`, `paginationMode`, `referencedAssets`, `schemaHash`,
  `varCount`, `changelog`, timestamps.
- `entry`, `sources`, `assets` are Typst-mode fields; a workspace `scene` template ignores them.
- Unknown top-level keys and unknown element/object keys are ignored (no error).
- **Request body limit:** the HTTP API keeps Axum's default 2 MiB JSON body limit (not overridden), so the
  whole create/update body — `layout` + `variables` + `computed` + `sampleData` + envelope — must stay under
  **2 MiB** (over → HTTP 413). The assembled scene has its own 2 MiB limit; both apply. Target ≤ 1.9 MiB
  total for safety.

### Defaults on the server

- Blank A4 v2 draft (`POST /api/v1/templates` without `layout`/`sourceLibraryId`):
  `unit: "mm"`, `page: {width: 210, height: 297}`, `fonts: {}`, `variables: {}`,
  `pages: [{ layout: "flow", marginTop: 18, marginBottom: 18, marginLeft: 18, marginRight: 18,
  gap: 6, elements: [] }]`.
- `schemaVersion` defaults to `2`; `name` 1..=80; `description` ≤ 500; `category` default `trade`;
  `changelog` ≤ 500; `sampleData` default `{}`.

## 2. Top-level fields

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `schemaVersion` | integer | `2` | API requires `>= 1`; always send `2` |
| `kind` | `"scene"` | `"scene"` | Workspace templates reject `"typst"` (`400 typst_inline_forbidden`) |
| `unit` | `"mm" \| "cm" \| "pt" \| "px" \| "in"` | `"mm"` | Invalid ⇒ `422` `invalid_unit` |
| `page` | `{ width, height }` (numbers in `unit`) | — | Default size for pages that omit `width`/`height`. If omitted and a page also omits size, resolved size is `0` ⇒ `invalid_page_size` — always include `page` |
| `fonts` | `Record<string, string[]>` | `{}` | Font alias map; see §7 |
| `variables` | `Record<string, VarSpec>` | `{}` | See [template-json variables](#8-variables-varspec); ≤ 200 |
| `computed` | `{ row?, root? }` | none | See [expressions.md](expressions.md) |
| `pages` | `ScenePage[]` | — | **Required, 1..=50**; non-array ⇒ `invalid_pages`. The assembled scene (this object + `variables`/`computed`) is capped at 2 MiB serialized; the API request body is capped at ~2 MiB (Axum default) |
| `entry`/`sources`/`assets` | Typst only | — | Ignored for scene templates |

Unit conversion to Typst points: `mm → 72/25.4` (≈2.8346), `cm → 72/2.54`, `pt → 1`, `px → 0.75`,
`in → 72`. All geometry, margins, gaps, padding, radius, stroke width, and table paddings are scaled
by this factor. **Exceptions:** font sizes (`size`, `minSize`, run `size`, `headerStyle.size`,
`rowStyle.size`) are always pt; `letterSpacing` and `paragraphSpacing` are em; `lineHeight` is a
unitless multiplier; `rotate` is degrees.

## 3. Shared building blocks

### Paint (`fill`, `color`, gradient)

- Hex color string: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa` (case-insensitive hex digits only; named
  colors like `red` are rejected).
- Gradient object: `{ "type": "linear" | "radial", "angle"?: number, "stops": [[hex, offset], ...] }`.
  At least 2 stops; each offset in `0..=1`; each color a valid hex. `angle` in degrees, default `0`
  (`0°` = left→right, `90°` = top→bottom); ignored for radial. Invalid paint ⇒ `422` `invalid_paint`.

### StrokeSpec (`stroke`, `borderBottom`)

```json
{ "color": "#1c1917", "width": 1.0, "dash": "solid" }
```

`color` required (hex; a bind string such as `"{{accent}}"` is allowed for `stroke.color` and
`borderBottom.color`); `width` default `1.0`, scaled by `unit`, clamped `>= 0`; `dash` ∈
`"solid" | "dashed" | "dotted" | "dash-dotted"` (default solid). Invalid `dash` ⇒ `422`
`invalid_style_value`; invalid color ⇒ `422` `invalid_paint`.

### Padding (stack `padding`)

Number (all sides) or `{ "top"?, "right"?, "bottom"?, "left"? }`; scaled by `unit`; each side clamped
`>= 0`.

### Frame fields (`BaseFrame`, flattened into every element)

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `x`, `y`, `w`, `h` | number | `0` | Scaled by `unit`. Static check: finite and `|v| <= 100000` (bind strings are allowed and checked at render). Meaning depends on layout: fixed/hybrid use `x/y`; flow ignores `x/y`; `w/h` are element sizes in both (see per-element notes) |
| `rotate` | number (deg) | `0` | Fixed/hybrid: rotates `text`/`image`/`shape`/`table`/`typst` elements around their center; a **`stack` ignores `rotate`** in fixed/hybrid (its children are laid out relative to the stack). Flow: only `image` honors `rotate`; text/shape/table/stack ignore it in flow |
| `flex` | number \| null | `null` | Width weight (`<flex>fr`) when the element is a child of a **horizontal** `stack`; ignored elsewhere |
| `bleedX` | boolean | `false` | Flow only, top-level elements: negative left/right padding by `marginLeft`/`marginRight` |
| `bleedTop` | boolean | `false` | Flow only, top-level elements: negative top padding by `marginTop` |
| `visible` | boolean \| Liquid binding string | `true` | Evaluated after binding using `visible_truthy` (distinct from Liquid `{% if %}` truthiness — see [liquid-bindings.md](liquid-bindings.md#4-truthiness-three-distinct-rules-emptyblank-and-operators)); a falsy value removes the element before layout. `null`, `false`, `0`, `NaN`, blank strings, `"false"`, `[]`, `{}` are falsy; `"0"` is truthy |
| `repeatOnPages` | boolean | `false` | Top-level page elements only; rendered on every page (see §6) |
| `repeatLayer` | `"background" \| "foreground"` | `"background"` | Layer for repeating elements |
| `id` | string | — | Editor identifier; accepted and ignored by the engine |
| `locked` | boolean | — | Editor flag; ignored |

## 4. Pages (`ScenePage`)

```json
{
  "layout": "flow",
  "width": 210, "height": 297,
  "marginTop": 16, "marginBottom": 16, "marginLeft": 16, "marginRight": 16,
  "gap": 5,
  "background": { "fill": "#fff", "image": { "src": "builtin:common/logo.svg", "fit": "contain" } },
  "elements": []
}
```

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `layout` | `"fixed" \| "flow"` | `"fixed"` | Invalid ⇒ `422` `invalid_layout` |
| `width`, `height` | number? | top-level `page` | Resolved size must be within `10..=5000` pt (`422 invalid_page_size`) |
| `marginTop`, `marginBottom` | number? | `14` mm (in pt) | Used by `flow` and `hybrid`; clamped to `<= 0.4 × height` |
| `marginLeft`, `marginRight` | number? | `15` mm (in pt) | Used by `flow` only (`hybrid` sets them to 0); clamped to `<= 0.4 × width` |
| `gap` | number | `0` | Vertical spacing between top-level elements in `flow`; negative clamped to 0 |
| `background` | `{ fill?: Paint, image?: { src: string, fit?: "cover"\|"contain"\|"stretch" } }` | `{}` | Page fill and full-page background image (default fit `cover`); an empty/missing `src` removes the image |
| `elements` | element[] | `[]` | Top-level element tree; `> 2000` ⇒ `422 too_many_elements` |

Notes:

- Margin defaults are hard-coded as 14 mm / 15 mm converted to pt, **independent of `unit`**.
- Margins over `0.4 × dimension` are **clamped** at render, not rejected. Negative margins clamp to 0.
- An unknown legacy `margin` object produces a non-blocking `unsupported_field` warning and is
  ignored (use `marginTop`/`marginBottom`/`marginLeft`/`marginRight`).
- A page with `layout` absent/null is `fixed`.
- `paginationMode` reported by the API (derived from the stored scene, not by the engine):
  `flow` if **any** page is flow; else `hybrid` if **any** non-flow page has a top-level table with
  `paginate` true (absent `paginate` means true); else `fixed`.
- `pageFormat` is derived from `page.size` (if present) or the first page/top-level page dimensions:
  `a4_portrait` (±2.5 mm of 210×297), `a4_landscape` (297×210), `letter_portrait` (215.9×279.4),
  `label` (≤220×165 mm or aspect ratio ≥ 2), else `custom`.

### 4.1 Layout resolution

**Flow page.** Top-level elements (except repeating ones) are laid out sequentially inside the page
margins with `gap` between them. `x`/`y` and `rotate` (except images) are ignored. Elements may
split across pages naturally (unless a `stack` has `breakable: false`, which is the default).
`bleedX`/`bleedTop` on a top-level flow element wrap it in negative padding to bleed into margins;
pair with internal padding so the element's flow height accounts for the bleed (e.g. a header stack
with `padding.top` ≥ `marginTop`). Two scroll-like bands: repeating elements are pulled out first.

**Fixed page (no paginating table).** Absolutely positioned canvas with page margin `0`. Every
element is placed at `(x, y)` with box size `(w, h)`; `rotate` applies around the box center.
Stacks are placed at `(x, y)` with width `w` (or page width if `w` is 0) and auto height (unless
`h > 0`). A text box with `h = 0` has a zero-height box (content may overflow visually; always set
`w` and `h` for fixed text).

**Hybrid page (fixed page with exactly one top-level `paginate: true` table).** Two or more
paginating tables on one fixed page ⇒ `422 multiple_paginating_tables`. Resolution:

1. The paginating table is removed from the fixed layout and becomes the flowing table.
2. Other top-level elements with `repeatOnPages: true` become repeating background/foreground.
3. Remaining elements are split by `y` against `tableBottom = table.y + table.h`:
   - `y >= tableBottom - 0.5 pt` → **below** elements;
   - everything else → **above** elements.
4. Output page margins are `marginTop` / `marginBottom` (defaults 14 mm, clamped to 40% height);
   left/right margins are `0`.
5. **Above** elements keep page coordinates: they are rendered with a `-marginTop` offset inside the
   page body, so a value `y` is measured from the top edge of the page (same coordinate system as the
   table).
6. The flowing table is placed in the page body with `topGap = max(0, table.y - marginTop)` and
   `left = table.x`; it paginates across pages and repeats its header when `repeatHeader` is true.
7. **Below** elements are sorted by `y`, clustered into bands whenever the next element's `y` is
   within **12 pt** (≈4.23 mm) of the previous cluster's bottom, and each band is laid out after the
   table in a non-breakable block (band height = cluster bottom − top; element `y` is rebased to the
   band top; gap before the band = `max(0, bandTop − previousBottom)` where the first
   `previousBottom = tableBottom`). If a band does not fit on the current page it moves, intact, to
   the next page.
8. `table.h` therefore matters: it defines the above/below boundary and the initial gap before the
   first below band. Keep `table.y + table.h` at or below the bottom of the page area you expect the
   table to occupy before the bands.

`repeatOnPages` elements are rendered as Typst page `background` (behind body, after the background
image/fill) or `foreground` (above body) on **every** generated page, including pages created by
flow content or a hybrid table.

## 5. Elements

`type` is required and one of `text`, `image`, `shape`, `table`, `stack`. `type: "typst"` ⇒ `400
typst_inline_forbidden`; any other value ⇒ `422 invalid_element_type`. Every element flattens the
frame fields from §3. `elements` must be an array; each entry must be an object.

### 5.1 `text`

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `content` | string \| `TextRun[]` | `""` (no runs) | Legacy `text` field is **not** read (warning `unsupported_field`) |
| `runs` | — | — | Not an input field; output-only |
| `font` | string \| string[] | inherits `fonts.default` | A string is looked up as an alias in `fonts`; if absent it is used as a family name. A list is used as a font stack. The engine always appends the fallback chain `["Noto Sans CJK SC", "Inter", "Noto Sans", "DejaVu Sans"]` (deduplicated) |
| `size` | number (pt) | `12` | `1..=2000` (`422 invalid_text_size` when static numeric) |
| `minSize` | number (pt) | `6` | Clamped at render to `1..=size`; used by `overflow: "shrink"` |
| `weight` | string \| number | `"regular"` | `thin`, `extralight`, `light`, `regular` (alias `normal`), `medium`, `semibold`, `bold`, `extrabold`, `black`, or numeric `1..=1000`. Note: single words only (`extrabold`, not `extra-bold`) |
| `style` | `"normal" \| "italic" \| "oblique"` | `"normal"` | |
| `color` | Paint | `"#1c1917"` | Hex or gradient |
| `align` | `"left" \| "center" \| "right" \| "justify"` | `"left"` | `justify` maps to left alignment + Typst paragraph justification |
| `vAlign` | `"top" \| "middle" \| "bottom"` | `"top"` | Vertical alignment inside the box; applies when `h > 0` |
| `lineHeight` | number | `1.4` | `0.5..=5.0`; a numeric value outside the range is a save error (`422 invalid_line_height`); also defensively clamped at render. Typst leading = `max(0.15, lineHeight − 0.85) em` |
| `paragraphSpacing` | number (em) | `0.65` | Clamped at render to `0..=5.0` (not statically validated) |
| `letterSpacing` | number (em) | `0` | Typst `tracking`; must be finite (negative allowed) |
| `overflow` | `"visible" \| "clip" \| "shrink"` | `"visible"` | `clip` clips to the box; `shrink` binary-searches font size between `minSize` and `size` in 0.5 pt steps until the measured height fits `h` |

`TextRun`: `{ "text": string, "weight"?, "style"?, "color"?, "size"? (pt), "underline"?: boolean }`.
`text` is coerced with `display()`; unspecified properties inherit the element's settings.

Behavior details:

- Newlines: `\n\n` splits paragraphs (Typst `parbreak`); a single `\n` becomes a line break. This
  applies to plain content and to each run's `text`.
- Flow layout: if `h > 0`, the text sits in a `box(w, h)` with vAlign; if `h` is 0/omitted it is a
  `block(w)` with auto height (vAlign ignored). `w` defaults to 100% of available width, except in a
  horizontal stack child with no `flex` and no `w` (auto width).
- Fixed/hybrid: always `box(w, h)`; use both `w` and `h`.
- `overflow: "shrink"` only shrinks when `h > 0` and content is taller than `h`.
- Empty text renders nothing; a text element is not pruned just because content is empty.

### 5.2 `image`

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `src` | string | `""` | Image reference or bind string; see [assets-and-images.md](assets-and-images.md) |
| `fit` | `"cover" \| "contain" \| "stretch"` | `"cover"` | Invalid (non-bind) ⇒ `422 invalid_style_value` |
| `radius` | number | `0` | Corner radius; scaled; clamped ≥ 0 |

- An image whose post-bind `src` is empty/null/missing is **pruned** (no error, no fallback). This is
  the standard way to hide an optional image: `"visible": "{{logo}}"` is optional (empty src already
  prunes), while `visible` is useful for hiding a surrounding frame shape.
- Flow layout requires explicit `w` and `h`; missing values produce a 0-size box. `rotate` works in
  flow for images.
- Fixed/hybrid: box at `x,y,w,h` with `clip: true`; `fit` maps directly to Typst `image(fit:)`.

### 5.3 `shape`

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `shape` | `"rect" \| "ellipse" \| "line"` | `"rect"` | Invalid ⇒ `422 invalid_style_value` |
| `fill` | Paint? | none | |
| `stroke` | StrokeSpec? | none | |
| `radius` | number | `0` | Rects only; scaled; clamped ≥ 0 |

- Fixed/hybrid: placed in box `(x, y, w, h)`. `rect`/`ellipse` fill the box; `line` draws from
  `(0, 0)` to `(w, h)` relative to the box (use `h: 0` for a horizontal rule).
- Flow: `rect`/`ellipse` use width `w` (or 100% if 0) and height `h` (0 if omitted ⇒ invisible);
  `line` draws a horizontal rule of length `w` (or 100%) using `stroke` (`h` is ignored). Use
  `stroke` (a `fill`-only line is invisible).
- Gradients are supported for `fill`.

### 5.4 `table`

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `data` | string | `"items"` | Dotted path to an array in the validated root data (`order.items` works). Missing/non-array ⇒ 0 rows (header only). Binds as a string against root data (literal `"items"` stays as-is) |
| `paginate` | boolean | `true` | On a fixed page, `true` upgrades the page to hybrid; `false` keeps the table inside the fixed canvas |
| `repeatHeader` | boolean | `true` | Repeats the header row after page breaks (Typst `table.header(repeat:)`) |
| `font` | string \| string[] | inherits `fonts.default` | Same resolution as text `font` |
| `headerStyle` | object | see below | |
| `rowStyle` | object | see below | |
| `columns` | TableColumn[] | — | **Required, 1..=50**; missing/empty/`> 50` ⇒ `422 invalid_table_columns` |

`headerStyle` defaults: `fill: null`, `color: "#1c1917"`, `size: 8.5` (pt), `weight: "bold"`,
`letterSpacing: 0.04` (em), `paddingX: 2.0`, `paddingY: 1.8` (scaled by `unit`),
`borderBottom: { color: "#1c1917", width: 0.4 }`. Only header cells use `size/weight/color/
letterSpacing/paddingX/paddingY/fill/borderBottom`; header has no `lineHeight`.

`rowStyle` defaults: `color: "#1c1917"`, `size: 9.0` (pt), `lineHeight: 1.45` (clamped 0.5..=5.0),
`paddingX: 2.0`, `paddingY: 1.8`, `stripeFill: null`, `borderBottom: { color: "#e6e1d8", width: 0.15 }`.
`stripeFill` fills **even data rows** (the 2nd, 4th, … data row; the header is row 0 in Typst).

`TableColumn`:

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `header` | string | `""` | Coerced with `display()`; bound against **root** data (not row); legacy `field` (when `cell` is absent) is ignored with an `unsupported_field` warning |
| `width` | number \| string | `1.0` | See width resolution below |
| `align` | `"left" \| "center" \| "right" \| "justify"` | `"left"` | Column cells are also top-aligned (`vAlign` is always top in tables) |
| `cell` | string \| `TextRun[]` \| other | empty | Bound **per row**; omitted ⇒ empty. String ⇒ one run; array ⇒ `TextRun[]` (invalid array ⇒ render error); null ⇒ empty; other JSON ⇒ `display()` text. Empty runs are dropped. Cell `color` can be a Paint including gradient |

Column width resolution (`resolve_col_specs`):

- If **all** column widths are numbers: if the table's resolved width `> 1.0 pt`, each column becomes
  a fixed point width proportional to its number (`width_i / sum × tableWidth`); otherwise numbers
  become `fr`.
- Otherwise: numeric width ⇒ `fr`; string `"auto"` ⇒ auto; string `"<n>fr"` ⇒ `<n>fr`; numeric string
  ⇒ `fr`; anything else ⇒ render error (`500 render_failed`).
- Non-positive or non-finite widths ⇒ render error (`500 render_failed`), **not** a save-time error.
- Column widths should be positive; `auto` sizes to content, `fr` shares remaining space.

Row scope in `cell` binding (precedence): `_index` (1-based) → current row fields → root fields.
Root includes `computed.root` values. Row fields include fields generated by `computed.row[array]`.
Scalar arrays (`itemType`) expose each item as `{{value}}`; `{{_index}}` is still the row number.

Rendering:

- `data` rows are bound once before rendering; each cell is precompiled.
- Flow layout: the table is a `block(width: w or 100%, table)` and flows across pages; its `h` and
  `paginate` fields are ignored for layout.
- Fixed with `paginate: true` ⇒ hybrid (see §4.1); `h` matters as the below-band boundary.
- Fixed with `paginate: false` ⇒ table rendered inside the fixed `(x,y,w,h)` box (content can
  overflow the declared box; clip is off). Use flow/hybrid for variable-length data.
- Header row is always rendered, even with zero data rows.

### 5.5 `stack`

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `direction` | `"vertical" \| "horizontal"` | `"vertical"` | Invalid ⇒ `422 invalid_style_value` |
| `gap` | number | `0` | Scaled; clamped ≥ 0 |
| `padding` | number \| `{top?, right?, bottom?, left?}` | `0` | Scaled; each side clamped ≥ 0; emitted as Typst `inset` |
| `fill` | Paint? | none | Background of the stack block |
| `stroke` | StrokeSpec? | none | Border of the stack block |
| `radius` | number | `0` | Corner radius; scaled; clamped ≥ 0 |
| `align` | `"stretch" \| "start" \| "center" \| "end"` | `"stretch"` | Horizontal stacks: vertical alignment of children (`center` → middle, `end` → bottom, `start`/`stretch` → top). Vertical stacks: horizontal alignment of children (`center` → centered, `end` → right, `start`/`stretch` → left) |
| `breakable` | boolean | `false` | Flow only: whether the stack block may split across pages |
| `children` | element[] | `[]` | Nested elements; nesting depth ≤ 12 (`422 stack_depth_exceeded`) |

Flow rendering:

- **Horizontal**: Typst `grid` with one column per child: `ch.flex` if `flex > 0` ⇒ `flex fr`;
  else `ch.w > 0` ⇒ `ch.w pt`; else `auto`. `column-gutter = gap`; vertical alignment from `align`.
  A child with no `flex` and `w = 0` is rendered with auto width (text auto-sizes; other elements use
  100% of the column). `flex` on children of a vertical stack is ignored.
- **Vertical**: Typst `stack(dir: ttb, spacing: gap)`; if `align` is `center` or `end`, each child is
  wrapped in `align(center/right, …)`. A child with no `flex` and `w = 0` uses 100% width, except a
  non-text child in a centered stack which auto-sizes.
- Both: `block(width: w or 100%, height: h or auto, fill, stroke, radius, inset: padding,
  breakable, body)`. `h = 0`/omitted ⇒ auto height.
- Empty, transparent stacks (`children: []`, no `fill`/`stroke`, no `flex`, `w = 0`, `h = 0`) are
  removed from their parent before rendering. A stack with `flex: 1` and no children is a valid
  spacer.

Fixed/hybrid: the stack is placed at `(x, y)` and rendered with the flow rules above (width `w` or
100% of page width; auto height unless `h` given). `rotate` / `bleedX` / `bleedTop` are not applied
to stacks in fixed/hybrid (bleed is flow-only).

## 6. Backgrounds, repeating elements, and bleed

- **Page background**: `background.fill` fills the page; `background.image` draws the image over the
  full page with `fit` (default `cover`). Both repeat on every page in Typst, including pages created
  by flow/hybrid pagination. A background image with empty `src` is removed.
- **Repeating elements**: set `repeatOnPages: true` on a top-level element.
  - `repeatLayer: "background"` (default) draws behind page content (after the background image).
  - `repeatLayer: "foreground"` draws above page content.
  - Repeating elements do **not** participate in flow/hybrid layout; they are positioned by their
    own frame (`place(top + left, x, y, w, h)`), so give them explicit page coordinates even on flow
    pages.
  - `rotate` applies in fixed/hybrid and to repeating elements, except a repeated `stack` (stacks ignore `rotate`; wrap rotated content in a shape/image/text or rotate inside the stack's children where supported).
  - Only `page.elements` are scanned; repeating elements inside stacks are not extracted.
  - On a fixed page with a single paginating table (hybrid), repeating elements repeat on every
    generated page.
- **Bleed** (`bleedX`, `bleedTop`): flow-only, top-level only. `bleedX` wraps the element in negative
  left/right padding equal to the page's `marginLeft`/`marginRight`; `bleedTop` wraps negative top
  padding equal to `marginTop`. Pair with the element's own top padding so that the flow height after
  the bleed matches the visual height (e.g. header stack with `padding.top ≈ marginTop`).

## 7. Fonts

- `fonts` maps aliases to ordered font stacks: `{ "default": ["Noto Sans CJK SC"], "mono": [...] }`.
- Resolution for `font`:
  - string `s`: if `fonts[s]` exists → that stack; otherwise `[s]`;
  - array → that stack;
  - omitted → `fonts["default"]` if present.
  - The fallback chain `["Noto Sans CJK SC", "Inter", "Noto Sans", "DejaVu Sans"]` is appended
    (deduplicated) to every resolved stack.
- The engine loads fonts from `PDF_FONT_DIR` (`.ttf`/`.otf`/`.ttc`, recursive) when configured;
  otherwise from system paths: Noto Sans CJK (only the `CJK SC` faces are kept) plus the first
  available Latin fallback family (Noto Sans or DejaVu Sans). `Inter` and `IBM Plex Mono` are not
  loaded by default. Missing families typically produce Typst warnings (returned in preview/render
  `warnings`) and fall back to an available face. **Safest choice: `fonts.default: ["Noto Sans CJK SC"]`.**
- Tables use `table.font` (same resolution); header/row styles carry sizes, weights, colors, and
  spacing, not families.

## 8. Variables (`VarSpec`)

The schema is covered in SKILL.md and [validation-and-limits.md](validation-and-limits.md); the exact
fields and engine validation are:

| Field | Applies to | Constraints / behavior |
| --- | --- | --- |
| `type` | all | `string \| number \| boolean \| image \| color \| array`; `object`/`any`/`map`/`record` ⇒ `dynamic_object_forbidden`; other ⇒ `invalid_var_type`; missing ⇒ `missing_var_type` |
| `required` | all | default `false`; missing + no `default` ⇒ runtime `required` |
| `default` | all | validated against the spec (including arrays and image reference policy); used when input missing/null (and for `""` on non-string types) |
| `label` | all | ≤ 64 Unicode chars (`label_too_long`); shown in flat summaries; does not affect validation |
| `description` | all | ≤ 240 Unicode chars (`description_too_long`); fallback to `label` in summaries/JSON Schema |
| `maxLength` | `string` | integer `1..=1024` (`invalid_max_length`); runtime checks `chars().count() <= maxLength` **and** UTF-8 byte length `<= 1024` |
| `min`, `max` | `number` | finite; `min <= max` (`invalid_bound`); inclusive |
| `enum` | `string`/`number`/`boolean` | 1..=100 entries, each matching the declared type (`invalid_enum`); runtime exact match, numbers compared numerically |
| `minItems`, `maxItems` | `array` | default `0` / `500`; `maxItems` 1..=500; `minItems <= maxItems` (`invalid_array_bounds`) |
| `itemFields` | `array` | 1..=60 static fields, keys 1..=2 dot segments, no nested arrays; mutually exclusive with `itemType`; each field is a full `VarSpec` |
| `itemType` | `array` | scalar type (`string`/`number`/`boolean`/`image`/`color`); mutually exclusive with `itemFields` |
| `itemMaxLength` | `array` with `itemType: "string"` | 1..=1024 |
| `itemEnum` | `array` with scalar `itemType` | 1..=100 entries matching `itemType` |

Variable keys: 1..=3 dot-separated segments, total ≤ 128 chars; each segment matches
`^[A-Za-z_][A-Za-z0-9_-]{0,63}$` (hyphens allowed in segments, but see the computed-lexer warning in
SKILL.md). No parent/child or duplicate conflicts (`path_prefix_conflict`). `itemFields` keys allow
1..=2 segments with the same identifier rules.

## 9. Rendering behaviors worth knowing

- Text default color is `#1c1917`; default font size 12 pt; `lineHeight` 1.4.
- `font`/`size`/`weight`/`color` and geometry can be controlled Shopify Liquid bindings (any string
  containing `{{` or `{%`, detected by `contains_template_syntax`); single output expressions like
  `"{{ accent }}"` or `"{{ w }}"` preserve native JSON types. Static checks skip binding strings
  after linting them and runtime errors surface as `500 render_failed` (or `400` for image
  protocol/format errors).
- In fixed/hybrid, `place` puts elements at `(x, y)` with box `(w, h)`; `rotate` rotates that box for
  `text`/`image`/`shape`/`table`/`typst`. A fixed/hybrid `stack` is placed at `(x, y)` via the flow
  renderer, so it ignores `rotate`/`bleedX`/`bleedTop`. In flow, only `image` rotates and `x/y` are ignored.
- Stack children in fixed layout are rendered as flow content inside the stack's block; use nested
  stacks for complex grids rather than relying on child `x`/`y`.
- `table` headers use root scope; `table` cells use row scope. `{{_index}}` outside a table row
  resolves to null (lint always allows `_index`, so no warning is emitted).
- `page.elements` top-level count limit is 2,000 per page; total recursive elements ≤ 5,000 across all
  pages; stack depth ≤ 12. Exceeding ⇒ `422 too_many_elements` / `stack_depth_exceeded`.
- Legacy typo fields produce non-blocking `warnings[]` with code `unsupported_field`:
  page `margin`, text `text`, table `rows`, column `field`.

## 10. Sources

- `architecture/designs/pdf_template_engine.md` §2, §3, §5, §6
- `architecture/apis/pdf_template.md` §4.2, §4.3, §7.2; `architecture/apis/open_api.md` §5
- `architecture/models/pdf_template.md` §3.4
- `pdfpost-pdf/src/schema/types.rs`, `pdfpost-pdf/src/schema/static_check.rs`, `pdfpost-pdf/src/schema/mod.rs`
- `pdfpost-pdf/src/scene/model.rs`, `pdfpost-pdf/src/scene/resolve.rs`, `pdfpost-pdf/src/scene/assets.rs`, `pdfpost-pdf/src/scene/mod.rs`
- `pdfpost-pdf/src/typst/scene.typ`, `pdfpost-pdf/src/fonts.rs`, `pdfpost-pdf/src/bind/**`
- `pdfpost-api/src/pdf_templates/schema_codec.rs`, `pdfpost-api/src/templates.rs` (`derive_pagination_mode`), `pdfpost-api/src/library_seed.rs` (`derive_page_format`)
- `pdfpost-api/assets/library/*/template.json` (official gold examples)
- Verified against the real engine with the repository's validation harness (all four `examples/*.json`
  plus 130+ edge-case assertions; see `examples/README.md`).
