# Email template JSON reference

**When to read this:** you are writing or debugging the JSON for an email template: create payloads, draft updates, `subject`, `bodyFormat`/`bodyContent` rendering, email `variables`, PDF `attachments` (`pdfTemplateId`, `pdfVersionId`, `filenameRule`), email-only `sampleData`, separated email and per-slot PDF schemas, or create-vs-update semantics.

## 1. Model and lifecycle

An email template (`email_templates`) is an identity plus a routing binding and version pointers. Each version (`email_template_versions`) has content (`email_template_contents`): `subject`, `bodyFormat`, `bodyContent`, `variables`, `attachments`, `sampleData`, `changelog`. Attachment slots are indexed in `email_template_pdf_refs` for reference counting.

| State | Derivation | Writable via API? | Delivers? |
| --- | --- | --- | --- |
| `unlaunched` | `enabled = false`, `activeVersionId = null` | Yes (draft) | No (`400 email_template_disabled`) |
| `enabled` | `enabled = true`, `activeVersionId != null` | Yes (draft) | Yes |
| `disabled` | `enabled = false`, `activeVersionId != null` | Yes (draft) | No (`400 email_template_disabled`) |

- New templates created through the Open API/MCP start `unlaunched` (`enabled: false`) with one initial `draft` version.
- Version states: `draft` (no version number; the only writable state) → publish → `active` (version number assigned; the previous `active` becomes `published`). Only one `draft` and one `active` may exist per template.
- Publishing and enabling are **console-only**. The first publish sets `enabled = true` automatically; later publishes keep the current `enabled` state unless `enableTemplate: true` is passed to the publish endpoint. Publishing requires the template to have a channel or routing-rule binding.
- Deleting an enabled template is refused (`409 email_template_must_be_disabled`). Deleting a draft version is refused when it is the template's only version (`409 cannot_delete_only_draft`). Both are console-only operations.

## 2. Create payload — `POST /api/v1/email-templates` / MCP `create_email_template`

Creates an `unlaunched` template and its initial `draft` version in one transaction (`templates:write`, Pro+). `description`, `mailBindingType`, routing ids, and all content fields are optional.

| Field | Type | Default | Rules |
| --- | --- | --- | --- |
| `name` | string | required | Trimmed; 1..=80 characters |
| `description` | string | `""` | Trimmed; ≤ 500 characters |
| `mailBindingType` | `"rule"` \| `"channel"` \| null | null | Required when passing `mailRoutingRuleId` or `mailChannelId` |
| `mailRoutingRuleId` | string \| null | null | Required when `mailBindingType = "rule"`; must exist in this workspace and not be deleted; `mailChannelId` must be null |
| `mailChannelId` | string \| null | null | Required when `mailBindingType = "channel"`; must exist in this workspace and not be deleted; `mailRoutingRuleId` must be null |
| `subject` | string | `""` | Trimmed; ≤ 500 characters; must not contain `\r`, `\n`, or `\0`; `{{...}}` must be closed |
| `bodyFormat` | `"html"` \| `"text"` \| `"markdown"` | `"html"` | Case-insensitive and trimmed on input; stored lowercase |
| `bodyContent` | string | `""` | ≤ 512 KiB (512 × 1024 **bytes**, not characters); interpolation validated |
| `variables` | object | `{}` | Map of dotted path → `EmailVarSpec` (email-owned variables only; see §6.4) |
| `attachments` | array | `[]` | 0..=10 slots (see §6.5); duplicate `pdfTemplateId` entries allowed |
| `sampleData` | object | `{}` | Must be a JSON object; serialized size ≤ 512 KiB. Email-owned sample data only; **not** validated against the schema at save time |
| `changelog` | string | `"初始草稿"` | Trimmed; ≤ 500 characters. Passing an empty/whitespace value on create also falls back to `"初始草稿"` |

Notes:

- The routing binding is validated for existence/ownership, not health: binding a disabled channel or a rule whose channels are all disabled is accepted at create/publish; delivery preflight rejects it (`400 mail_channel_disabled`).
- Interpolation is validated before saving: `subject` and attachment `filenameRule` are always validated in `text` mode (only unclosed `{{` is rejected; `{{{` is allowed there); `bodyContent` is validated with its `bodyFormat` (`{{{` rejected unless `text`).
- A `mailBindingType` of `rule`/`channel` with a missing id, a mismatched id, a non-existent id, or an invalid `mailBindingType` returns `400 invalid_template_params`.

