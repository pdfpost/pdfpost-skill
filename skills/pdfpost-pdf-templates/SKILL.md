---
name: pdfpost-pdf-templates
description: Author and iterate PDFPost PDF templates (Scene JSON v2) through the Open API or MCP — layout, pages, elements, variables, bind syntax, computed formulas, image assets, validation, SVG preview, and rendering. Use when creating, editing, debugging, or reviewing a PDFPost PDF template, writing a layout/variables/computed payload, fixing template_schema_invalid or schema_validation_failed, or explaining PDFPost's template schema limits.
---

# PDFPost PDF Templates (Scene JSON v2)

Teaches an agent how to **create and iterate PDFPost PDF templates** through the Open API
(`https://api.pdfpost.app/api/v1`) or hosted MCP: discover → create draft → write `layout` / `variables` /
`computed` → validate → preview SVG → (a human publishes/enables in the console) → render. Related skills:
[pdfpost-api](../pdfpost-api/SKILL.md) (endpoints, scopes, errors, batch, delivery),
[pdfpost-email-templates](../pdfpost-email-templates/SKILL.md) (email attachments), [pdfpost](../pdfpost/SKILL.md).

## Read this first: draft-only boundary

> **Publishing, enabling, disabling, deleting, duplicating, and metadata edits of a PDF template are
> console-only. Open API and MCP can only create templates and read/write drafts.**
>
> - Console-only (not on `/api/v1/*`, not MCP tools): `publish`, `create-draft`, version `DELETE`/`diff`/`validate`,
>   template `PATCH`/`DELETE`/`enable`/`disable`/`duplicate`, workspace image asset upload/confirm/delete
>   (`/api/templates/assets/*`); `/api/v1/*` returns `404`/`405`. A new template is `unlaunched` (`enabled: false`,
>   `activeVersionId: null`) with one `draft` version. Drafts never render or deliver. A human must publish and
>   enable it in the console (`https://dash.pdfpost.app`) before production rendering; do not claim the API can.
> - `POST /api/v1/validate` and `POST /api/v1/render` require the template to be **enabled with an active/published
>   version**; while iterating on a draft, use `POST .../preview` (SVG). One draft per template: another create
>   returns `409 draft_already_exists`; update it with `PUT` or ask a human to publish/delete it.

## When to use this skill

- Creating or editing a PDF template (invoice, packing list, certificate, receipt, report…): layout, variable
  schema, bindings, computed formulas via `create_pdf_template`, `create_pdf_template_version`,
  `update_pdf_template_draft` (or matching Open API endpoints).
- Debugging `422 template_schema_invalid` / `422 schema_validation_failed`, a blank or wrong preview, `flow` vs
  `fixed`; reviewing an existing template. Not for rendering/batch/quotas/keys → [pdfpost-api](../pdfpost-api/SKILL.md);
  email/attachments → [pdfpost-email-templates](../pdfpost-email-templates/SKILL.md).

## Mental model

A template is a **Scene JSON v2** document: a closed, class-like typed schema for input `data` plus a
deterministic layout that binds data into vector Typst output. Save-time validation (Layer 1) covers variables,
computed, bind syntax, elements/geometry. At preview/render time the engine validates `data` against the closed
schema (Layer 2 — only declared fields survive; undeclared fields are dropped and reported by `/validate`; missing
fields use `default` or fail `required`), evaluates `computed` rows then root, binds `{{...}}`, prunes falsy
`visible` elements and empty-`src` images, then resolves layout and renders vector PDF or per-page SVG. Lifecycle:
`draft` (only writable state, no version number) → publish → `active` (old `active` becomes immutable
`published`); `enabled` gates rendering. API/MCP `status`: `unlaunched | disabled | enabled`.

## Payload shape: `layout` is NOT the whole scene

Create/update bodies split the scene: `layout` holds `{ unit, page, fonts, pages }`, while `variables`,
`computed`, `sampleData`, `schemaVersion`, and `changelog` are **sibling** fields. The server assembles
`{ ...layout, schemaVersion, kind: "scene", variables, computed }` before validation.

- **Never nest `variables`, `computed`, or `schemaVersion` inside `layout`.** Assembly overwrites
  `variables`/`schemaVersion`/`kind` from siblings and removes any `layout.computed` when sibling `computed` is
  absent or `null` — nested values are silently ignored. `kind` is always `"scene"` for workspace templates;
  `kind: "typst"` and any `type: "typst"` element are rejected (`400 typst_inline_forbidden` / `422
  template_schema_invalid`). Unknown keys are ignored.
