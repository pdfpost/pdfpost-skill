# Email template JSON reference

**When to read this:** you are writing or debugging the JSON for an email template: create payloads, draft updates, `subject`, `bodyFormat`/`bodyContent` rendering, email `variables`, PDF `attachments` (including `dataPath` and `filenameRule`), `sampleData`, the merged input schema, or create-vs-update semantics.

This reference follows implementation behavior. Where the architecture docs differ, the difference is noted in [Doc-vs-code notes](#doc-vs-code-notes).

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
| `variables` | object | `{}` | Map of dotted path → `EmailVarSpec` (see §6.4) |
| `attachments` | array | `[]` | 0..=10 slots (see §6.5) |
| `sampleData` | object | `{}` | Must be a JSON object; serialized size ≤ 512 KiB. **Not** validated against the merged schema at save time |
| `changelog` | string | `"初始草稿"` | Trimmed; ≤ 500 characters. Passing an empty/whitespace value on create also falls back to `"初始草稿"` |

Notes:

- The routing binding is validated for existence/ownership, not health: binding a disabled channel or a rule whose channels are all disabled is accepted at create/publish; delivery preflight rejects it (`400 mail_channel_disabled`).
- Interpolation is validated before the merged schema: `subject` and attachment `filenameRule` are always validated in `text` mode (only unclosed `{{` is rejected; `{{{` is allowed there); `bodyContent` is validated with its `bodyFormat` (`{{{` rejected unless `text`).
- A `mailBindingType` of `rule`/`channel` with a missing id, a mismatched id, a non-existent id, or an invalid `mailBindingType` returns `400 invalid_template_params`.

**Response `201 Created`** (actual fields):

```json
{
  "id": "E6fG1hI4jK9",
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

`varCount` counts email-owned variables only. `attachmentCount` counts kept attachment slots. `schemaHash` is a 64-hex SHA-256 of the canonical `{variables, attachments}` (see §7.4). The example `schemaHash` above is a placeholder, not a computed value.

## 3. Reading templates and versions

### 3.1 List — `GET /api/v1/email-templates`

Query: `q` (case-insensitive substring over `name`/`description`), `status` (`all | enabled | disabled | unlaunched | has_draft`, default `enabled`; invalid → `400 invalid_template_params`), `cursor` (opaque keyset cursor by ascending `id`), `limit` (default 20, clamped 1..=100). Sorted by `id ASC`.

Each item contains:

| Field | Notes |
| --- | --- |
| `id`, `name`, `description`, `status`, `enabled` | `status` is the derived template state |
| `activeVersionId`, `activeVersionNum`, `draftVersionId` | `activeVersionNum` (not `activeVersionNumber`) in this endpoint |
| `attachmentCount`, `schemaHash` | `schemaHash` is nullable if no version exists |
| `attachments` | Resolved attachment summary: `slotIndex`, `pdfTemplateId`, `pdfTemplateName`, `pdfVersionId` (**resolved**, not the configured pin), `pdfVersionNum`, `filenameRule`, `dataPath` |
| `variables` | Merged variable summaries: `{key, type, required, source, description?}`; `source` is `"shared"` when multiple sources declare the key, otherwise `"email"` or `"pdf:<pdfTemplateId>"` |
| `usage30d` | `{emailCount, deliveryRate}` |
| `updatedAt` | — |

If the merged schema cannot compile (for example an unpinned attachment whose PDF changed incompatibly), the list still returns `200` with `variables: []` and the attachment summary (no error). The v1 list does **not** include `routing`.

### 3.2 Template detail — `GET /api/v1/email-templates/{id}?versionId=...`

Target version resolution: explicit `versionId` → `activeVersionId` → `draftVersionId`. An explicit `versionId` that does not belong to this template returns `404 not_found`. A template that is unlaunched or disabled still returns `200` (read is allowed); only delivery requires enabled/published.

Response fields:

| Field | Notes |
| --- | --- |
| `templateId`, `id` | Same value |
| `name`, `description`, `enabled` | — |
| `templateStatus` | Derived template state: `enabled` / `disabled` / `unlaunched` |
| `status` | Resolved version's status (`draft`/`active`/`published`) when a version exists; otherwise the template state |
| `activeVersionId`, `activeVersionNumber`, `draftVersionId`, `attachmentCount`, `latestChangelog` | `latestChangelog` comes from `COALESCE(draft_version_id, active_version_id)` |
| `createdBy`, `updatedBy` | Console users `{id, name}`; API-created/updated records return `{type: "api_key", id: "api_key:<keyId>", name: "api_key:<keyId>"}` |
| `routing` | `null`, or a channel/rule summary (see [delivery-and-routing.md](delivery-and-routing.md#74-routing-summary)) |
| `metrics30d` | `{emailCount, emailDeltaPct, deliveryRate, failedCount, pdfCount}`; `deliveryRate` is a percentage (for example `99.3`), preferring `email_delivered / (email_delivered + email_bounced)` and falling back to `req_succeeded / req_total` |
| `versionId`, `versionNumber`, `schemaHash` | Selected version; null if none |
| `attachments` | Resolved summary array (same fields as list; `pdfVersionId` is the resolved version) |
| `variables` | **Array** of merged variable summaries (`{key, type, required, source, description?}`), not the raw email-variable map |
| `inputSchema` | Closed merged JSON Schema for delivery `data` (`{}` when no variables or when compilation fails) |

### 3.3 Version list — `GET /api/v1/email-templates/{id}/versions`

Returns `{emailTemplateId, hasDraft, limit: 25, items}`; hard cap 25 (no cursor). Order: draft first, then `versionNumber DESC` (nulls last), then `createdAt DESC`. Item fields: `id`, `versionNumber`, `status`, `sourceVersionId`, `sourceVersionNumber`, `schemaHash`, `varCount`, `attachmentCount`, `changelog`, `updatedBy`, `publishedBy`, `publishedAt`, `createdAt`, `updatedAt`.

### 3.4 Version detail — `GET /api/v1/email-templates/{id}/versions/{version_id}`

Returns the raw stored content:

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
  "attachments": [
    {
      "slotIndex": 0,
      "pdfTemplateId": "K7mN2pQ9xR4",
      "pdfTemplateName": "Commercial Invoice",
      "pdfTemplateEnabled": true,
      "pdfActiveVersionNumber": 2,
      "pdfVersionId": null,
      "filenameRule": "Invoice-{{invoiceNo}}.pdf",
      "dataPath": "invoice"
    }
  ],
  "inheritedVariables": [
    { "key": "invoice.consignee.name", "type": "string", "required": true, "pdfTemplateId": "K7mN2pQ9xR4" },
    { "key": "invoice.amount", "type": "number", "required": true, "pdfTemplateId": "K7mN2pQ9xR4" },
    { "key": "invoice.currency", "type": "string", "required": true, "pdfTemplateId": "K7mN2pQ9xR4" }
  ],
  "sampleData": {
    "customerName": "Harbor Freight GmbH",
    "invoiceNo": "INV-2026-0812",
    "invoice": { "consignee": { "name": "Harbor Freight GmbH" }, "amount": 12480.5, "currency": "EUR" }
  },
  "schemaHash": "…64 hex…",
  "changelog": "Initial draft",
  "updatedAt": "2026-12-15T12:00:00Z",
  "publishedAt": null
}
```

- `variables` here is the raw email-owned map (not merged summaries).
- `attachments[].pdfVersionId` is the configured pin (`null` means "follow the PDF's active version"), unlike template detail/list which return the resolved version id. Unknown/deleted PDF templates may show `pdfTemplateEnabled: false`.
- `inheritedVariables` is derived per attachment slot from its PDF schema: `{key, type, required, pdfTemplateId}`. **`key` already includes the slot's `dataPath` prefix** (for example `invoice.consignee.name`); there is no separate `dataPath` field in this API response. Console types may add `dataPath`, but the API does not emit it.
- Full raw version content is returned for drafts, active, and published versions alike.

## 4. Draft version creation — `POST /api/v1/email-templates/{id}/versions` / MCP `create_email_template_version`

Creates a new `draft` version (`201`) for an existing template. The request body may be an empty object `{}`; omitting the body (and `Content-Type`) is also treated as an empty request. Only one draft may exist (`409 draft_already_exists`).

Two mutually exclusive modes are selected by the presence of **direct content fields** (`subject`, `bodyFormat`, `bodyContent`, `variables`, `attachments`):

| Mode | Trigger | Behavior |
| --- | --- | --- |
| Direct write | Any of `subject`, `bodyFormat`, `bodyContent`, `variables`, `attachments` is present | Creates a draft from the supplied fields; omitted fields use create defaults (`subject: ""`, `bodyFormat: "html"`, `bodyContent: ""`, `variables: {}`, `attachments: []`, `sampleData: {}`). `sampleData` and `changelog` are accepted. Validates interpolation, variables, attachment slots, PDF publication state, sampleData/changelog, and merged schema conflict. |
| Clone | None of those five fields is present | Clones `sourceVersionId` (default: the template's active version). Copies subject, bodyFormat, bodyContent, variables, attachments (dropping invalid ones), and sampleData. A draft source is rejected with `409 draft_already_exists`. If there is no `sourceVersionId` and no active version → `400 invalid_template_params`. |

- `sourceVersionId` may be passed in direct mode too; it is validated (must belong to the template; a draft source returns `409 draft_already_exists`) and recorded as lineage (`sourceVersionId`/`sourceVersionNumber`). If omitted in direct mode, the active version is recorded when one exists.
- `changelog`: if provided and non-empty (trimmed), used; otherwise `"基于 v<sourceVersionNumber> 创建草稿"` when a source version is resolved, else `"创建草稿"`. An empty string does **not** clear it here (unlike `PUT`).
- Clone mode returns `droppedAttachments[]`: `{slotIndex, pdfTemplateId, reason}` with `reason` in `pdf_template_deleted`, `pdf_template_disabled`, `pdf_version_not_found`, `pdf_version_is_draft`. Clone mode does not compile the merged schema (publish and draft updates do); if an upstream PDF made the schema incompatible, a later `PUT` or console publish rejects it with `400 variable_schema_conflict`.
- Direct mode returns no `droppedAttachments` (invalid attachments fail the request with `400 attachment_pdf_not_published`).

**Response `201 Created`** (direct mode; clone mode adds `droppedAttachments`):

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
| `subject` | Yes | Request rejected before the handler runs (Axum JSON data error, HTTP 422 plain text) |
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
      "filenameRule": "Invoice-{{invoiceNo}}.pdf",
      "dataPath": "invoice"
    }
  ],
  "sampleData": {
    "customerName": "Harbor Freight GmbH",
    "invoiceNo": "INV-2026-0812",
    "invoice": { "consignee": { "name": "Harbor Freight GmbH" }, "amount": 12480.5 }
  },
  "changelog": "Add invoice attachment"
}
```

Validation order on save: name/description (create only) → subject → bodyFormat → bodyContent size → interpolation → variables → attachment slots → sampleData object/size → changelog → (transaction) plan gate → PDF attachment resolution (`FOR SHARE`) → merged schema compile → draft status check → write. A merged-schema conflict is therefore reported after attachment validation; a non-draft version after schema validation.

**Response `200 OK`**: `{ "versionId", "schemaHash", "varCount", "attachmentCount", "changelog", "updatedAt" }`.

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

- Input: trimmed; ≤ 500 characters; `\r`, `\n`, `\0` rejected (`400 invalid_template_params` "Email subject cannot contain newline or NUL characters."). Other control characters are not rejected at save.
- Interpolation: `{{key}}` / `{{dotted.path}}` resolved against root `data`; missing values render as empty strings.
- Rendering: after interpolation the server strips all control characters (including `\r`, `\n`, `\0`), trims, and truncates to 500 characters. Resend sends also replace `\r`/`\n`/`\0` with spaces in the JSON subject; SMTP header assembly uses the sanitized subject.
- The console editor refuses to save an empty subject; the API accepts `subject: ""` on a draft. Set a real subject before publishing.

### 6.2 `bodyFormat` and rendering

| Format | Interpolation | Sanitization of the body | Rendered MIME parts | Preview / test-send |
| --- | --- | --- | --- | --- |
| `html` (default) | `{{var}}` interpolated with strict HTML entity escaping (`& < > " '`) | **None** — the template's own HTML is sent as authored; only variable values are escaped | `text/html` only | `bodyHtml` set, `bodyText: null` |
| `text` | `{{var}}` interpolated raw | None | `text/plain` only | `bodyHtml: null`, `bodyText` set |
| `markdown` | `{{var}}` interpolated HTML-escaped; the Markdown source then passes an HTML allowlist, is rendered by a built-in Markdown subset renderer, and the resulting HTML is allowlist-sanitized again | Raw HTML in the Markdown source is filtered to the safe tag allowlist; `<script>`, `<style>`, `<iframe>`, `<object>` blocks and all `on*` attributes are removed; links keep only `https://`, `http://`, `mailto:` | `multipart/alternative`: `text/plain` = raw interpolated Markdown source, `text/html` = safe rendered HTML | `bodyHtml` and `bodyText` both set (`bodyText` is the raw interpolated Markdown) |