**Response `201 Created`**:

```json
{
  "emailTemplateId": "E6fG1hI4jK9",
  "name": "Order confirmation",
  "description": "Sent when an order is confirmed",
  "status": "unlaunched",
  "enabled": false,
  "activeVersionId": null,
  "activeVersionNumber": null,
  "draftVersionId": "EV9mN2pQ4rS",
  "varCount": 2,
  "attachmentCount": 0,
  "schemaHash": "…64 hex…",
  "mailBindingType": "rule",
  "mailChannelId": null,
  "mailRoutingRuleId": "R2sT5uV8wX1",
  "latestChangelog": "Initial draft",
  "createdAt": "2026-12-15T12:00:00Z",
  "updatedAt": "2026-12-15T12:00:00Z"
}
```

`varCount` counts email-owned variables only. `attachmentCount` counts kept attachment slots. `schemaHash` is a 64-hex SHA-256 of the canonical `{variables, attachments}` (see §7).

## 3. Reading templates and versions

### 3.1 List — `GET /api/v1/email-templates`

Query: `q` (case-insensitive substring over `name`/`description`), `status` (`all | enabled | disabled | unlaunched | has_draft`, default `enabled`; invalid → `400 invalid_template_params`), `cursor` (opaque keyset cursor by ascending `emailTemplateId`), `limit` (default 20, clamped 1..=100). Sorted by `emailTemplateId ASC`.

Each item contains:

| Field | Notes |
| --- | --- |
| `emailTemplateId`, `name`, `description`, `status`, `enabled` | `status` is the derived template state |
| `activeVersionId`, `activeVersionNum`, `draftVersionId` | `activeVersionNum` (not `activeVersionNumber`) in this endpoint |
| `attachmentCount`, `schemaHash` | `schemaHash` is nullable if no version exists |
| `attachments` | Per-slot summary: `slotIndex`, `pdfTemplateId`, `pdfTemplateName`, `pdfTemplateEnabled`, `pdfVersionId` (**resolved**), `pdfVersionNum`, `bindingMode` (`"latest"` \| `"pinned"`), `pinnedPdfVersionId`, `pdfActiveVersionId`, `pdfActiveVersionNumber`, `filenameRule`, `variables` |
| `variables` | Email-owned variable summaries: `{key, type, required, description?}` |
| `usage30d` | `{emailCount, deliveryRate}` |
| `updatedAt` | — |

The v1 list does **not** include `routing`.

### 3.2 Template detail — `GET /api/v1/email-templates/{id}?versionId=...`

Target version resolution: explicit `versionId` → `activeVersionId` → `draftVersionId`. An explicit `versionId` that does not belong to this template returns `404 not_found`. A template that is unlaunched or disabled still returns `200` (read is allowed); only delivery requires enabled/published.

Response fields:

