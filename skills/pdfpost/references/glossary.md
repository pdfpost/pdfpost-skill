# PDFPost glossary

When to read this: you are unsure what a PDFPost term, status, identifier, or limit refers to. Most tasks do not need this file.

## Workspace, plans, and keys

| Term | Meaning |
| --- | --- |
| **Workspace** | The tenant boundary. Templates, jobs, mail channels, routing rules, API keys, quota, and logs all belong to one workspace. |
| **Plan** | `free`, `pro`, or `business`. Entitlements cover monthly PDF/email quota, batch size, RPM, template caps, log retention, email delivery, mail channels, and custom domain. |
| **Quota** | Monthly counters for successful renders (`pdf`) and deliveries (`email`). Reserved at submission and charged only when the operation succeeds; validation/preview and failed/synchronous-rejected work do not consume quota. A later hard bounce does not refund a delivered email. |
| **API key** | Secret `ppk_` + 43 base64url characters (47 total). Created/revoked in the console; shown once. Sent as `Authorization: Bearer ppk_...`; MCP also accepts `X-PDFPost-API-Key`. |
| **Scope** | Per-key permission. Every key includes `workspace:read` and at least one business scope: `workspace:overview`, `templates:read`, `templates:write`, `render`, `email`, `logs:read`. Missing scope → `403 insufficient_scope` with `requiredScope`. |
| **Source attribution** | Requests are classified as `api`, `agent`, or `console`. The MCP server sends `X-PDFPost-Source: mcp` and `User-Agent: PDFPost-MCP/<version>`, which PDFPost records as `agent`. |

## Templates and versions

| Term | Meaning |
| --- | --- |
| **PDF template** | A workspace-managed, versioned PDF definition: identity (`name`, `description`, `category`), `enabled` gate, an optional active version, an optional single draft, and schema metadata (`inputSchema`, `schemaHash`, `varCount`, `paginationMode`). |
| **Email template** | A workspace-managed, versioned email definition (Pro/Business): `subject`, `bodyFormat`, `bodyContent`, `variables` (email-owned only), attachment slots (`{pdfTemplateId, pdfVersionId?, filenameRule}`), routing binding (`mail_binding_type`), and an email-only `inputSchema` plus per-slot PDF attachment schemas. |
| **`status` (template)** | Derived lifecycle for lists/details: `unlaunched` (no active version), `enabled` (active version + enabled), `disabled` (active version + not enabled). List filters also accept `all` and `has_draft`. |
| **Version status** | `draft` — the only writable state, no version number; `active` — the current default, immutable once published; `published` — immutable historical version. At most one `draft` and one `active` per template. |
| **Publish** | Console-only: promotes the draft in place to `active` (assigning the next version number) and demotes the previous `active` to `published`. A template must have an active version to be enabled. |
| **Enable / disable** | Console-only template-level gate. Rendering and delivery require `enabled = true` plus an active/published version. New templates created through the API/MCP are `unlaunched` and `enabled = false`. |
| **Draft** | The single mutable version of a template. API/MCP read it, create it (direct write or clone), and update it. Drafts never render or deliver. |
| **`sourceVersionId`** | Lineage for a cloned/created draft. Direct-write drafts still record a source when supplied; the source must belong to the same template and cannot be a draft. |
| **`schemaHash`** | Deterministic schema hash. PDF: hashes the compiled `{kind, variables, computed}` (layout/pages edits do not change it); email: hashes `{variables, attachments}` (subject/body/sampleData edits do not change it). |
| **`inputSchema`** | Closed JSON Schema (Draft 2020-12, `additionalProperties: false`) generated from the declared variables (for email templates: email-owned variables only; each attachment slot exposes its own PDF `inputSchema` under `attachments[]`); what render/deliver `data` must satisfy. |
| **`sampleData`** | Example input object for previews and test runs (email-owned only on email templates; each PDF slot carries its own `sampleData`). Must be a JSON object; size-limited. |
| **Per-slot `attachments`** | Delivery payload array `[{pdfTemplateId, data?}]` matching an email template version's defined slots in exact order (no runtime slot override; duplicate `pdfTemplateId` entries are disambiguated by slot order). Passing `data: {}` skips validating, rendering, attaching, and billing that slot. On `POST /api/v1/deliver/batch`, `attachments` lives inside each `recipients[]` entry. |

