# Validation, Limits, and Errors

**When to read this:** you are fixing a validation failure, checking whether a number/field is within
limits, need the exact error code/cause/fix, or want to know which validation layer runs at which
stage.

All numbers below were verified against the current Rust source (`pdfpost-pdf`, `pdfpost-api`) and
`plans.toml`; plan/quota tables live in
[`../pdfpost-api/references/limits-and-plans.md`](../../pdfpost-api/references/limits-and-plans.md).

## 1. Validation layers and where they run

| Layer | What it validates | Runs on | Failure shape |
| --- | --- | --- | --- |
| **L1 — Static template** | JSON structure, variable schema, computed formulas, bind syntax, element/geometry rules, static asset refs, size caps, ownership of referenced `asset:` hashes | Any save/validate/compile: `POST/PUT /api/v1/templates*`, console save, console `/validate`, `/preview`, `/render` (compiled cache miss) | `422 template_schema_invalid` with `errors: [{path, code, message}]` (≤ 50) or `400 typst_inline_forbidden`; non-blocking `warnings[]` on save; asset ownership failure → `400 asset_not_found` |
| **L2 — Input data** | Closed variable schema: presence/required/defaults, types, constraints, closed projection, image protocol policy | `/validate`, `/render`, `/render/batch`, `/preview`, console validate/preview, delivery | `422 schema_validation_failed` with `fields: [{path, code, error}]` (≤ 50); protocol violations → `400 temp_asset_protocol_forbidden` (TempOnly) or `400` public equivalents |
| **L3 — Media / assets** | Magic sniff, size, 40 MP pixel bomb (PNG/JPEG/GIF/WebP), SVG sanitization, remote fetch SSRF/timeouts, temp WebP statics | Asset fetch at preview/render; upload confirm; temp WebP fetch; target validation | `400 asset_invalid_format`, `413 asset_too_large`, `400 asset_not_found`, `400 asset_remote_disabled`, `400 asset_ssrf_blocked`, `400 remote_image_limit_exceeded`, `400 temp_asset_*` |
| **L4 — Lifecycle / quota** | Enabled + active version, version publication status, RBAC, plan template quota, rate limits, batch/page limits | Render/validate/deliver/preview endpoints; console writes | `400 template_disabled`, `400 template_version_not_published`, `403 template_quota_exceeded`, `403 insufficient_scope`, `429`, `400 page_limit_exceeded` / `batch_limit_exceeded` |
| **L5 — Render/typst** | Scene resolution and Typst compilation; output page cap | Preview/render | `500 render_failed`, `422 typst_compile_error`, `400 page_limit_exceeded`, `504 render_timeout`/`render_queue_timeout` |

Preview also runs L1 + L2 + L3 + render (it does not require enabled/active; zero quota; 30/h/ws).
`/api/v1/validate` requires enabled + active (L4), runs L1 + L2 (TempOnly) + computed + bind + media
ref counting + asset existence, but does not render or fetch remote images.

## 2. Numeric limits (verified)

### 2.1 API / payload / template metadata