| Field | Notes |
| --- | --- |
| `emailTemplateId` | Email template id (single canonical field; no `id` or `templateId` alias) |
| `name`, `description`, `enabled` | — |
| `templateStatus` | Derived template state: `enabled` / `disabled` / `unlaunched` |
| `status` | Resolved version's status (`draft`/`active`/`published`) when a version exists; otherwise the template state |
| `activeVersionId`, `activeVersionNumber`, `draftVersionId`, `attachmentCount`, `latestChangelog` | `latestChangelog` comes from `COALESCE(draft_version_id, active_version_id)` |
| `createdBy`, `updatedBy` | Console users `{id, name}`; API-created/updated records return `{type: "api_key", id: "api_key:<keyId>", name: "api_key:<keyId>"}` |
| `routing` | `null`, or a channel/rule summary (see [delivery-and-routing.md](delivery-and-routing.md#74-routing-summary)) |
| `metrics30d` | `{emailCount, emailDeltaPct, deliveryRate, failedCount, pdfCount}`; `deliveryRate` is a percentage preferring `email_delivered / (email_delivered + email_bounced)` and falling back to `req_succeeded / req_total` |
| `versionId`, `versionNumber`, `schemaHash` | Selected version; null if none |
| `attachments` | Per-slot summary array including `pdfTemplateEnabled`, `bindingMode`, `pinnedPdfVersionId`, `pdfVersionId` (resolved), `pdfVersionNum`, `pdfActiveVersionId`, `pdfActiveVersionNumber`, `filenameRule`, `variables`, `inputSchema`, and `sampleData` |
| `variables` | **Array** of email-owned variable summaries (`{key, type, required, description?}`), not the raw map |
| `inputSchema` | Closed JSON Schema for email-owned `data` only (`additionalProperties: false`) |

### 3.3 Version list — `GET /api/v1/email-templates/{id}/versions`

Returns `{emailTemplateId, hasDraft, limit: 25, items}`; hard cap 25 (no cursor). Order: draft first, then `versionNumber DESC` (nulls last), then `createdAt DESC`. Item fields: `id`, `versionNumber`, `status`, `sourceVersionId`, `sourceVersionNumber`, `schemaHash`, `varCount`, `attachmentCount`, `changelog`, `updatedBy`, `publishedBy`, `publishedAt`, `createdAt`, `updatedAt`.

### 3.3b Relationship-scoped attachment inspection — `GET /api/v1/email-templates/{id}/attachments*`

For least-privilege keys (`email`, `templates:read`, or `templates:write`; Pro+), three read-only endpoints expose only the PDF templates attached to the resolved email template version (`?versionId=...`, defaulting to active → draft):

- `GET /api/v1/email-templates/{id}/attachments` (MCP `list_email_template_attachments`) — slot-ordered `items[]` with `bindingMode`, `pinnedPdfVersionId`, `resolvedPdfVersionId`, `pdfActiveVersionId`, `hasNewerActiveVersion`, `deliverable`, and per-slot `inputSchema`/`variables`/`sampleData`.
- `GET /api/v1/email-templates/{id}/attachments/{pdf_template_id}` (MCP `get_email_template_attachment`) — metadata, `slots[]`, resolved schema, and up to 25 published/active `versions[]` with `isCurrentActive`, `isBoundByEmailTemplate`, `boundSlotIndices`.
- `GET /api/v1/email-templates/{id}/attachments/{pdf_template_id}/versions/{pdf_version_id}` (MCP `get_email_template_attachment_version`) — full published/active PDF version metadata and JSON (`layout`, `variables`, `flatVariables`, `computed`, `computedSummary`, `inputSchema`, `variableTypes`, `sampleData`, `referencedAssets`).

Keys with only `email` scope may inspect `active`/`published` email versions only (`403 insufficient_scope` on email drafts). Unattached PDFs and PDF `draft` versions always return `404 not_found`.

### 3.4 Version detail — `GET /api/v1/email-templates/{id}/versions/{version_id}`

Returns the raw stored content with separated email and per-slot PDF schemas:

```json
{
  "id": "EV9mN2pQ4rS",
  "emailTemplateId": "E6fG1hI4jK9",
  "versionNumber": null,
  "status": "draft",
  "sourceVersionId": null,
  "sourceVersionNumber": null,
  "subject": "Invoice {{invoiceNo}} for {{customerName}}",
  "bodyFormat": "html",
  "bodyContent": "<p>Dear {{customerName}},</p><p>Invoice {{invoiceNo}} is attached.</p>",
  "variables": {
    "customerName": { "type": "string", "required": true },
    "invoiceNo": { "type": "string", "required": true }
  },
  "inputSchema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "customerName": { "type": "string" },
      "invoiceNo": { "type": "string" }
    },
    "required": ["customerName", "invoiceNo"]
  },
  "variableTypes": {
    "customerName": "string",
    "invoiceNo": "string"
  },
  "attachments": [
    {
      "slotIndex": 0,
      "pdfTemplateId": "K7mN2pQ9xR4",
      "pdfTemplateName": "Commercial Invoice",
      "pdfTemplateEnabled": true,
      "pdfVersionId": null,
      "bindingMode": "latest",
      "resolvedPdfVersionId": "V2xY5zA8bC3",
      "resolvedPdfVersionNumber": 2,
      "pdfActiveVersionId": "V2xY5zA8bC3",
      "pdfActiveVersionNumber": 2,
      "filenameRule": "Invoice-{{invoiceNo}}.pdf",
      "inputSchema": { "type": "object", "properties": {}, "required": [] },
      "variableTypes": {},
      "sampleData": {},
      "variables": []
    }
  ],
  "sampleData": {
    "customerName": "Harbor Freight GmbH",
    "invoiceNo": "INV-2026-0812"
  },
  "schemaHash": "…64 hex…",
  "changelog": "Initial draft",
  "updatedAt": "2026-12-15T12:00:00Z",
  "publishedAt": null
}
```

- `variables`, `inputSchema`, `variableTypes`, and `sampleData` are **email-owned only**.
- `attachments[].pdfVersionId` is the configured pin (`null` means `"latest"` — follow the PDF's active version), while `resolvedPdfVersionId` / `resolvedPdfVersionNumber` identify the resolved version used for the slot's `inputSchema`, `variableTypes`, `sampleData`, and `variables`.

## 4. Draft version creation — `POST /api/v1/email-templates/{id}/versions` / MCP `create_email_template_version`

Creates a new `draft` version (`201`) for an existing template. The request body may be an empty object `{}`; omitting the body (and `Content-Type`) is also treated as an empty request. Only one draft may exist (`409 draft_already_exists`).

Two mutually exclusive modes are selected by the presence of **direct content fields** (`subject`, `bodyFormat`, `bodyContent`, `variables`, `attachments`):

| Mode | Trigger | Behavior |
| --- | --- | --- |
| Direct write | Any of `subject`, `bodyFormat`, `bodyContent`, `variables`, `attachments` is present | Creates a draft from the supplied fields; omitted fields use create defaults (`subject: ""`, `bodyFormat: "html"`, `bodyContent: ""`, `variables: {}`, `attachments: []`, `sampleData: {}`). `sampleData` and `changelog` are accepted. Validates interpolation, email variables, attachment slots, PDF publication state, `sampleData`, and `changelog`. |
| Clone | None of those five fields is present | Clones `sourceVersionId` (default: the template's active version). Copies subject, bodyFormat, bodyContent, variables, attachments (dropping invalid ones), and sampleData. A draft source is rejected with `409 draft_already_exists`. If there is no `sourceVersionId` and no active version → `400 invalid_template_params`. |

- `sourceVersionId` may be passed in direct mode too; it is validated (must belong to the template; a draft source returns `409 draft_already_exists`) and recorded as lineage (`sourceVersionId`/`sourceVersionNumber`). If omitted in direct mode, the active version is recorded when one exists.
- `changelog`: if provided and non-empty (trimmed), used; otherwise `"基于 v<sourceVersionNumber> 创建草稿"` when a source version is resolved, else `"创建草稿"`.
- Clone mode returns `droppedAttachments[]`: `{slotIndex, pdfTemplateId, reason}` with `reason` in `pdf_template_deleted`, `pdf_template_disabled`, `pdf_version_not_found`, `pdf_version_is_draft`.
- Direct mode returns no `droppedAttachments` (invalid attachments fail with `400 attachment_pdf_not_published`).

**Response `201 Created`**:

```json
{
  "emailTemplateId": "E6fG1hI4jK9",
  "versionId": "EV2dRaFt9xK1",
  "draftVersionId": "EV2dRaFt9xK1",
  "status": "draft",
  "sourceVersionId": "EV8aCtIv3pL7",
  "sourceVersionNumber": 1,
  "schemaHash": "…64 hex…",
  "varCount": 2,
  "attachmentCount": 1,
  "changelog": "refined subject",
  "createdAt": "2026-12-15T12:10:00Z"
}
```

## 5. Draft replacement — `PUT /api/v1/email-templates/{id}/versions/{version_id}` / MCP `update_email_template_draft`

Saves a `draft` version. Only `draft` versions are writable (`409 template_version_not_draft`); missing template/version → `404 not_found`; Free plan → `403 plan_email_not_supported`.

**This is a full replacement, not a patch.** Required fields: `subject`, `bodyFormat`, `bodyContent`, `variables` (a JSON object; pass `{}` to clear). Omitted optional fields reset:

| Field | Required on `PUT`? | When omitted |
| --- | --- | --- |
| `subject` | Yes | Request rejected before the handler runs (HTTP 422 plain text) |
| `bodyFormat` | Yes | Request rejected (422 plain text) |
| `bodyContent` | Yes | Request rejected (422 plain text) |
| `variables` | Yes | Request rejected (422 plain text); send `{}` to clear |
| `attachments` | No | Reset to `[]` (all attachments removed) |
| `sampleData` | No | Reset to `{}` |
| `changelog` | No | Reset to `""` (cleared — no `"基于 vN"` fallback here) |

Always `GET` the draft first, modify what you need, and send the complete intended state. Request example:

```json
{
  "subject": "Invoice {{invoiceNo}} for {{customerName}}",
  "bodyFormat": "html",
  "bodyContent": "<p>Dear {{customerName}},</p><p>Your invoice is attached.</p>",
  "variables": {
    "customerName": { "type": "string", "required": true, "minLength": 2, "maxLength": 120 },
    "invoiceNo": { "type": "string", "required": true, "maxLength": 32 }
  },
  "attachments": [
    {
      "pdfTemplateId": "K7mN2pQ9xR4",
      "pdfVersionId": null,
      "filenameRule": "Invoice-{{invoiceNo}}.pdf"
    }
  ],
  "sampleData": {
    "customerName": "Harbor Freight GmbH",
    "invoiceNo": "INV-2026-0812"
  },
  "changelog": "Add invoice attachment"
}
```

**Response `200 OK`**: `{ "emailTemplateId", "versionId", "schemaHash", "varCount", "attachmentCount", "changelog", "updatedAt" }`.

### Create vs update vs create-version

| Aspect | `POST /email-templates` (create template) | `PUT .../versions/{id}` (update draft) | `POST .../versions` (new draft) |
| --- | --- | --- | --- |
| Required | `name` | `subject`, `bodyFormat`, `bodyContent`, `variables` | none (`{}` or no body → clone mode; `sourceVersionId` optional) |
| Omitted content fields | empty defaults (`subject ""`, `html`, `body ""`, `variables {}`, `attachments []`, `sampleData {}`) | required four rejected; `attachments→[]`, `sampleData→{}`, `changelog→""` | direct mode: empty defaults; clone mode: copied from source |
| `changelog` omitted | `"初始草稿"` | `""` | `"基于 vN 创建草稿"` / `"创建草稿"` |
| Template state | new `unlaunched` template + draft | existing template, draft replaced | existing template, new draft created (one draft max) |
| Response | `201` template summary | `200` save summary | `201` draft summary (+ `droppedAttachments` in clone mode) |

## 6. Content field reference

### 6.1 `subject`

- Input: trimmed; ≤ 500 characters; `\r`, `\n`, `\0` rejected (`400 invalid_template_params`).
- Interpolation: `{{key}}` / `{{dotted.path}}` resolved against email `data`; missing values render as empty strings.
- Rendering: after interpolation the server strips all control characters, trims, and truncates to 500 characters.

### 6.2 `bodyFormat` and rendering

| Format | Interpolation | Sanitization of the body | Rendered MIME parts | Preview / test-send |
| --- | --- | --- | --- | --- |
| `html` (default) | `{{var}}` interpolated with strict HTML entity escaping (`& < > " '`) | **None** — the template's own HTML is sent as authored; only variable values are escaped | `text/html` only | `bodyHtml` set, `bodyText: null` |
| `text` | `{{var}}` interpolated raw | None | `text/plain` only | `bodyHtml: null`, `bodyText` set |
| `markdown` | `{{var}}` interpolated HTML-escaped; Markdown source passes an HTML allowlist, renders via built-in Markdown subset, and sanitizes again | Dangerous blocks (`<script>`, `<style>`, `<iframe>`, `<object>`) and `on*` attributes removed; links keep only `https://`, `http://`, `mailto:` | `multipart/alternative`: `text/plain` + `text/html` | `bodyHtml` and `bodyText` both set |

Shared rules:

- Placeholder syntax is `{{key}}` or `{{nested.path}}`; keys are resolved by dot lookup into **email `data` only**. No filters, conditionals, loops, or expressions.
- In `html` and `markdown`, `{{{...}}}` and unclosed `{{` are rejected (`400 invalid_template_params`). `text` allows `{{{` but still rejects unclosed `{{`.
- Unknown or missing variables render as empty strings; `null` renders empty.
- HTML allowlist tags (22): `p`, `br`, `hr`, `h1`–`h6`, `strong`, `b`, `em`, `i`, `u`, `s`, `code`, `pre`, `blockquote`, `ul`, `ol`, `li`, `a`. Images and tables are not supported in Markdown.

### 6.3 `bodyContent`

- Size: ≤ 512 KiB measured in UTF-8 bytes (`bodyContent.len() > 524288` → `400 invalid_template_params`).
- Stored verbatim in `email_template_contents.body_content`.

### 6.4 `variables` — email-owned variable schema

`variables` is a JSON object mapping a dotted variable path to an `EmailVarSpec`:

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `type` | `"string"` \| `"number"` \| `"boolean"` \| `"date"` \| `"enum"` | required | `image`, `array`, `object` are explicitly rejected (`400 invalid_template_params`). Case-sensitive lowercase. |
| `required` | boolean | `false` | Required in delivery `data` |
| `default` | any JSON | absent | Metadata/sample hint only. **Not injected into delivery `data`** |
| `description` | string | absent | Emitted into email `inputSchema` property description |
| `minLength`, `maxLength` | integer | absent | String length bounds (characters); `minLength > maxLength` rejected |
| `min`, `max` | number | absent | Numeric bounds; aliases `minimum` / `maximum`; `min > max` rejected |
| `values` | array | absent (required for `enum`) | Allowed enum values; aliases `enum` / `choices`; non-empty required |

Key rules:

- Dotted keys with 1..=4 segments; each segment matches `[a-zA-Z_][a-zA-Z0-9_]*`.
- Reserved segments `__proto__`, `constructor`, `prototype` are rejected.
- A scalar key `a` cannot coexist with a nested key `a.b` within the email template itself.
- Email variables are **never** merged with PDF attachment variables.

Example covering every type:

```json
{
  "customerName": { "type": "string", "required": true, "minLength": 2, "maxLength": 120 },
  "orderNo": { "type": "string", "required": true, "maxLength": 40, "description": "Used in subject and attachment filenameRule" },
  "orderTotal": { "type": "number", "required": true, "min": 0, "max": 1000000 },
  "isPriority": { "type": "boolean", "required": false, "default": false },
  "estimatedDelivery": { "type": "date", "required": false, "description": "YYYY-MM-DD" },
  "shippingMethod": { "type": "enum", "required": true, "values": ["standard", "express"] }
}
```

### 6.5 `attachments` — PDF attachment slots

Each template slot (`AttachmentSlotInput`) recognizes these fields:

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `pdfTemplateId` | string | Yes | Must be an enabled **workspace** PDF template with a non-null active version, not deleted. Otherwise `400 attachment_pdf_not_published`. |
| `pdfVersionId` | string \| null | No | Optional pin. If set: must belong to that PDF template and have status `active` or `published` (`draft` → `400 attachment_pdf_not_published`). Omit or `null` to always follow the PDF's active version (`"latest"`). |
| `filenameRule` | string | Yes | 1..=240 characters (trimmed); `\r`, `\n`, `\0` rejected; `{{...}}` validated in text mode. Interpolated strictly from **email `data`**. |

Semantics:

- **Order and count**: max 10 slots. `slotIndex` is assigned from array order (`0..=9`). Slots are rendered and attached in `slotIndex` order.
- **Duplicate PDF templates allowed**: the same `pdfTemplateId` may appear in multiple slots. Slots are disambiguated purely by array index (`slotIndex`), and each slot receives its own PDF `data` object during delivery.
- **Version resolution**: `resolvedPdfVersionId = COALESCE(pdfVersionId, pdf.activeVersionId)`.
- **`filenameRule` rendering**: interpolated against **email `data` only**, then sanitized (control chars, `/`, `\`, `<`, `>`, `:`, `"`, `|`, `?`, `*` → `-`; `..` → `-`; whitespace collapsed; leading/trailing `.` `-` spaces trimmed; `.pdf` suffix guaranteed; ≤ 180 chars including `.pdf`; fallback PDF template name, then `document.pdf`).
- **PDF source constraints**: attachment rendering disables Typst (`allow_typst: false`), renders at most 100 pages per attachment for async delivery (50 pages for console test-send), and runs with `DataImagePolicy::TempOnly`. Keep images in attached PDF templates as static `asset:`/`builtin:` elements or variable defaults.
- **Reference protection**: slots of a template's `draft` and `active` versions are indexed in `email_template_pdf_refs`. A PDF template referenced there cannot be disabled/deleted in the console (`409 pdf_template_in_use`).

### 6.6 `sampleData`

- Must be a JSON object; serialized size ≤ 512 KiB (`400 invalid_template_params` otherwise).
- Contains **email-owned sample values only** (not PDF attachment sample values — each slot carries its own `sampleData` returned from its PDF template).
- **Not** validated against the schema on create or update; not used automatically by `/api/v1/deliver*`.

### 6.7 `changelog`

- Trimmed; ≤ 500 characters (`400 invalid_template_params`).
- Stored per version; shown as `latestChangelog` (draft preferred over active) and in version history.

## 7. Separated schemas & validation

Email schemas and PDF attachment schemas are compiled and validated **independently**:

1. **Email schema (`data`)**: closed Draft 2020-12 JSON Schema (`additionalProperties: false`) compiled solely from email-owned `variables`. Used for `subject`, `bodyContent`, and attachment `filenameRule`.
2. **Per-slot PDF schemas (`attachments[slot].data`)**: each slot compiles its own PDF template version's `variables_json` via `pdfpost-pdf` with `DataImagePolicy::TempOnly`.
3. **Skip rule**: if `attachments[slot].data` is `{}` (or omitted, defaulting to `{}`), validation, rendering, attachment, and PDF quota for that slot are completely skipped.
4. **`schemaHash`**: SHA-256 hex digest of the canonical JSON `{ "variables": <sorted email variable map>, "attachments": [<stored slots with slotIndex, pdfTemplateId, pdfVersionId, filenameRule>] }`. It changes when email variables or attachment slots change (order, template, pin, filename rule), and does not change when only `subject`, `bodyContent`, `sampleData`, or `changelog` change.

Validation error response (`422 schema_validation_failed`):

```json
{
  "error": "schema_validation_failed",
  "message": "Input data failed email template or attachment schema validation.",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "billed": false,
  "fields": [
    { "path": "data.invoiceNo", "code": "required", "message": "Missing required field `data.invoiceNo`." },
    { "path": "attachments[0].data.consignee.name", "code": "required", "message": "Missing required field `consignee.name`." },
    { "path": "data.extra", "code": "unknown_field", "message": "Unknown field `extra` is not permitted by closed schema." }
  ]
}
```

Slot-level validation error codes: `invalid_attachments_length` (count mismatch vs template slots), `attachment_template_mismatch` (`attachments[slot].pdfTemplateId` does not match slot definition), `invalid_type` (`attachments[slot].data` is not an object), and `temp_asset_protocol_forbidden`. On batch requests, each field error also includes `"index": <recipientIndex>`.

## 8. Authoring guidance

- **Keep variables strictly scoped.** Put only variables needed by `subject`, `bodyContent`, and `filenameRule` in the email template's `variables`. Let each PDF template own its own `variables` (`image`, `array`, etc.).
- **Pin `pdfVersionId` when the PDF contract is long-lived.** Unpinned slots (`pdfVersionId: null`) always follow the PDF template's active version; a later PDF publish updates that slot's `inputSchema`.
- **Duplicate PDF templates cleanly.** Attach the same `pdfTemplateId` twice with distinct `filenameRule` values if needed — each delivery slot takes its own `data` object (and either slot can be skipped independently with `data: {}`).
- **Test in the console.** Ask a human to preview (free, 60/min) and test-send (free, 30/h) in the console preview page before publishing.

## 9. Validation checklist for a template payload

- [ ] `name` 1..=80; `description` ≤ 500; `changelog` ≤ 500.
- [ ] `subject` ≤ 500, no `\r`/`\n`/`\0`, all `{{...}}` closed.
- [ ] `bodyFormat` in `html`/`text`/`markdown`; content matches format; unclosed `{{` absent; `{{{` absent unless `text`.
- [ ] `bodyContent` ≤ 512 KiB; email `sampleData` is an object ≤ 512 KiB.
- [ ] Email variable keys valid and not reserved; enum has non-empty allowed values; no `image`/`array`/`object`.
- [ ] Each attachment: enabled workspace PDF with active version; optional `pdfVersionId` belongs and is `active`/`published`; `filenameRule` 1..=240 without control chars using email variables only; ≤ 10 slots.
- [ ] On `PUT`, send `subject`, `bodyFormat`, `bodyContent`, `variables`, and explicitly include existing `attachments`, `sampleData`, and `changelog` you want to keep.