Shared rules:

- Placeholder syntax is `{{key}}` or `{{nested.path}}`; keys are trimmed and resolved by dot lookup into root `data`. There are **no filters, conditionals, loops, or expressions** in email templates (unlike PDF template bind DSL).
- In `html` and `markdown`, `{{{...}}}` is rejected (`400 invalid_template_params`) and so is an unclosed `{{`. `text` allows `{{{` but still rejects unclosed `{{`.
- Unknown or missing variables render as empty strings; `null` renders empty; numbers/booleans render via their JSON text; objects/arrays render as JSON text.
- HTML escaping maps `&`→`&amp;`, `<`→`&lt;`, `>`→`&gt;`, `"`→`&quot;`, `'`→`&#x27;`.
- Markdown is a small built-in subset, not CommonMark: `# ` / `## ` / `### ` headings; `> ` blockquote (one line); `- ` / `* ` unordered list; `1. ` ordered list; fenced code blocks with ```` ``` ````; `---` / `***` horizontal rule; inline `**bold**`, `*italic*`, `` `code` ``, and Markdown links of the form `[label](https://example.com)`. Images and tables are not supported. Blank lines separate paragraphs.
- HTML allowlist tags (22): `p`, `br`, `hr`, `h1`–`h6`, `strong`, `b`, `em`, `i`, `u`, `s`, `code`, `pre`, `blockquote`, `ul`, `ol`, `li`, `a`. Disallowed tags are stripped (their text content is kept); dangerous blocks are removed entirely. `<a>` keeps only a safe `href` plus `rel="noopener noreferrer"`; `<br>` and `<hr>` are emitted self-closed.
- For raw HTML templates, write complete, email-client-friendly HTML: inline CSS only (no reliance on `<style>` if the recipient strips it), absolute `https://` links, and no scripts. The service does not validate or tidy your HTML.

### 6.3 `bodyContent`

- Size: ≤ 512 KiB measured in UTF-8 bytes (`bodyContent.len() > 524288` → `400 invalid_template_params`).
- Stored verbatim in `email_template_contents.body_content`.
- Interpolation validation as in §6.2; placeholders are resolved at render time (preview, test-send, delivery), not at save time. A placeholder that does not match any merged variable path is **not** rejected at save; it renders empty.
- `{{` inside a literal that is not meant as a placeholder (for example inline scripts or code samples) is parsed as an interpolation start and can trigger "unclosed `{{`". Avoid literal `{{` in HTML, or close it as `{{...}}`; for code samples in Markdown, be aware the same validation applies to the source.

### 6.4 `variables` — email-owned variable schema

`variables` is a JSON object mapping a dotted variable path to an `EmailVarSpec`:

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `type` | `"string"` \| `"number"` \| `"boolean"` \| `"date"` \| `"enum"` | required | `image`, `array`, `object` are explicitly rejected (`400 invalid_template_params`). Use lowercase type names; the `type` enum is matched case-sensitively (an uppercase value fails variable-spec deserialization with `400 invalid_template_params`). |
| `required` | boolean | `false` | In merged schema, required across sources is OR-ed |
| `default` | any JSON | absent | Metadata/sample hint only. **Not injected into delivery `data`**; the diff endpoint treats a newly required variable without `default` as breaking |
| `description` | string | absent | Merged into `inputSchema` property description; shown in variable summaries |
| `minLength`, `maxLength` | integer | absent | String length bounds (characters); `minLength > maxLength` rejected; merged with max/min intersection |
| `min`, `max` | number | absent | Numeric bounds; JSON aliases `minimum` and `maximum` are also accepted; `min > max` rejected; merged with max/min intersection |
| `values` | array | absent (required for `enum`) | Allowed enum values; JSON aliases `enum` and `choices` are also accepted; must be non-empty for `enum`; merged by intersection |

Key rules:

- Dotted keys with 1..=4 segments; each segment matches `[a-zA-Z_][a-zA-Z0-9_]*`; empty segments rejected.
- Reserved segments `__proto__`, `constructor`, `prototype` are rejected.
- Dotted keys describe nested object paths in `data` (for example `consignee.name` means `data.consignee.name`). A scalar key `a` cannot coexist with any key under `a.` (such as `a.b`), and an attachment `dataPath` named `a` cannot coexist with a scalar variable `a`; those structural collisions are merged-schema conflicts (`variable_schema_conflict`, see §7).
- There is no separate numeric count cap enforced by the email module; each PDF template's own variable schema is capped by the PDF engine (≤ 200 variables per PDF template).
- Email variable specs can be read back from version detail (`variables`) and merged with attachment variables in template detail (`variables[]` summaries and `inputSchema`).

Example covering every type:

```json
{
  "customerName": { "type": "string", "required": true, "minLength": 2, "maxLength": 120 },
  "orderNo": { "type": "string", "required": true, "maxLength": 40, "description": "Used in the subject and attachment filename" },
  "orderTotal": { "type": "number", "required": true, "min": 0, "max": 1000000 },
  "isPriority": { "type": "boolean", "required": false, "default": false },
  "estimatedDelivery": { "type": "date", "required": false, "description": "YYYY-MM-DD" },
  "shippingMethod": { "type": "enum", "required": true, "values": ["standard", "express"] }
}
```

`enum` variables are emitted as `{ "enum": [...] }` in `inputSchema`; all other types carry a JSON Schema `type`. `date` is emitted as `{ "type": "string", "format": "date" }`; runtime validation checks only that the value is a string.

### 6.5 `attachments` — PDF attachment slots

Each slot (`AttachmentSlotInput`) recognizes these fields:

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `pdfTemplateId` | string | Yes | Must be a **workspace** PDF template (`pdf_workspace_templates`, not the official library), enabled, with a non-null active version, not deleted. Otherwise `400 attachment_pdf_not_published`. |
| `pdfVersionId` | string \| null | No | Optional pin. If set: must belong to that PDF template and have status `active` or `published` (a `draft` version returns `400 attachment_pdf_not_published`). Omit or `null` to follow the PDF's active version dynamically (`COALESCE(pdfVersionId, pdf.activeVersionId)`). |
| `filenameRule` | string | Yes | 1..=240 characters (trimmed); `\r`, `\n`, `\0` rejected; `{{...}}` validated in text mode. |
| `dataPath` | string \| null | No | Optional namespace path, 1..=4 dotted segments `[a-zA-Z_][a-zA-Z0-9_]*`; reserved words rejected; empty/whitespace normalized to `null`. |

Semantics:

- **Order and count**: max 10 slots. `slotIndex` is assigned from array order (`0..=9`) after invalid slots are dropped (clone mode) or as supplied (strict mode). Slots are rendered in `slotIndex` order and attached in that order.
- **Repeat the same PDF**: the same `pdfTemplateId` may appear in multiple slots, typically with different `dataPath` values (e.g. one packing list per container). Without distinct `dataPath` (or compatible merged variable types) the PDF variables merge into the same paths and can conflict.
- **Version resolution**: `resolvedPdfVersionId = COALESCE(pdfVersionId, pdf.activeVersionId)`. A `pdfVersionId` pin is validated at save/publish/deliver; an unpinned slot follows the PDF's active version and its schema can change when the PDF template publishes a new version.
- **`filenameRule` rendering**: interpolated against **root `data`** (not the attachment's `dataPath` slice) at preview/test-send/delivery. Then sanitized: control characters, `/`, `\`, `<`, `>`, `:`, `"`, `|`, `?`, `*` are replaced with `-`; all `..` sequences become `-`; whitespace is collapsed; leading/trailing `.` `-` spaces are trimmed; a `.pdf` suffix is guaranteed; the stem is capped so the result is ≤ 180 characters including `.pdf`. If the stem is empty, the PDF template's name is used as the fallback; if that is also empty, the file is named `document.pdf`. Missing variables render empty before sanitization.
- **`dataPath` rendering**: when rendering the attachment PDF, the worker passes `data[dataPath]` (the nested object) as the PDF's input data. When `dataPath` is null, the root `data` object is passed. If the path is missing, an empty object `{}` is passed (required PDF variables are already caught earlier by merged-schema validation, because a required PDF variable makes its namespace path required).
- **Unknown fields**: `serde` ignores unknown fields in a slot object, but the required `filenameRule` must still be present. Do not use `templateId`, `versionId`, or `filename` — those names come from a stale documentation example and do not populate the slot. If `filenameRule` is absent, the JSON extractor rejects the body before handler validation: HTTP `422` with a plain-text Axum rejection (not the JSON error envelope).
- **Attachment paths in data**: with `dataPath: "invoice"`, a PDF variable `consignee.name` becomes merged path `invoice.consignee.name` (i.e. `data.invoice.consignee.name`). `filenameRule: "Invoice-{{invoiceNo}}.pdf"` still reads `data.invoiceNo`.
- **PDF source constraints**: attachment rendering disables Typst (`allow_typst: false`, workspace templates are scene-only), renders at most 100 pages per attachment for async delivery (50 pages for console test-send), and runs with `DataImagePolicy::TempOnly`. Dynamic image values in delivery `data` are therefore not usable: `asset:`/`builtin:`/`data:`/`https://` values are rejected (`temp_asset_protocol_forbidden`), and `tmp:` references have no batch-token/temp-asset resolution on the email path (`asset_not_found`). Keep images in the PDF template as static `asset:`/`builtin:` elements or variable defaults.
- **Reference protection**: slots of a template's `draft` and `active` versions are indexed in `email_template_pdf_refs`. A PDF template referenced there cannot be disabled/deleted in the console (`409 pdf_template_in_use`). A template soft-delete or publish clears the appropriate refs.

### 6.6 `sampleData`

- Must be a JSON object; serialized size ≤ 512 KiB (`400 invalid_template_params` otherwise).
- Used by the console editor/preview as the default `data`, and by console `test-deliver` when `data` is omitted.
- **Not** validated against the merged schema on create or update. Preview does not validate it either; `test-deliver` `mode: "send"` and delivery do validate `data` against the merged schema. Keep `sampleData` valid so previews work and humans can test-send.
- Not used automatically by `/api/v1/deliver*`: delivery always validates the `data` you send (default `{}`).

### 6.7 `changelog`

- Trimmed; ≤ 500 characters (`400 invalid_template_params`).
- Stored per version; shown as `latestChangelog` (draft preferred over active) and in version history. Its default differs by operation (see §4 and §5).
- On console publish, an optional `changelog` in the publish body can replace the draft's changelog for the promoted version.

## 7. Merged input schema

The merged schema is compiled from email-owned `variables` plus each attachment's PDF template variables (from the PDF version resolved by `COALESCE(pdfVersionId, activeVersionId)`). It is emitted as a closed JSON Schema Draft 2020-12 document with `additionalProperties: false` at every object level.

### 7.1 Compilation and namespaces

1. Each email variable is inserted at its dotted path (e.g. `customerName`, `consignee.name`).
2. For each attachment:
   - If `dataPath` is set (e.g. `invoice`), it becomes a nested object namespace: every PDF variable `key` is inserted at `invoice.<key>`. The namespace itself cannot collide with a scalar variable of the same path or with a leaf beneath a conflicting path.
   - If `dataPath` is null/absent, each PDF variable is inserted at its own path in the root namespace. This is how a PDF variable `invoiceNo` shares the root `invoiceNo` used by the subject/filename with only one value in `data`.
   - Two slots sharing the same `dataPath` merge their variables under that namespace by the same rules below.
3. PDF variable types map as: `string` → `string` (or `enum` when the PDF variable declares `choices`), `number` → `number`, `boolean` → `boolean`, `color` → `string`, `image` → `string`, `array` → `array` (with `items` from `itemFields` or `itemType`, `minItems`, `maxItems`). PDF `maxLength`, `min`, `max`, `choices`, `label`/`description` are carried over; PDF has no `minLength`.
4. Required object parents: an object path is itself `required` when any of its children is required (e.g. if `invoice.consignee.name` is required, `invoice` and `invoice.consignee` appear in `required`).

### 7.2 Same-path merge and conflict matrix

| Situation at the same path | Result |
| --- | --- |
| Same effective kind (e.g. both `string`; PDF string with `choices` counts as `enum`) | Merge: `required = A.required OR B.required`; `minLength`/`minimum` = max of the two; `maxLength`/`maximum` = min of the two; for `enum`, `values = intersection` (empty intersection is a conflict); for `array`, `itemType`/`itemFields` must match and `minItems`/`maxItems` use max/min; description keeps the first available |
| Empty intersection (e.g. `min: 100` and `max: 50`, or `minLength > maxLength`) | Conflict → `400 variable_schema_conflict` |
| Different effective kinds (e.g. email `string` vs PDF `number`; email `number` vs PDF `color`) | Conflict → `400 variable_schema_conflict` |
| Disjoint enum values | Conflict → `400 variable_schema_conflict` |
| Scalar path vs a nested path (`a` vs `a.b`), or `dataPath` namespace vs scalar variable of the same name | Conflict → `400 variable_schema_conflict` |
| Array variables from different PDFs with different item schemas | Conflict → `400 variable_schema_conflict` |
| Different slots with disjoint top-level namespaces or distinct keys at root | Coexist |

Conflict response body (HTTP `400`):

```json
{
  "error": "variable_schema_conflict",
  "message": "Variable `amount` has conflicting types (`number` vs `string`). Use `dataPath` on the attachment to isolate.",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "path": "amount",
  "sources": ["email", "pdf:K7mN2pQ9xR4"],
  "billed": false
}
```

`sources` contains `"email"` and/or `"pdf:<pdfTemplateId>"`. Fix by renaming a variable or assigning `dataPath` to isolate one attachment. Note that a conflict can appear later without any change to the email template if an unpinned attachment PDF publishes an incompatible active version; pin `pdfVersionId` to prevent drift.

### 7.3 Runtime validation of `data`

`data` must be a JSON object (otherwise `422 schema_validation_failed` with a `$`/`invalid_type` error; for a batch the same `$` path is returned with `index` set to the recipient index). Validation walks the closed schema:

| `code` | Meaning |
| --- | --- |
| `required` | Required key missing or `null` |
| `invalid_type` | Wrong JSON type (or `data` not an object) |
| `unknown_field` | Key not declared in the closed schema |
| `invalid_enum` | Value not in the merged enum |
| `min_length` / `max_length` | String character-length bound violated |
| `minimum` / `maximum` | Numeric bound violated |
| `min_items` / `max_items` | Array length bound violated |

Behavior details:

- Optional fields may be omitted or `null` (`null` is accepted and skipped). Required fields fail on missing or `null`.
- A required `string` passes with `""` unless a `minLength > 0` is declared (then `min_length` fails).
- `date` format is not validated at runtime; only string type is enforced.
- Email variables never produce `type: "array"`; arrays can only come from PDF attachment variables. PDF `color`/`image` variables validate as strings in `data` (for example `asset:<sha256>` or a `tmp:` reference); the image reference is then checked by the PDF engine when rendering the attachment (see §6.5 for the email-path image limitation).
- Unknown fields are always rejected — do not send extra keys "just in case", including keys that only belong to a `dataPath` namespace at the root or vice versa.

Errors are returned inside `fields[]`:

```json
{
  "error": "schema_validation_failed",
  "message": "Input data failed merged email template schema validation.",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "billed": false,
  "fields": [
    { "path": "invoice.consignee.name", "code": "required", "message": "Missing required field `invoice.consignee.name`." },
    { "path": "invoice.amount", "code": "invalid_type", "message": "Field `invoice.amount` must be a number." },
    { "path": "extra", "code": "unknown_field", "message": "Unknown field `extra` is not permitted by closed schema." }
  ]
}
```

For batch requests, each schema field error also carries `"index": <recipientIndex>` (its `path` stays relative to that recipient's `data`, e.g. `invoice.consignee.name`). An invalid `recipients[i].to` entry is reported in the same `fields[]` array as `{ "index": i, "path": "recipients[i].to", "code": "invalid_email", "message": "..." }`. Individual schema errors are capped at 50 entries (`fields[]`); invalid emails and other recipient-level checks share the same 50-entry cap.

### 7.4 Example merged schema

Email variables (`customerName` with `minLength` 2 / `maxLength` 120, `invoiceNo` with `maxLength` 32) plus one attachment with `dataPath: "invoice"` whose PDF exposes `consignee.name` (string, required), `amount` (number, min 0, required), and `currency` (string, required):

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "customerName": { "type": "string", "minLength": 2, "maxLength": 120, "description": "Recipient name" },
    "invoiceNo": { "type": "string", "maxLength": 32 },
    "invoice": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "consignee": {
          "type": "object",
          "additionalProperties": false,
          "properties": { "name": { "type": "string" } },
          "required": ["name"]
        },
        "amount": { "type": "number", "minimum": 0 },
        "currency": { "type": "string" }
      },
      "required": ["consignee", "amount", "currency"]
    }
  },
  "required": ["customerName", "invoiceNo", "invoice"]
}
```

`schemaHash` is the SHA-256 hex digest of the canonical JSON `{ "variables": <sorted email variable map>, "attachments": [<stored slots with slotIndex, pdfTemplateId, pdfVersionId, filenameRule, dataPath>] }`. It changes when email variables or attachment slots change (including slot order, filename rule, data path, or pin), and does **not** change when only subject, body, sampleData, or changelog change. `varCount` is the count of email-owned variables; `attachmentCount` is the count of kept slots.

## 8. Authoring guidance

- **Start from the PDF attachment's schema.** `GET /api/v1/templates/{pdfTemplateId}` returns that PDF's `inputSchema`. Use it to choose root email variables versus namespaced attachment variables. Do not declare email variables for array/image PDF inputs; let the PDF contribute them.
- **Decide the shared root contract deliberately.** Variables used in `subject` or `filenameRule` must exist at the root of `data`: declare them as email variables (or have a root-level attachment PDF declare them). With `dataPath`, the attachment's copy lives inside the namespace and is not visible to `filenameRule`/`subject`.
- **Use `dataPath` for repeated PDF templates and colliding names.** One `dataPath` per business document (`invoice`, `packing`, `certificate`) is a good convention; `doc1`, `doc2` works for generic repeats.
- **Pin `pdfVersionId` when the PDF contract is stable and the email is long-lived.** Unpinned slots follow the PDF's active version; a later PDF publish can change required data or cause a conflict. Pinning freezes the schema at the chosen published version, but the PDF template still cannot be disabled/deleted while referenced.
- **Keep required fields friendly.** Give email variables `description` and `sampleData` values; set `minLength`/`max` and `enum` when they protect the email from empty or unintended values. Do not rely on `default` to fill delivery data.
- **HTML vs Markdown.** Use `html` when you need full layout control and can author safe markup. Use `markdown` when you want simple text with automatic safe HTML; remember Markdown links allow only `https://`, `http://`, and `mailto:` and that images are not rendered.
- **Test in the console.** After creating/updating a draft, ask a human to run `test-deliver` preview (free, 60/min) and test send (free, 30/h) with `sampleData` or real data before publishing. The API/MCP has no preview or test-send.