| Limit | Value | Source |
| --- | --- | --- |
| `name` | 1..=80 Unicode chars after trim | `pdfpost-api/src/templates.rs` `MAX_TEMPLATE_NAME_LEN` and name validation |
| `description` | ≤ 500 Unicode chars after trim | `pdfpost-api/src/pdf_templates/mod.rs` `MAX_TEMPLATE_DESC_LEN` |
| `category` | `trade \| logistics \| finance \| general \| other` | `pdfpost-api/src/templates.rs` `ALLOWED_CATEGORIES` |
| `changelog` | ≤ 500 Unicode chars | `pdfpost-api/src/templates.rs` `MAX_CHANGELOG_LEN` |
| `sampleData` | JSON object, serialized ≤ 512 KiB | `pdfpost-api/src/templates.rs` `MAX_SAMPLE_DATA_BYTES`; `pdfpost-pdf/src/schema/mod.rs` |
| Assembled scene (`layout`+`variables`+`computed`+`schemaVersion`+`kind`) | serialized ≤ 2 MiB | `pdfpost-pdf/src/schema/mod.rs` `MAX_SCENE_JSON_BYTES` (checked in `parse_template_definition`) |
| `schemaVersion` | integer ≥ 1; default 2 | `pdfpost-api/src/pdf_templates/schema_codec.rs` `assemble_scene_v2_json`; UI/MCP recommend 2 |
| Template list `limit` | 1..=100 (default 50; clamped) | `pdfpost-api/src/pdf_templates/data_plane.rs` `discover_templates_v1` |
| Version list | hard cap **25** (no pagination) | `pdfpost-api/src/pdf_templates/data_plane.rs:965`; `open_api.md` §5.4 |
| Template logs | default 20, hard cap **100**, clipped to plan retention | `pdfpost-api/src/pdf_templates/versions.rs` recent-logs handler; `open_api.md` §5.9 |
| Preview rate limit | **30 / hour / workspace** → `429 preview_rate_limit_exceeded` | `pdfpost-api/src/templates.rs` `PREVIEW_RATE_LIMIT_PER_HOUR`; `versions.rs` |
| Preview page output | truncates at **30** pages (`truncated: true`) | `pdfpost-pdf/src/service.rs` `DEFAULT_MAX_PREVIEW_PAGES`; `PDF_MAX_PREVIEW_PAGES` env |
| Sync render output pages | ≤ **50** (`400 page_limit_exceeded` with `actualPages`/`maxPages`) | `pdfpost-pdf/src/service.rs` `DEFAULT_MAX_OUTPUT_PAGES_SYNC`; `data_plane.rs` |
| Async batch record output pages | ≤ **100** | `pdfpost-pdf/src/service.rs` `DEFAULT_MAX_OUTPUT_PAGES_ASYNC`; `pdfpost-worker/src/batch_render.rs`, `email_deliver.rs` |
| Public render | ≤ **30** pages; 1 record; `20 rpm/IP` | `pdfpost-api/src/pdf_templates/public_plane.rs` `PUBLIC_MAX_RENDER_PAGES`, `PUBLIC_MAX_RECORDS` |
| Engine input page guard | > 200 resolved pages in one compile → `page_limit_exceeded` | `pdfpost-pdf/src/scene/mod.rs` `MAX_INPUT_PAGES` |
| Validation errors returned | ≤ 50 field errors / static issues | `pdfpost-pdf/src/schema/mod.rs` `MAX_VALIDATION_ERRORS` |
| **Effective API JSON body limit** | **≤ 2 MiB (2,097,152 bytes)** — Axum default `DefaultBodyLimit` is not overridden in `pdfpost-api`; larger bodies are rejected at the HTTP layer (413, Axum rejection, likely not the app error envelope) | Axum 0.8 `axum-core` `DEFAULT_LIMIT = 2_097_152` (`ext_traits/request.rs:319`); no `DefaultBodyLimit`/body-limit layer in `pdfpost-api/src/lib.rs`; AGENTS.md §4.7 |
| MCP request body | default 36 MiB (`PDFPOST_MCP_MAX_BODY_BYTES`, 1 KiB..64 MiB) — but MCP forwards to the API, so the ~2 MiB API body limit still applies to template create/update payloads | `pdfpost-mcp/src/lib/config.ts` |
| Sync/batch request body (documented, not currently in force at the API) | ≤ 8 MiB sync / ≤ 32 MiB batch are documented contract limits and **32 MiB is the worker/R2 stored-payload read cap** (`StoredBatchPayload`); the un-overridden 2 MiB Axum JSON limit binds first on actual HTTP requests — do not send > 2 MiB in one request | `architecture/13` §3.2; `architecture/designs/pdf_render_jobs.md`; `pdfpost-worker`; AGENTS.md §4.7 |

> **Practical payload budget:** the HTTP body limit (2 MiB) and the assembled-scene limit (2 MiB) are
> separate checks, and the request body also carries `sampleData` (≤ 512 KiB), `changelog`, and JSON
> envelope. A request that passes the scene check can still hit HTTP 413 if body > 2 MiB. Keep
> `layout` + `variables` + `computed` + `sampleData` + envelope comfortably below 2 MiB (target ≤ 1.9 MiB)
> unless the deployment explicitly raises the Axum body limit. MCP callers: the MCP server accepts up to
> 36 MiB, but the forwarded API request is still subject to the ~2 MiB API body limit.

### 2.2 Scene / element limits (`pdfpost-pdf`)