- Create modes (mutually exclusive): `layout` (direct authoring) **or** `sourceLibraryId` + optional `locale`
  (clone an official library template); both → `400 invalid_template_params`; neither → blank A4 v2 draft
  (margins 18 mm, gap 6; supplied `variables`/`sampleData` ignored). `name` 1..=80; `description` ≤ 500;
  `category` ∈ `trade | logistics | finance | general | other`; `changelog` ≤ 500; `sampleData` is an object ≤ 512 KiB.

Create payload — `POST /api/v1/templates` (MCP `create_pdf_template`). Full runnable files:
[examples/](examples/README.md). Minimal exact shape (`description`/`changelog` optional):
```json
{
  "name": "Invoice with Line Items",
  "category": "finance",
  "schemaVersion": 2,
  "layout": {
    "unit": "mm", "page": { "width": 210, "height": 297 }, "fonts": { "default": ["Noto Sans CJK SC"] },
    "pages": [{ "layout": "flow", "marginTop": 16, "marginBottom": 16, "marginLeft": 16, "marginRight": 16, "gap": 5,
      "elements": [
        { "type": "text", "content": "INVOICE {{invoiceNo}}", "size": 20, "weight": "bold" },
        { "type": "table", "data": "items", "columns": [
          { "header": "Description", "width": "3fr", "cell": "{{desc}}" },
          { "header": "Amount", "width": "1fr", "align": "right", "cell": "{{amount | number:2}}" }] }] }]
  },
  "variables": {
    "invoiceNo": { "type": "string", "required": true, "maxLength": 40, "label": "Invoice No." },
    "items": { "type": "array", "required": true, "minItems": 1, "maxItems": 200, "itemFields": {
      "desc": { "type": "string", "required": true, "maxLength": 200 },
      "qty": { "type": "number", "required": true, "min": 1 }, "unitPrice": { "type": "number", "required": true, "min": 0 } } }
  },
  "computed": { "row": { "items": { "amount": "round(qty * unitPrice, 2)" } }, "root": { "subtotal": "round(sum(items, amount), 2)" } },
  "sampleData": { "invoiceNo": "INV-2026-0042", "items": [{ "desc": "Sensor", "qty": 2, "unitPrice": 120 }] }
}
```

Response `201` includes `templateId`, `draftVersionId`, `status: "unlaunched"`, `enabled: false`,
`activeVersionId: null`, `varCount`, `paginationMode`, `latestChangelog`; save `templateId` and `draftVersionId` (e.g.
`K7mN2pQ9xR4`, `V9mN4pQ2xR7`). `POST /api/v1/templates/{id}/versions` (MCP `create_pdf_template_version`, `201`)
creates a draft version with the same fields: direct mode uses `layout`; clone mode omits `layout` and passes
`sourceVersionId` (defaults to active; must exist and not be a draft); an existing draft → `409 draft_already_exists`.

Update the draft — `PUT /api/v1/templates/{id}/versions/{version_id}` (MCP `update_pdf_template_draft`):
```json
{ "schemaVersion": 2,
  "layout": { "unit": "mm", "page": { "width": 210, "height": 297 }, "fonts": {}, "pages": [ /* ... */ ] },
  "variables": { /* complete replacement map; {} clears */ },
  "computed": { "row": { /* ... */ }, "root": { /* ... */ } },
  "sampleData": { /* ... */ }, "changelog": "Refined totals row" }
```

- **Full replacement, not a patch.** `layout` and `variables` are **required**; omitting them fails. `computed`
  is replaced: **omitting it or passing `null` clears computed formulas** (re-send to preserve). `sampleData` and
  `changelog` omitted are **preserved**; `schemaVersion` omitted defaults to `2`. Only `draft` versions are
  writable; otherwise `409 template_version_not_draft`. Response `200` includes `versionId`, `status`,
  `pageFormat`, `paginationMode`, `schemaHash`, `varCount`, `changelog`, `warnings[]`, `updatedAt`.

## End-to-end authoring workflow