## 9. Validation checklist for a template payload

- [ ] `name` 1..=80; `description` ≤ 500; `changelog` ≤ 500.
- [ ] `subject` ≤ 500, no `\r`/`\n`/`\0`, all `{{...}}` closed; consider non-empty.
- [ ] `bodyFormat` in `html`/`text`/`markdown`; content matches format; unclosed `{{` absent; `{{{` absent unless `text`.
- [ ] `bodyContent` ≤ 512 KiB; `sampleData` is an object ≤ 512 KiB.
- [ ] Email variable keys valid and not reserved; enum has non-empty allowed values; no `image`/`array`/`object`; bounds sane.
- [ ] Each attachment: enabled workspace PDF with active version; optional `pdfVersionId` belongs and is `active`/`published`; `filenameRule` 1..=240 without control chars and with root-resolvable variables; `dataPath` valid and conflict-free; ≤ 10 slots.
- [ ] Merged `inputSchema` compiles (fetch template detail after save) and `sampleData` validates against it.
- [ ] On `PUT`, you sent `subject`, `bodyFormat`, `bodyContent`, `variables`, and explicitly included the existing `attachments`, `sampleData`, and `changelog` you want to keep.

## Doc-vs-code notes

- `architecture/apis/email_template.md` §5.2 shows delivery attachment overrides as `{ "templateId", "versionId", "filename", "dataPath" }`. The actual field names (for both template slots and delivery overrides) are `pdfTemplateId`, `pdfVersionId`, `filenameRule`, `dataPath` (`schema_merger.rs::AttachmentSlotInput`, MCP `attachmentSlotSchema`).
- The API doc says `subject` and `filenameRule` reject "control characters"; save-time validation rejects only `\r`, `\n`, `\0` (other control characters are stripped at render time by `sanitize_header_line`, or replaced by `-` in filenames).
- The API doc says merged-schema conflicts on `GET /api/v1/email-templates/{id}` return `400 variable_schema_conflict`. Actual GET detail/list code falls back to `variables: []` and `inputSchema: {}` when compilation fails; conflicts are enforced (as `400 variable_schema_conflict`) on draft save, publish, `test-deliver` send, and delivery.
- `architecture/designs/mail_delivery_pipeline.md` describes filename sanitization as `<= 180` characters; the input `filenameRule` limit is 240 and the rendered/sanitized filename is capped at 180 including `.pdf`.
- `architecture/apis/open_api.md` §6.1 lists list items without `attachments`/`variables`, but the implementation returns both; and the v1 list field is `activeVersionNum`, while the v1 detail uses `activeVersionNumber`.