| Limit | Value | Source |
| --- | --- | --- |
| `pages` count | 1..=50 | `schema/mod.rs` `MAX_TEMPLATE_PAGES` |
| Top-level elements per page | ≤ 2,000 | `scene/mod.rs` `MAX_ELEMENTS_PER_PAGE`; `static_check.rs` |
| Total recursive elements (all pages, incl. stack children) | ≤ 5,000 | `schema/mod.rs` `MAX_ELEMENTS_TOTAL` |
| Stack nesting depth | ≤ 12 (13 levels rejected) | `static_check.rs` `depth > 12` |
| Page size (resolved, pt) | 10..=5000 (both width & height) | `static_check.rs`; `scene/resolve.rs` |
| Geometry `x,y,w,h,rotate` | finite, `|v| <= 100000` | `static_check.rs` (skips bind strings); `scene/resolve.rs` |
| Margins | defaults 14 mm top/bottom, 15 mm left/right; clamped to 40% of dimension at render (not rejected statically) | `scene/resolve.rs` |
| Text `size` | 1..=2000 pt | `static_check.rs` (static numeric); `scene/resolve.rs` |
| Text `lineHeight` | 0.5..=5.0 — static error `invalid_line_height` when numeric and outside range; also defensively clamped at render | `static_check.rs`; `scene/resolve.rs` |
| Text `paragraphSpacing` | clamped to 0..=5.0 at render (not statically validated) | `scene/resolve.rs` |
| Text `minSize` | clamped at render to `1..=size` (not statically validated) | `scene/resolve.rs` |
| Text `letterSpacing` | finite only (no range) | `scene/resolve.rs` |
| Table columns | 1..=50 | `static_check.rs`; `scene/resolve.rs` |
| Paginating tables on a fixed page | ≤ 1 | `static_check.rs` `multiple_paginating_tables` |
| Inline `data:image/...` in static scene | ≤ 4 KiB (`4,096` bytes) | `schema/mod.rs` `MAX_INLINE_DATA_URI_IN_SCENE_BYTES` |
| Gradient stops | ≥ 2; offset `0..=1`; valid hex | `scene/mod.rs` `check_paint` |
| Hybrid below-band clustering threshold | 12 pt; table below boundary tolerance 0.5 pt | `scene/resolve.rs` `BAND_GAP_THRESHOLD_PT` |

### 2.3 Variables / schema limits

| Limit | Value | Source |
| --- | --- | --- |
| Variable types | `string \| number \| boolean \| image \| color \| array` only | `schema/types.rs` `VarType`; `schema/mod.rs` raw scan |
| Variables count | ≤ 200 | `schema/mod.rs` `MAX_VARIABLES` |
| Variable key | 1..=128 chars; 1..=3 dot segments; segment `^[A-Za-z_][A-Za-z0-9_-]{0,63}$` | `schema/compile.rs` |
| `itemFields` | 1..=60 fields; keys 1..=2 dot segments; no nested arrays | `schema/mod.rs` `MAX_ITEM_FIELDS`; `schema/compile.rs` |
| Array length | `minItems` default 0; `maxItems` default 500; `maxItems` must be 1..=500; `minItems <= maxItems` | `schema/mod.rs` `MAX_ARRAY_ITEMS`; `schema/compile.rs` |
| `enum` | 1..=100 entries; each matching the declared type | `schema/mod.rs` `MAX_ENUM_CHOICES` |
| `itemEnum` | 1..=100 entries matching `itemType` | `schema/compile.rs` |
| `label` | ≤ 64 chars | `schema/compile.rs` |
| `description` | ≤ 240 chars | `schema/compile.rs` |
| `maxLength` | **1..=1024** (Unicode chars at runtime) | `schema/mod.rs` `MAX_STRING_LENGTH_CAP`; `schema/compile.rs` |
| `itemMaxLength` | 1..=1024 | `schema/compile.rs` |
| Runtime string hard cap | **1024 UTF-8 bytes** regardless of `maxLength` | `schema/runtime.rs` `s.len() > MAX_STRING_LENGTH_CAP` |
| Image string length | ≤ 512 KiB (`524,288` bytes) per image reference | `schema/mod.rs` `MAX_IMAGE_STRING_BYTES`; `bind.rs` `MAX_BOUND_IMAGE_STRING_BYTES` |

### 2.4 Bind and computed limits

| Limit | Value | Source |
| --- | --- | --- |
| `#if` nesting depth | ≤ 8 | `bind.rs` `MAX_IF_DEPTH` |
| Bound non-image string | ≤ 1024 UTF-8 bytes (at render) | `bind.rs` `MAX_BOUND_STRING_BYTES` |
| Bound image `src` string | ≤ 512 KiB (at render) | `bind.rs` `MAX_BOUND_IMAGE_STRING_BYTES` |
| Computed formulas total | ≤ 100 | `expr.rs` `MAX_FORMULAS` |
| Formula length | ≤ 512 chars | `expr.rs` `MAX_FORMULA_LEN` |
| AST nesting depth | ≤ 16 (flat same-precedence chains excluded) | `expr.rs` `MAX_AST_DEPTH` |
| AST node count | ≤ 256 | `expr.rs` `MAX_AST_NODES` |
| Computed field names | `^[A-Za-z_][A-Za-z0-9_]*$`, ≤ 64 chars | `expr.rs` `is_valid_computed_field_name` |

### 2.5 Asset / image limits