1. **Discover / read.** `GET /api/v1/templates?status=all` (MCP `list_pdf_templates`; defaults to
   `status=enabled`, `limit` 1..=100 default 50) → `GET /api/v1/templates/{id}` (MCP `get_pdf_template`;
   once launched this returns the active schema, not the draft) → `GET /templates/{id}/versions` (MCP
   `list_pdf_template_versions`, ≤ 25) → `GET /templates/{id}/versions/{version_id}` (MCP
   `get_pdf_template_version`: full `layout`, `variables`, `computed`, `inputSchema`, `sampleData`,
   `referencedAssets`, `changelog`). Read before updating so you can re-send complete state.
2. **Create the draft and write the definition.** `POST /api/v1/templates`, starting from `examples/` or a
   library clone (`sourceLibraryId`). Fix save-time errors: `422 template_schema_invalid` (`errors: [{ path,
   code, message }]`), `400 typst_inline_forbidden`, `400 asset_not_found`, `400 invalid_template_params`; fix
   non-blocking `warnings[]` (`undeclared_variable`, `unsupported_field`) too.
3. **Preview SVG** — `POST /api/v1/templates/{id}/versions/{version_id}/preview` (MCP
   `preview_pdf_template_version`), body `{ "format": "svg", "data": { ... } }`. `format` omitted or `"svg"`
   (anything else → `400 invalid_template_params`); `override` is rejected on `/api/v1/*`; `data` is an optional
   single object (omitted/null → version `sampleData`, else generated sample; non-object → `400
   invalid_template_params`). Returns `{ requestId, versionId, pages: [{ page, svg, widthPt, heightPt }],
   totalPages, truncated, warnings, renderMs }`, truncating at **30 pages**. Zero PDF quota, **30 runs/hour/
   workspace** (`429 preview_rate_limit_exceeded`), audit-logged; preview data uses the permissive Standard
   image policy.
4. **Console publish + enable (human).** Ask a human to publish the draft and enable the template; first
   publish auto-enables. Afterwards `GET /api/v1/templates/{id}` reports `status: "enabled"` + `activeVersionId`.
5. **Validate data, then render (production).**
   - `POST /api/v1/validate` (MCP `validate_render`; scope `render` or `templates:read`): body `{ "templateId",
     "versionId"?, "data": { ... }, "strict"?: false, "batchToken"?: null }`. Pure-CPU dry run of schema,
     computed, bind, image policy, remote-image count; 0 quota, no audit log; returns `recordCount`,
     `remoteImages`, `tempAssets`, `unknownFields`, `billed: false`. Requires enabled + active version.
   - `POST /api/v1/render` (MCP `render_pdf`): body `{ "templateId", "versionId"?, "batchToken"?, "data": { ... },
     "filename"?, "output"?: "stream" }`. `data` is a single object; 1 PDF quota on success; ≤ **50** pages per
     sync render; `output` is `"stream"` (PDF bytes / MCP embedded resource) or `"artifact"` (JSON + 15-minute R2
     URL; artifact expires in 24 h). See [pdfpost-api](../pdfpost-api/SKILL.md).
6. **Iterate or version.** Further edits happen on the single existing draft; `POST .../versions` (direct
   `layout` or `sourceVersionId`) creates a new draft when none exists, then a human publishes.

Endpoint/scope map, curl and MCP sequences: [references/workflows.md](references/workflows.md). Useful response
fields: `inputSchema` (closed JSON Schema 2020-12, `additionalProperties: false` at every level), `schemaHash`,
`varCount`, `pageFormat` (`a4_portrait | a4_landscape | letter_portrait | label | custom`), `paginationMode`
(`flow` if any flow page; else `hybrid` if any fixed page has a top-level `paginate: true` table; else `fixed`).
Invalid `status`/`category` → `400 invalid_template_params`; missing scope → `403 insufficient_scope`.

## Layout and elements in 60 seconds

- **Unit** (`unit`): `mm` (default) | `cm` | `pt` | `px` (0.75 pt) | `in`. Geometry, margins, gaps, padding,
  radius, stroke width, table paddings scale with `unit`; **font sizes are always pt**; `letterSpacing` is em;
  `lineHeight` is a multiplier; `paragraphSpacing` is em.