## PDF template JSON

| Term | Meaning |
| --- | --- |
| **Scene JSON v2** | The template format (`schemaVersion: 2`, `kind: "scene"`). In API/MCP payloads it is split into `layout` (`unit`, `page`, `fonts`, `pages`), `variables`, and `computed`; the engine reassembles the full definition. |
| **`layout`** | The presentation part of a PDF template payload: `{ unit, page, fonts, pages }`. It does not contain `variables`, `computed`, `schemaVersion`, or `kind`. |
| **PDF `variables`** | Declared input schema. Types: `string`, `number`, `boolean`, `image`, `color`, `array` (no dynamic `object`). Supports constraints such as `required`, `default`, `maxLength`, `min`/`max`, `enum`, `minItems`/`maxItems`, `itemFields`, `itemType`, `itemMaxLength`, `itemEnum`. Dotted keys declare nested namespaces. |
| **Email `variables`** | Email-owned variables use a smaller type set: `string`, `number`, `boolean`, `date`, `enum` (no `image`, `array`, or `object`). Used only for email `subject`, `bodyContent`, and attachment `filenameRule` — never merged with attachment PDF variables. |
| **`computed`** | Calculated fields with `row` (per array item) and `root` (document-level) scopes. Formulas are pure expressions over declared variables/computed fields. |
| **Controlled Liquid bindings** | The controlled Shopify Liquid subset (Tier 1 + Tier 2) used in Scene JSON v2 strings and `POST /api/v1/render/batch` `filenameRule`. Supports `{{ expr \| filter }}`, whitespace control (`{{- -}}`, `{%- -%}`), comments (`{% comment %}`, `{% # ... %}`), `if`/`elsif`/`else`/`unless`/`case`/`when`, `assign`, bounded `for`/`break`/`continue`/`forloop.*`, `empty`/`blank`, right-associative `and`/`or`, and 33 built-in filters. Limits: `MAX_BLOCK_DEPTH = 8`, `MAX_LOOP_STEPS = 500`, `MAX_RANGE_LEN = 100`, `MAX_ASSIGNS = 32`, `MAX_SPLIT_ITEMS = 1024`, 1,024-byte non-image / 512 KiB image bound strings. Static validation checks syntax and variable scope. |
| **Element** | A node in a page: `text`, `image`, `shape`, `table`, `stack` (and `typst`, which workspace templates reject). A page declares `layout: "flow"` or `"fixed"`; a fixed page with one paginating table resolves to hybrid (`paginationMode` is `flow`, `fixed`, or `hybrid`). |
| **`builtin:`** | Reference to a bundled official asset (e.g. `builtin:common/logo.svg`). Allowed for template-owned images (static elements and variable defaults). |
| **`asset:`** | Reference to a persistent workspace asset by SHA-256 hash (`asset:<sha256>`). Allowed for template-owned images; the asset must exist in the workspace pool and not be deleted. Can be uploaded/confirmed via either the console or Open API/MCP (`templates:write`, 30 req/min/ws); deletion and binary preview proxy remain console-only. |
| **`data:`** | Inline `data:image/...;base64,...` image. **Completely forbidden** in tenant template authoring (`layout`, `variables.*.default`, and `sampleData` return `422 template_schema_invalid` / `inline_data_url_forbidden`; use `asset:<sha256>` or `builtin:` instead). Public catalog renders allow inline `data:`/`builtin:` dynamic values; preview runtime `data` also allows `data:`. Rejected for tenant API render-time dynamic image values. |
| **`tmp:`** | Reference to a temporary WebP/SVG upload (`tmp:{batch_id}/{file_id}.{webp\|svg}`), created through `POST /api/v1/render/batch-token` (static `image/webp` or sanitized `image/svg+xml`, `1..=5,242,880` bytes / 5 MiB). The **only** scheme accepted for render-time dynamic image values in tenant API renders (`render`, `render/batch`, `validate`). Pass the returned `batchToken` with the render request. |
| **`https:`** | Remote image URL. Disabled by default and only fetched when the deployment enables remote fetch with an allowlist; ≤ 20 remote URLs per request, 5 MiB per image, 3 s timeout, HTTPS only, no redirects. Rejected for render-time dynamic values in tenant API renders. |
| **`batchToken`** | Opaque token returned by `POST /api/v1/render/batch-token` alongside upload slots (`uploadUrl`, `requiredHeaders`, `key`). Bind the uploaded `tmp:` file to a render/batch request; batch requests may reuse one token. Token TTL is 900 s, the signed PUT URL expires in 120 s, and token requests are limited to 60/min/workspace. |