| Limit | Value | Source |
| --- | --- | --- |
| Raster image (PNG/JPEG/GIF/WebP) | ≤ 5 MiB (`5,242,880` B) | `pdfpost-pdf/src/assets.rs` `MAX_IMAGE_BYTES` |
| SVG | ≤ 1 MiB (`1,048,576` B) | `assets.rs` `MAX_SVG_BYTES` |
| Pixels (all raster types, incl. WebP) | ≤ 40,000,000 | `assets.rs` `MAX_PIXELS` |
| Remote images | ≤ 20 unique URLs/request; HTTPS only; 3 s timeout; no redirects; 5 MiB stream cap; 32 MiB/10 min cache (engine cache, unrelated to the 32 MiB batch payload) | `assets.rs`; `service.rs` |
| Temp WebP | ≤ 512 KiB (`524,288` B); ≤ 40 MP; non-animated; exact RIFF length; `image/webp` only | `pdfpost-api/src/r2_storage.rs` `MAX_TEMP_RENDER_WEBP_BYTES`; `render_batch_tokens.rs` |
| Temp files per batch | ≤ 200 WebP; `clientRef` ≤ 120 chars; `existingBatchToken` appends | `render_batch_tokens.rs` `MAX_TEMP_WEBP_FILES_PER_BATCH`, `MAX_CLIENT_REF_CHARS` |
| Batch-token TTLs | token 900 s; presigned PUT 120 s; rate 60 token requests/min/ws | `render_batch_tokens.rs` |
| Console asset upload | upload-token/delete 30 req/min/ws; token/PUT TTL 120 s; image MIME set + sizes above | `template_assets.rs`; `pdf_template.md` §6 |
| R2 CSV (console only) | ≤ 32 MiB, 1 per batch | `r2_storage.rs` `MAX_TEMP_RENDER_CSV_BYTES` |
| Workspace asset cache | 64 MiB `moka` (API resolver) | `pdfpost-api/src/pdf_templates/asset_resolver.rs` |
| Asset delete grace | 30 days soft-delete | `pdf_template.md` §6.4; `models/pdf_template.md` |

### 2.6 Plans, quota, and rate limits (`pdfpost-api/config/plans.toml`)

| Entitlement | Free | Pro | Business |
| --- | ---: | ---: | ---: |
| `pdf_monthly_limit` | 1,000 | 100,000 | 1,000,000 |
| `email_monthly_limit` | 0 | 100,000 | 1,000,000 |
| `max_pdf_templates` | **10** | unlimited (absent) | unlimited (absent) |
| `max_batch_size` | 10 | 100 | 200 |
| `rate_limit_rpm` (workspace, data plane) | 20 | 45 | 90 |
| `log_retention_days` | 7 | 30 | 90 |
| `allow_email_delivery` | false | true | true |
| `max_mail_channels` | 0 | 3 | 100 |
| `max_members` | 10 | 100 | 1,000 |

Other workspace/account limits: `max_active_api_keys = 50`, `max_mail_routing_rules = 50`,
`max_workspaces_per_user = 10`, `max_owned_free_workspaces = 1`. Current plans are only `free`,
`pro`, `business` (some MCP descriptions mention "Scale 1,000+"; not defined in `plans.toml`).
Free plan hitting the template cap → `403 template_quota_exceeded` with `maxPdfTemplates` and
`upgradeUrl`. Template preview is 30/h/ws; console version-diff is 60 rpm/ws; workspace RPM applies
to all `/api/v1/*` endpoints (429 `rate_limit_exceeded` with `retryAfterSecs`, `limitRpm`, `Retry-After`).

## 3. Static (Layer 1) issue codes

`422 template_schema_invalid` → `errors[]` entries `{ path, code, message }`. Codes
(`pdfpost-pdf/src/error.rs::issue_code`):