- **Page** (`pages[]`, 1..=50): `layout: "fixed"` (default) or `"flow"`; optional `width`/`height` inherit `page`
  (resolved 10..=5000 pt); `background: { fill?, image?: { src, fit? } }`; `gap`; `elements`.
  - **`flow`**: elements stack vertically with `gap` and auto-paginate; margins `marginTop/Bottom` (default 14 mm)
    and `marginLeft/Right` (default 15 mm), clamped to 40% of the dimension; `x`/`y` ignored; `bleedX`/`bleedTop`
    on a top-level flow element extends it into the margins (pair with internal padding).
  - **`fixed`**: absolute `x`/`y`/`w`/`h` canvas, margin 0. A fixed page with **exactly one** top-level
    `paginate: true` table upgrades to **hybrid**: elements above the table stay fixed, the table flows across
    pages, elements with `y >= table.y + table.h - 0.5` (pt) become non-breakable bands after the table, and
    `repeatOnPages` elements repeat on every generated page. Two paginating tables → `422 multiple_paginating_tables`.
  - `repeatOnPages: true` on a top-level element replicates it on every page (`repeatLayer: "background"` default,
    or `"foreground"`); in flow pages repeating elements sit at their `x`/`y` page coordinates (watermark/header/
    footer). Only top-level `page.elements` participate.
- **Elements** — 5 tenant types, case-sensitive camelCase: `text`, `image`, `shape`, `table`, `stack`; `type:
  "typst"` is rejected. Every element accepts flat frame fields `x`, `y`, `w`, `h`, `rotate`, `flex`, `bleedX`,
  `bleedTop`, `visible`, `repeatOnPages`, `repeatLayer`; editor-only `id`/`locked` are ignored. Falsy `visible`
  prunes the element (string `"false"` is falsy; string `"0"` is truthy).
  - **`text`**: `content` (string or `TextRun[]`; `\n\n` = paragraph, `\n` = line break), `size` pt (12,
    1..=2000), `minSize`, `weight` (named or 1..=1000), `style`, `color`, `align`, `vAlign`, `lineHeight`,
    `paragraphSpacing`, `letterSpacing`, `font`, `overflow` (`visible|clip|shrink`).
  - **`image`**: `src`, `fit` (`cover` default | `contain` | `stretch`), `radius`; empty/unresolved `src` prunes
    the element; set `w`/`h` in flow layout.
  - **`shape`**: `shape` (`rect` default | `ellipse` | `line`), `fill`, `stroke` (`{ color, width?, dash? }`), `radius`.
  - **`table`**: `data` (array variable path, default `"items"`), `paginate` (true), `repeatHeader` (true), `font`,
    `headerStyle`, `rowStyle`, `columns` (1..=50: `{ header, width, align, cell }`). `cell` binds **per row**
    (`{{field}}`, `{{_index}}`, root vars visible); `header` binds to root. Widths: `"auto"`, `"<n>fr"`, or positive
    numbers (all-numeric ⇒ proportions of table width).
  - **`stack`**: `direction` (`vertical` default | `horizontal`), `gap`, `padding` (number or `{ top, right, bottom,
    left }`), `fill`, `stroke`, `radius`, `align` (`stretch` default | `start` | `center` | `end`), `breakable`
    (false), `children`. Horizontal children use `flex` (fr), `w`, or auto; an empty `stack` + `flex: 1` is a spacer.

Every property, default, enum, and rendering behavior: [references/template-json.md](references/template-json.md).

## Variables, bindings, computed

- **Variables**: exactly 6 types — `string`, `number`, `boolean`, `image`, `color`, `array`; dynamic `object` is
  forbidden. Static dotted keys up to 3 segments (`consignee.name`), no parent/child conflicts. Each `array`
  declares either `itemFields` (1..=60, no nested arrays, keys ≤ 2 segments) or `itemType` (scalar). `default` is
  validated against its own constraints; `required` + no default → error when missing. `""` is **present** for
  `string`, **missing** for all other types.
- **Biting limits**: `maxLength` 1..=1024 and runtime strings are also capped at **1024 bytes** (a 400-char CJK
  string of 1200 bytes fails even with `maxLength: 1024`); `label` ≤ 64; `description` ≤ 240; `enum` ≤ 100;
  `minItems`/`maxItems` ≤ 500; `itemMaxLength` ≤ 1024; ≤ 200 vars.