## Rendering, artifacts, and jobs

| Term | Meaning |
| --- | --- |
| **`validate_render` / `POST /validate`** | Free dry run that checks input schema, computed formulas, and remote image references. Returns `valid`, `recordCount`, `remoteImages`, `unknownFields`, `tempAssets` (and on failure `fields[]` / errors), `billed: false`. No quota, no audit record. |
| **`render_pdf` / `POST /render`** | Synchronous single-object render. Template must be enabled with an active/published version. `output` defaults to `"stream"`. |
| **`output: "stream"`** | Returns `application/pdf` bytes (`200`). Through MCP, the PDF arrives as an embedded resource (`application/pdf`, base64), not a URL. |
| **`output: "artifact"`** | Returns JSON with `downloadUrl` (presigned R2, 15 min), `downloadFilename`, `artifactBytes`, `pageCount`, `renderMs`, `artifactExpiresAt` (24 h), etc. Through MCP: upstream JSON is passed through as `structuredContent` plus an MCP `resource_link`. |
| **`artifact`** | The rendered PDF object in R2 for `output: "artifact"`, retained 24 h; its presigned URL expires after 15 min (900 s). Exposed as a `resource_link`, not downloadable via MCP. |
| **Batch job** | `render_pdf_batch` (JSON array of objects, 1..plan max, ZIP output) or `deliver_email_batch`. `POST /render/batch` returns `202` with `jobId`, `total`, `statusUrl`, `templateId`, `versionId`, `inputFormat`, `outputFormat`. `POST /deliver` returns `202` with `jobId`, `status`, `pollUrl`, `estimatedAttachments` (no `total`/`statusUrl`); `POST /deliver/batch` returns `jobId`, `status`, `total`, `pollUrl`. In all cases persist `jobId` and poll `get_job` with backoff. |
| **Job status** | `queued` → `processing` → `assembling` (render batches) → terminal `succeeded`, `partial_failed`, or `failed`. Poll `get_job` with backoff. Render jobs include progress, ≤ 100 errors, billing, and a short-lived ZIP `downloadUrl` on completion. |
| **`deliverySummary`** | Per-job email receipt summary with six counters: `queued`, `sending`, `delivered`, `bounced`, `complained`, `failed`. Provider webhooks update `delivered`/`bounced`/`complained` asynchronously, possibly after the job reached a terminal status; they do not reduce `billed` or reverse successful deliveries. |
| **`Idempotency-Key`** | Optional header (and MCP `idempotencyKey`): replays the original result for 24 h when the same key and payload are reused. A mismatched payload returns `409 idempotency_key_payload_mismatch`; never reuse a key for different work. |
| **`X-Idempotent-Replay`** | Response/result flag indicating the result came from an idempotent replay. |
| **Template logs** | Audit records for a template (`GET .../logs`), ≤ 100 rows per request, clipped to plan retention; email logs mask recipient addresses (`a***@example.com`). |