| Code | Cause / fix |
| --- | --- |
| `scene_too_large` | Assembled scene > 2 MiB — reduce pages/assets/styles; move large content out |
| `invalid_json_structure` | Wrong JSON type/shape (e.g. `layout` not object, `pages` malformed, bad `computed` type) |
| `invalid_var_spec` / `missing_var_type` | Variable definition not an object / missing `type` |
| `dynamic_object_forbidden` | `type: "object" \| "any" \| "map" \| "record"` — declare static dot paths or `itemFields` |
| `invalid_var_type` | Type not in the 6 allowed |
| `invalid_item_type` | `itemType` not a scalar (or `object`/`any`/`array`) |
| `too_many_variables` | > 200 variables |
| `invalid_key` | Variable key empty, > 128 chars, > 3 segments, or invalid segment |
| `path_prefix_conflict` | Leaf and namespace/duplicate conflict (`consignee` + `consignee.name`) |
| `label_too_long` / `description_too_long` | > 64 / > 240 chars |
| `invalid_max_length` | `maxLength` / `itemMaxLength` not in 1..=1024 |
| `invalid_bound` | Non-finite `min`/`max`, or `min > max` |
| `invalid_enum` | `enum`/`itemEnum` empty, > 100 entries, or entry type mismatch |
| `nested_array_forbidden` | `array` inside `itemFields` — flatten or use scalar fields |
| `invalid_array_bounds` | `maxItems` 0 or > 500, or `minItems > maxItems` |
| `invalid_item_fields` | `itemFields` empty or > 60 fields |
| `ambiguous_array_schema` | Both `itemFields` and `itemType` given |
| `missing_array_item_schema` | Neither `itemFields` nor `itemType` given |
| `invalid_default` | `default` fails its own type/constraints/enum/object shape/image-reference policy; `path` is `variables.<key>.default` and `message` is the underlying field error (e.g. bad/`tmp:` image default) |
| `too_many_formulas` | > 100 computed formulas |
| `invalid_computed_target` | `computed.row.X` not a declared array with `itemFields` |
| `invalid_field_name` | Computed output name invalid/too long |
| `computed_field_collision` | Computed output collides with input field / variable / namespace |
| `invalid_formula` | Formula syntax/arity/unknown function/length/depth/nodes/cycle |
| `invalid_unit` | `unit` not `mm\|cm\|pt\|px\|in` |
| `invalid_pages` | `pages` missing or not an array |
| `invalid_page_count` | `pages` empty or > 50 |
| `too_many_elements` | > 2,000 top-level elements on a page or > 5,000 total recursive |
| `invalid_page` | Page entry is not an object |
| `invalid_layout` | Page `layout` not `fixed`/`flow` |
| `invalid_page_size` | Resolved width/height outside 10..=5000 pt |
| `invalid_paint` | Invalid hex color, gradient < 2 stops, bad stop offset/color, invalid stroke color |
| `invalid_elements` | `elements` exists but is not an array |
| `multiple_paginating_tables` | > 1 top-level `paginate: true` table on a fixed page — use flow |
| `stack_depth_exceeded` | Stack nesting > 12 |
| `invalid_element` | Element entry not an object |
| `invalid_geometry` | `x/y/w/h/rotate` non-finite or `|v| > 100000` |
| `invalid_text_size` | Text `size` outside 1..=2000 pt |
| `invalid_line_height` | Text `lineHeight` outside 0.5..=5.0 |
| `invalid_style_value` | Bad enum for `align`, `vAlign`, `overflow`, `style`, `weight`, `repeatLayer`, `direction`, `align`, `shape`, `dash`, `fit` |
| `invalid_table_columns` | Table `columns` missing, empty, or > 50 |
| `invalid_element_type` | Element `type` not in `text, image, shape, table, stack` (and not `typst`) |
| `inline_image_too_large` | Static `data:image/...` > 4 KiB in scene |
| `invalid_bind_syntax` | Bad path, unknown filter, unclosed `{{`, unbalanced/too-deep `#if` |
| `invalid_image_ref` | Static scene `src`/background: `asset:` not 64 lowercase hex, or static `tmp:` (bad variable `default` image refs surface as `invalid_default` instead) |
| `typst_inline_forbidden` | (returned as `400 typst_inline_forbidden`, not in `errors[]`) `kind: typst` or a `type: "typst"` element, or `layout.kind: "typst"` |

Non-blocking save-time warnings (`warnings[]`): `undeclared_variable` (bind path not declared),
`unsupported_field` (legacy `margin`, text `text`, table `rows`, column `field`).

Not caught at save time (fail at render):

- malformed `builtin:` paths and unknown `builtin:` slugs/rels (`400 asset_invalid_format` /
  `400 asset_not_found`);
- static `https://` image refs (pass save; data-plane render → `400 temp_asset_protocol_forbidden`);
- table numeric column widths ≤ 0 or non-finite (→ `500 render_failed`);
- margins > 40% of page dimension (clamped, no error);
- `paragraphSpacing`/`minSize`/`letterSpacing` values out of documented ranges (clamped/used);
- unknown element/object properties (silently ignored, unless a legacy alias produces a warning).

## 4. Data (Layer 2) field error codes

`422 schema_validation_failed` → `fields: [{ path, code, error }]`, ≤ 50 errors. Batch inputs prefix
paths with `[i].`; item fields use `items[2].qty`; nested namespaces `consignee.taxId`.