- **Bindings (controlled Shopify Liquid, Tier 1 + Tier 2)**: any string containing `{{` or `{%` runs through
  the controlled Shopify Liquid engine. Supports `{{ expr | filter }}`, whitespace control (`{{- -}}`, `{%- -%}`), comments
  (`{% comment %}...{% endcomment %}`, `{% # ... %}`), Tier 1 `if`/`elsif`/`else`/`unless`/`case`/`when`, Tier 2
  `assign`, bounded `for`/`break`/`continue`/`forloop.*`, `empty`/`blank`, right-associative `and`/`or`, and
  **33 built-in filters** (`default`, `upcase`, `downcase`, `capitalize`, `strip`, `lstrip`, `rstrip`, `replace`,
  `remove`, `append`, `prepend`, `truncate`, `slice`, `split`, `round`, `floor`, `ceil`, `abs`, `plus`, `minus`,
  `times`, `divided_by`, `modulo`, `number`, `join`, `size`, `first`, `last`, `map`, `compact`, `sort`, `reverse`,
  `date`). Strict tag allowlist (no `include`/`render`/`capture`/`raw`/`liquid`/`echo`); no parentheses outside
  `(start..end)` ranges. `_index` exists only in table rows. A lone `{{ expr }}` preserves native JSON type;
  anything else renders a string. Non-image bound strings are capped at **1024 bytes**; image `src` bindings allow
  **512 KiB**. Limits: `MAX_BLOCK_DEPTH = 8`, `MAX_LOOP_STEPS = 500`, `MAX_RANGE_LEN = 100`, `MAX_ASSIGNS = 32`,
  `MAX_SPLIT_ITEMS = 1024`. Undeclared variables are non-blocking `warnings[]` at save time.
- **Computed**: `{ "row": { "<arrayVar>": { "<field>": "expr" } }, "root": { "<field>": "expr" } }`. Row targets
  must be declared `array` variables with `itemFields`; row/root output names cannot collide with raw input names.
  Row formulas see the current row, root variables, and `_index` (1-based); the target array itself is not in scope
  while its rows evaluate. Root formulas run after all rows and may reference earlier root formulas. 7 functions:
  `round(x, digits?)`, `abs(x)`, `min(...)`, `max(...)`, `clamp(x, lo, hi)`, `count(arr)`, `sum(arr, field)`.
  `+ - * /` are numeric only (`+` never concatenates strings); `/0` → `0`; `NaN`/`Infinity`/`-0` → `0`. Limits:
  ≤ 100 formulas, ≤ 512 chars each, AST depth ≤ 16, nodes ≤ 256.

Details: [references/liquid-bindings.md](references/liquid-bindings.md), [references/expressions.md](references/expressions.md).

## Image and asset policy

- **Template-owned (scene `src`, variable `default`, and `sampleData`)**: `builtin:<slug>/<rel>` and `asset:<sha256>` (workspace
  ownership checked; missing → `400 asset_not_found`) are allowed; inline `data:` URLs of any size are **forbidden**
  (`422 template_schema_invalid` with code `inline_data_url_forbidden`); `tmp:` rejected at save; static `https://` passes
  save but fails data-plane render.
- **Runtime `data` on `/api/v1/validate` or `/api/v1/render` (TempOnly)**: image values must be
  `tmp:{batchId}/{fileId}.{webp|svg}` + `batchToken`; `asset:`, `builtin:`, `data:`, `https:` →
  `400 temp_asset_protocol_forbidden`. Preview (Standard) accepts `asset:`/`builtin:`/`data:`/`tmp:`/allow-listed
  `https:` in preview data; `/api/public/render` accepts only `data:`/`builtin:`.
- **Persistent workspace image upload is available on Open API / MCP (`templates:write`, 30 req/min/ws).** Call `POST /api/v1/templates/assets/upload-token` (MCP `create_pdf_template_asset_upload_token`) with `{ contentType, contentLength }` (static `image/webp` or sanitized `image/svg+xml`, unified ≤ 5 MiB), `PUT` raw bytes to `uploadUrl` with exact `requiredHeaders` (120 s TTL), then call `POST /api/v1/templates/assets/confirm` (MCP `confirm_pdf_template_asset_upload`) to receive `assetRef` (`asset:<sha256>`). Deleting (`DELETE /api/templates/assets/{sha256}`) and preview-proxying (`GET /api/templates/assets/{sha256}`) remain console-only. You can also reference `builtin:...` (`builtin:common/logo.svg`, `builtin:certificate/assets/seal.svg`, `builtin:certificate/assets/border.svg`, `builtin:ticket/assets/barcode.svg`, `builtin:card/logo.svg`).
- Dynamic per-render images (photo/signature) are uploaded as static WebP or sanitized SVG (≤ 5 MiB) via
  `POST /api/v1/render/batch-token` (MCP `create_render_batch_token`; 1..=200 files, `image/webp` or `image/svg+xml`, exact
  `contentLength`) and referenced as `tmp:{batchId}/{fileId}.{webp|svg}` in `data` with the returned `batchToken`.