## Sources

- Docs: `architecture/apis/email_template.md` (§1, §3, §4, §5.5), `architecture/apis/open_api.md` (§1.2–1.3, §6), `architecture/models/email_template.md` (DDL constraints), `architecture/designs/mail_delivery_pipeline.md` (§2), `architecture/designs/mail_routing_and_security.md`.
- Code: `pdfpost-api/src/email_templates/mod.rs` (limits, validators), `schema_merger.rs` (`EmailVarSpec`, slots, `dataPath`, merge/conflict, JSON Schema, validation), `sanitizer.rs` (interpolation, HTML/Markdown, header/filename sanitization), `templates.rs` (create, routing binding, attachment resolution, detail), `versions.rs` (versions, save, publish, test-deliver, logs), `data_plane.rs` (create/list/detail v1, deliver), `pdfpost-api/src/mail_transport.rs` (MIME assembly), `pdfpost-pdf/src/{assets,service.rs,schema/runtime.rs}` (image policy, page limits), `pdfpost-api/src/pdf_templates/asset_resolver.rs`.
- Tests/types: `pdfpost-api/tests/email_templates_and_deliver_tests.rs`, `pdfpost-api/tests/open_api_v1_integration_tests.rs`, `pdfpost-web/src/lib/email-templates/types.ts`, `pdfpost-mcp/src/lib/mcp/tools/shared.ts`.