| Code | Cause |
| --- | --- |
| `required` | Field missing/null (or `""` for non-string types) and no `default` |
| `type_mismatch` | Wrong JSON type: non-string for string/color/image; non-finite/non-number for number (numeric strings rejected); non-boolean for boolean; non-array for array; non-object item for `itemFields`; non-object root `data` |
| `max_length` | String exceeds `maxLength` (Unicode chars) or the implicit 1024-byte cap |
| `out_of_range` | Number below `min` or above `max` |
| `invalid_enum` | Value not in `enum` |
| `invalid_color` | Not `#rgb`, `#rgba`, `#rrggbb`, or `#rrggbbaa` |
| `invalid_image_ref` | Runtime `data` image value uses a scheme not allowed for the active policy / malformed ref |
| `remote_image_disabled` | `https://` image value when remote fetching is disabled |
| `array_too_short` / `array_too_long` | Array length outside `minItems`/`maxItems` (max 500) |
| `unknown_field` | Undeclared field when `strict: true` on `/api/v1/validate` (non-strict: silently dropped, listed in `unknownFields`) |

Protocol-level rejections (`400 temp_asset_protocol_forbidden`, `400 public_workspace_asset_forbidden`,
`400 public_remote_image_forbidden`, `400 temp_asset_*`) are thrown before field errors are
returned when a forbidden image scheme is used under TempOnly/PublicInlineOnly.

## 5. API error codes (template authoring and rendering)

| HTTP | `error` | Cause / fix |
| ---: | --- | --- |
| 400 | `invalid_template_params` | Name/description/category/changelog invalid; `layout` + `sourceLibraryId` both given; preview `format` ≠ `svg` or `override` supplied; invalid `status`/`category` query; preview `data` not an object; `sourceVersionId`/`layout` missing in create-draft; `schemaVersion < 1` |
| 400 | `invalid_render_params` | Missing/invalid `templateId`; `data` not an object (single render) or empty/non-object array; bad `output`; `filenameRule` invalid |
| 400 | `template_disabled` | Render/validate on an unlaunched/disabled template (needs `enabled=true` and active version) |
| 400 | `template_version_not_published` | Explicit `versionId` is a draft (or not active/published) |
| 400 | `typst_inline_forbidden` | `kind: "typst"`, `type: "typst"` element, or inline `typst`/`scene` on `/render` |
| 400 | `asset_invalid_format` | Bad magic/truncated header/unsafe SVG/non-base64 data URL; malformed `builtin:` path at render |
| 400 | `asset_not_found` | Missing/misowned `asset:<sha256>` (save or render), unknown `builtin:` path, missing workspace asset at preview |
| 400 | `asset_remote_disabled` / `asset_ssrf_blocked` | Remote images not configured / blocked by host, IP, scheme, redirect, or DNS policy |
| 400 | `remote_image_limit_exceeded` | > 20 unique remote URLs in one request |
| 400 | `temp_asset_protocol_forbidden` | Dynamic image value is not `tmp:...webp` on the data plane, or a remote/static `https://` image reaches a TempOnly render |
| 400 | `render_batch_token_invalid` / `temp_asset_not_found` / `temp_asset_invalid_webp` | Bad/expired/wrong-workspace batch token; missing/expired temp object; not a static WebP / bad RIFF / animated / > 40 MP |
| 400 | `batch_limit_exceeded` | Array/batch over plan `max_batch_size` (`maxBatchSize` included) |
| 400 | `page_limit_exceeded` | Output pages exceed 50 (sync) / 100 (batch) / 30 (public); `actualPages`, `maxPages` |
| 400 | `asset_upload_token_invalid` / `asset_upload_not_found` | Console upload token expired/tampered/wrong workspace; staging object missing (console-only flow) |
| 403 | `insufficient_scope` | Key lacks endpoint scope (`requiredScope` included) |
| 403 | `template_quota_exceeded` | Free plan template cap (10) reached; includes `maxPdfTemplates`, `upgradeUrl` |
| 403 | `forbidden` | Console RBAC restriction (console-only operations) |
| 404 | `not_found` | Template/version/source library/asset/job not found or cross-workspace |
| 409 | `draft_already_exists` | Template already has a draft; update it or publish/delete it in the console |
| 409 | `template_version_not_draft` | PUT/publish/delete on a non-draft version |
| 409 | `cannot_delete_only_draft` | Deleting the only draft of an unlaunched template (console) |
| 409 | `asset_in_use` | Deleting a workspace asset still referenced by a template (console) |
| 409 | `idempotency_key_payload_mismatch` | Same `Idempotency-Key` with a different payload |
| 412 | `temp_asset_etag_mismatch` | Temporary object changed after manifest verification |
| 413 | `asset_too_large` / `temp_asset_too_large` | > 5 MiB raster, > 1 MiB SVG, > 512 KiB temp WebP |
| 422 | `template_schema_invalid` | Layer 1 static validation failed — see §3 |
| 422 | `schema_validation_failed` | Layer 2 data validation failed — see §4 |
| 422 | `typst_compile_error` | Typst compilation diagnostics (rendering a definition that passed static checks; usually dynamic values out of range or engine issue) |
| 429 | `preview_rate_limit_exceeded` / `rate_limit_exceeded` / `quota_exceeded` | Preview 30/h/ws; workspace RPM (20/45/90); monthly PDF quota |
| 500 | `render_failed` | Render-time failures not otherwise classified: bound string > 1024 bytes, non-positive column width, element geometry resolved out of range, dynamic text size out of range, computed runtime error, missing image after binding, worker panic |
| 503 | `asset_storage_not_configured` / `artifact_write_failed` | R2 not configured / artifact upload failed (`billed: false`) |
| 504 | `render_timeout` / `render_queue_timeout` | Render exceeded timeout or concurrency queue timed out (`billed: false`) |