- Asset checks: uploaded WebP/SVG **unified ≤ 5 MiB**, WebP ≤ 40 MP (static, exact RIFF length), magic-byte sniffed; SVG rejects `<!DOCTYPE`/`<!ENTITY`,
  `<script>`, `<foreignObject>`, `on*`, `javascript:`/`vbscript:`, external `href`/`url(...)`, `@import`.
  Remote `https://` fetch is off by default and never available on the tenant data plane. Full detail:
  [references/assets-and-images.md](references/assets-and-images.md).

## Hard rules and limits (fast list)

- Workspace templates are **scene only**: no `kind: "typst"`, no `type: "typst"` element, no dynamic `object` variables.
- Save-time: assembled scene (`layout` + `variables` + `computed` + `schemaVersion` + `kind`) ≤ **2 MiB**;
  `sampleData` object ≤ **512 KiB**; `changelog` ≤ 500; `name` 1..=80; `description` ≤ 500. **Effective request-body
  cap is ~2 MiB**: the Open API server currently enforces a default 2 MiB JSON body limit, so requests larger than
  2 MiB are rejected at the HTTP layer (413) even though 8/32 MiB are documented; keep the whole request body
  comfortably below 2 MiB (assembled scene + sampleData + envelope).
- Structure: `pages` 1..=50; top-level elements ≤ 2,000 per page; total recursive elements ≤ 5,000; stack depth
  ≤ 12; resolved page width/height 10..=5,000 pt; table columns 1..=50; ≤ 1 paginating table per fixed page.
- Geometry/runtime: `x,y,w,h,rotate` finite and `|v| ≤ 100,000`; text `size` 1..=2000; `lineHeight` 0.5..=5.0.
  Margins > 40% of the page dimension are **clamped** at render, not rejected; `paragraphSpacing` clamps to
  0..=5; `minSize` clamps to 1..=size. Column widths ≤ 0 and malformed `builtin:` paths are **not** caught at
  save time — they fail at render (`500 render_failed` / `400 asset_invalid_format`).
- Output: sync render ≤ **50** pages; each async batch record ≤ **100** pages; SVG preview truncates at **30**
  pages (`/api/public/render` also ≤ 30); preview rate limit **30/hour/workspace**; version list ≤ 25; template
  logs ≤ 100 rows clipped to plan retention. Template count: Free **10** PDF templates; Pro/Business unlimited
  (`403 template_quota_exceeded` + `upgradeUrl`; old docs saying Free 3 are stale). Runtime data: undeclared
  fields are dropped unless `strict: true` on `/api/v1/validate`; ≤ 50 field errors; all-or-nothing.
- Variable keys may contain hyphens (`tax-rate`), but computed formulas cannot reference them — the expression
  lexer treats `-` as subtraction (`tax-rate * 2` silently means `tax - (rate * 2)` → `0`). Use underscores.
- `{{...}}` only works in strings; it cannot inject objects/arrays or Typst code. User data is never interpolated
  into Typst source. Preview is SVG only on `/api/v1/*` and rejects inline `override` (console preview also
  accepts PDF and `override`).

Full limits, error codes, causes, and fixes: [references/validation-and-limits.md](references/validation-and-limits.md).

## Validation checklist (before saving / previewing)

1. **Shape**: `schemaVersion: 2`; `layout` has `unit`, `page`, `fonts`, `pages`; `variables` and `computed` are siblings; `pages` is 1..=50.
2. **Pages**: each has `elements`; fixed pages use `x/y/w/h`; a fixed page has at most one `paginate: true` table; flow pages do not rely on `x/y`.
3. **Variables**: types among the 6; dotted keys valid and non-conflicting; each array has exactly one of `itemFields`/`itemType`; `maxLength` ≤ 1024 and default strings ≤ 1024 bytes; `default` satisfies its own constraints; labels/descriptions within limits.
4. **Bindings**: every `{{ ... }}` / `{% ... %}` path root exists in `variables`, `computed`, `assign`, or `for` (or `_index` / `value` / in-loop `forloop`); use only the 33 built-in filters and allowlisted Liquid tags; block nesting ≤ 8 and loop steps ≤ 500; guard optional strings with `!= blank` and numeric zeroes with `!= 0`; rendered non-image strings ≤ 1024 bytes; `cell` templates use row/root scope.
5. **Computed**: row targets are `itemFields` arrays; no output/input name collisions; formulas ≤ 512 chars, acyclic, only the 7 builtins and allowed operators; no hyphenated identifiers.
6. **Elements**: only `text|image|shape|table|stack`; enums/ranges valid; tables have 1..=50 columns and positive widths; images resolved (`builtin:` path valid or real `asset:`).
7. **Data**: `sampleData` matches `inputSchema` (types, required, min/max, minItems/maxItems, enum, color, image policy); `items` respects `minItems`/`maxItems`.
8. **Preview**: save the draft, then `POST .../preview` with `data`; inspect every page, `warnings`, and `truncated`; repeat with an edge-case payload (empty optionals, long strings, 0 discount, 100+ rows).
9. **Hand-off**: tell the user the template is `unlaunched`; ask them to publish and enable it in the console before `/api/v1/render` will work.

## Gotchas

- **`layout.computed` / `layout.variables` are ignored**; put them at top level. **`layout` + `sourceLibraryId`
  together** → `400 invalid_template_params`. **Omitted `computed` clears formulas** on a draft update; re-send it.
- **`list_pdf_templates` hides unlaunched templates** unless `status=all`; **`get_pdf_template` shows the active
  schema once launched**, not your draft.
- **Undeclared bind variables only warn**; they render as empty/null strings or pruned images/elements. Check
  `warnings[]` and preview. **`maxLength` and the runtime string cap are 1024** (UTF-8 bytes for runtime strings).
- **Three distinct truthiness rules**: in Liquid tags (`{% if %}`), **only `null`/`nil` and `false` are falsy**
  (`""` and `0` are truthy — use `!= blank` and `!= 0`). Element `visible` uses `visible_truthy` (`null`, `false`,
  `0`, `NaN`, blank strings, `"false"`, `[]`, `{}` are falsy; `"0"` is truthy). `computed` uses its own independent
  local `truthy`. `""` for a required `string` is accepted (present); `""` for other types means missing.
- **`columns[].cell` is bound per row, not at page level**; don't put `{{ _index }}` or row fields in `header`/`data`.
  **`asset:` refs must already exist** in the workspace or save fails `400 asset_not_found` (upload via Open API/MCP `templates:write` or the console first).
  **Liquid `and`/`or` have equal precedence and are right-associative**, and parentheses are forbidden outside `for`
  ranges; put complex arithmetic/aggregations in `computed`.

## References

| Read when… | File |
| --- | --- |
| You need the complete Scene JSON v2 schema: page/element properties, defaults, enums, layout rules, tables, stacks, backgrounds, repeating elements | [references/template-json.md](references/template-json.md) |
| You are writing/debugging controlled Shopify Liquid bindings (`{{ ... }}`, `{% if %}`, `{% for %}`, `{% assign %}`, 33 filters, `visible`, row scope) — or `computed` formulas, operator/function semantics, scoping, cycles | [references/liquid-bindings.md](references/liquid-bindings.md) · [references/expressions.md](references/expressions.md) |
| You need to choose image references, understand the asset pipeline, builtin catalog, `tmp:` WebP flow, or image/SVG limits | [references/assets-and-images.md](references/assets-and-images.md) |
| You are fixing a validation error, checking a numeric limit, or need error codes with causes/fixes | [references/validation-and-limits.md](references/validation-and-limits.md) |
| You need concrete curl/MCP sequences for every draft and render step, the endpoint map, and scope table | [references/workflows.md](references/workflows.md) |
| You want a copy-ready starting point, or endpoint/scope/auth/batch/retry details | [examples/README.md](examples/README.md) (`minimal-invoice.json`, `invoice-with-items-table.json`, `certificate-fixed-layout.json`, `hybrid-invoice-table.json`) · [pdfpost-api](../pdfpost-api/SKILL.md) |