`GET /api/v1/templates/{id}` does **not** return `template_disabled` for unlaunched/disabled
templates; it returns metadata plus `status`. Only render/validate/deliver enforce the enable gate.

**HTTP extractor rejections (before handler validation)** are plain-text Axum responses, not the JSON error
envelope with an `error` code: invalid JSON → `400`, wrong/missing `Content-Type` → `415`, missing required
body fields or wrong JSON types (e.g. `PUT` without `layout`/`variables`, or `POST /templates` without `name`)
→ `422`, body over Axum's default 2 MiB limit → `413` ("Failed to buffer the request body: length limit
exceeded"). Handle these by fixing the request shape/body size.

The error table below covers application-level errors returned after the handler accepts the request.

## 6. Common authoring failures and fixes

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Save `422` `errors[].code: dynamic_object_forbidden` | `variables.x.type: "object"` | Declare static dot-path leaves (`x.a`, `x.b`) or `itemFields` |
| Save `422` `path_prefix_conflict` | `consignee` and `consignee.name` both declared | Keep only leaf paths |
| Save `422` `missing_array_item_schema` | `type: "array"` without `itemFields`/`itemType` | Add one |
| Save `422` `invalid_max_length` | `maxLength` > 1024 (e.g. 20000 copied from old docs) | Use ≤ 1024; split long text into multiple variables |
| Save `422` `invalid_bind_syntax` | `{{#if a > 0}}`, unknown filter, unclosed `{{`, > 8 nested #if, literal `{{` in prose | Move comparisons to `computed`; use allowed filters; avoid literal `{{` |
| Save `422` `invalid_formula` | Syntax error, unknown function, > 512 chars, > depth/nodes, cycle, hyphenated names | Fix formula; check topo order; rename to camelCase/snake_case |
| Save `422` `computed_field_collision` | Root computed name equals input variable or namespace | Rename output |
| Save `422` `multiple_paginating_tables` | Two `paginate: true` tables on one fixed page | Use `layout: "flow"` or set one `paginate: false` |
| Save `400 asset_not_found` | `asset:` hash not uploaded/owned in this workspace | Upload in console or use `builtin:` |
| Save `200` with `warnings: undeclared_variable` | Binding references a path not declared (typo or namespace missing) | Declare it or fix spelling; missing values render empty |
| Save `200` with `warnings: unsupported_field` | Used legacy `margin`, `text`, `rows`, or `field` | Use `marginTop/...`, `content`, `data`, `cell` |
| Preview renders blank / header only table | `data` path typo or empty array; `items` missing/empty | Check `table.data` and Layer 2 (`minItems`); validate with `/api/v1/validate` after publishing |
| Preview `data` rejected with `schema_validation_failed` | Data doesn't match schema (e.g. image value with `asset:`/`data:`) | For preview data, use `builtin:`/`asset:` or omit image fields and rely on `default` |
| Render `400 temp_asset_protocol_forbidden` | Passed `asset:`/`builtin:`/`data:`/`https:` for an image variable in `data` on `/render` | Use `tmp:...webp` + `batchToken`, or omit the field so the template `default` applies |
| Render `500 render_failed: bound string exceeds maximum length (1024 bytes)` | Text combines variables > 1024 bytes | Split into multiple text elements; each string is capped separately |
| Render `500 render_failed: table column width must be positive` | Column width 0/negative/non-finite | Use positive numbers or `"fr"`/`"auto"` |
| Render `400 asset_invalid_format` | Typo in `builtin:` path or corrupt image | Use catalog paths from [assets-and-images.md](assets-and-images.md) |
| Render `400 page_limit_exceeded` | Rows/pages produce > 50 pages | Reduce `maxItems`, content length, or rows per page; batch ≤ 100 |
| `400 template_disabled` on `/validate` or `/render` | Draft/unlaunched/disabled template | Preview while drafting; ask a human to publish and enable first |
| `409 draft_already_exists` on create version | Template already has a draft | `PUT` the existing draft or ask a human to publish/delete it |
| `409 template_version_not_draft` | PUT to active/published version | Create/find the draft; only drafts are writable |
| `409`/`404` on publish/enable/delete via API | Console-only endpoints | Ask a human to perform it in the console |
| HTTP `413` (plain rejection, no app error envelope) on template save | Request body exceeds Axum's default 2 MiB limit | Trim `layout`/`variables`/`computed`/`sampleData`; split content or move images to `builtin:`/`asset:`; target body ≤ 1.9 MiB |

## 7. Doc-vs-code discrepancies (follow code)

Older architecture text disagrees with the current implementation in these places; this skill follows
the code (and verified engine behavior):

| Old/doc claim | Current truth | Evidence |
| --- | --- | --- |
| `maxLength` allowed `1..=20000`; default hard cap 20,000 chars (`architecture/13` §2.2, §3.2) | `maxLength` / `itemMaxLength` are **1..=1024**; runtime rejects strings > **1024 bytes** even without `maxLength` | `schema/mod.rs:36`, `compile.rs:165-173`, `runtime.rs:224-231`; executed in validation harness |
| Free plan max **3** PDF templates (`architecture/13` §3.4, `pdf_template.md` §9, models) | Free **10**; Pro/Business unlimited | `pdfpost-api/config/plans.toml:26`; `workspace_templates.rs:106` |
| Margins `<= 0.4 × dimension` is a save-time (`422`) rule | Not statically checked; **clamped at render** | `static_check.rs` (no margin check); `scene/resolve.rs:525-544`; harness |
| Table numeric column width > 0 enforced at save | Not statically checked; fails at **render** (`500 render_failed`) | `static_check.rs:320-339`; `scene/resolve.rs:175-180`; harness |
| Malformed `builtin:` refs rejected at save by strict regex | Static check ignores invalid `builtin:`; fails at render (`400 asset_invalid_format`) | `static_check.rs:444-463`; harness |
| `paragraphSpacing ∈ [0,5]` etc. as save-time constraints | Clamped at render; not statically checked | `scene/resolve.rs:349-350`; harness |
| `max_pdf_templates` "Scale 1,000+"; Scale plan in some MCP descriptions | `plans.toml` defines only `free`, `pro`, `business` | `plans.toml` |
| `POST /api/v1/validate` response fields listed in `pdf_template.md` §7.3 omit `tempAssets` | Code returns `tempAssets: <count>` too | `data_plane.rs:1193-1205` |
| Sync body ≤ 8 MiB / batch body ≤ 32 MiB (`architecture/13` §3.2) | Documented contract limits: 32 MiB is the worker/R2 stored-payload read cap only, and the **effective API request body limit is Axum's default 2 MiB** (not overridden): >2 MiB is rejected at the HTTP layer (413). Keep template payloads + `sampleData` well under 2 MiB in total; MCP's 36 MiB acceptance does not raise the upstream API limit | Axum `axum-core-0.5.6/src/ext_traits/request.rs:319`; no body-limit layer in `pdfpost-api/src/lib.rs`; `pdfpost-mcp/src/lib/config.ts`; AGENTS.md §4.7 |
| Console preview PDF page limit not documented separately | Console `format: "pdf"` preview also uses `max_preview_pages` (30) as the output cap | `versions.rs:1905-1917` |
| `layout` described as containing variables/computed in some summaries | API splits them; assembled definition merges siblings and **removes** `layout.computed` | `schema_codec.rs:139-231`; harness |

## 8. Sources

- `pdfpost-pdf/src/schema/{mod.rs,types.rs,compile.rs,runtime.rs,static_check.rs,export.rs}`
- `pdfpost-pdf/src/{expr.rs,bind.rs,assets.rs,service.rs,engine.rs,error.rs,fonts.rs}`
- `pdfpost-pdf/src/scene/{mod.rs,model.rs,resolve.rs,assets.rs}`
- `pdfpost-pdf/tests/engine_and_schema_tests.rs`
- `pdfpost-api/src/pdf_templates/{schema_codec.rs,versions.rs,data_plane.rs,public_plane.rs,render_batch_tokens.rs,library.rs,asset_resolver.rs,workspace_templates.rs}`
- `pdfpost-api/src/{templates.rs,template_assets.rs,library_seed.rs,error.rs,config.rs,lib.rs}`
- `pdfpost-api/config/plans.toml`; `pdfpost-mcp/src/lib/config.ts`, `pdfpost-mcp/src/lib/mcp/tools/*.ts`
- `pdfpost-worker/src/{batch_render.rs,email_deliver.rs}`
- `architecture/13-pdf-generation-schema-validation-api-and-dataflow.md`; `architecture/apis/{pdf_template,open_api}.md`; `architecture/designs/pdf_render_jobs.md`
- Executed engine checks: see `examples/README.md` (137 assertions including examples and edge cases)
