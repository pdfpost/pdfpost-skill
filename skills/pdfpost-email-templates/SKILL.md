---
name: pdfpost-email-templates
description: Author and operate PDFPost email templates and email delivery. Covers the email template JSON (subject, bodyFormat html/text/markdown, bodyContent, variables, PDF attachment slots with dataPath/pdfVersionId/filenameRule, sampleData), creating and updating drafts through the PDFPost Open API or hosted MCP server, the merged email+PDF variable schema and conflict rules, console publishing/enabling/routing/test-sends, and asynchronous single or batch delivery with dynamically rendered PDF attachments. Use when a task involves transactional email with PDF attachments, email template drafts, email variables, attachment slots, merged input schema, mail channels or routing rules, delivery receipts, delivery logs, bounces, or email template errors.
---

# PDFPost Email Templates

PDFPost email templates render an email (subject + HTML, text, or Markdown body) and up to 10 dynamically rendered PDF attachments from one JSON `data` object, then deliver it through the workspace's own mail channels. This skill teaches how to author, validate, and hand off an email template, then deliver with it and read the delivery receipt.

## Read this first: who can do what

Open API (`/api/v1/*`) and the hosted MCP server expose the **same** email capabilities. Both are **draft-only** for template authoring and **delivery-only** for sending.

| Capability | MCP / Open API | PDFPost console (human) |
| --- | --- | --- |
| Create an email template + initial draft | Yes — `create_email_template` / `POST /api/v1/email-templates` | Yes |
| Read template, merged schema, versions, logs | Yes | Yes |
| Create a draft version, read and replace draft content | Yes (drafts only) | Yes |
| Preview rendering / send a test email | **No** — console only (`test-deliver`) | Yes |
| Publish a draft (promote to `active`), enable/disable | **No** — console only | Yes |
| Delete / duplicate template, edit name, description, routing binding | **No** — console only | Yes |
| Create mail channels and routing rules | **No** — console only | Yes |
| Deliver single / batch email, poll delivery job | Yes — `deliver_email`, `deliver_email_batch`, `get_job` | Yes |
| Create API keys / workspaces / upload assets | **No** — console only | Yes |

Hard boundaries (do not promise otherwise):

- **Draft-only writes.** `/api/v1/*` has no publish, enable, disable, delete, duplicate, metadata `PATCH`, `create-draft`, `diff`, or `test-deliver` routes; requests to those paths return `404`/`405`. A human publishes and enables in the console.
- **Delivery needs an enabled template with an active/published version.** A draft, an unlaunched template, or a disabled template never delivers (`400 email_template_disabled`; an explicit draft `versionId` returns `400 invalid_template_params`).
- **Email requires Pro or Business** (`allow_email_delivery = true`). Free workspaces get `403 plan_email_not_supported` on every email endpoint and cannot create an `email`-scoped key.
- **Scopes**: `templates:read` (read templates/versions; detail returns merged schema), `templates:write` (create template/draft, update draft), `email` (deliver, batch, delivery job), `logs:read` (template logs). Every key also carries `workspace:read`. Missing scope → `403 insufficient_scope` with `requiredScope`.
- **Current delivery limitation**: `/api/v1/deliver*` workers send only through **BYO channels** (`byo_resend`, `byo_smtp`, `byo_ses`). `managed_domain` channels are filtered out by the delivery worker: a request routed only to a `managed_domain` channel is accepted (`202`) by submission preflight, then its job item fails with `mail_channel_disabled` and nothing is sent. Configure a BYO channel for API/MCP delivery. See [delivery-and-routing.md](references/delivery-and-routing.md) (§7.5).

## What an email template is

An email template is an identity (`name`, `description`, routing binding) plus versions. Each version holds content: `subject`, `bodyFormat`, `bodyContent`, `variables` (email-owned inputs), `attachments` (PDF slots), `sampleData`, `changelog`.

- Version states: `draft` (the only writable state, no version number) → publish → `active` (the default delivery version; the old `active` becomes immutable `published`).
- Template states derived from `enabled` + `activeVersionId`: `unlaunched` (never published), `enabled`, `disabled`.
- **One draft per template.** Creating another draft returns `409 draft_already_exists`; update the existing draft with `PUT` instead.
- **Merged data contract**: at save/publish/delivery time the server compiles a closed JSON Schema (`inputSchema`, `additionalProperties: false`) from the email-owned variables **plus every attachment PDF template's variables**. Delivery `data` must match that merged schema.
- `schemaHash` is a SHA-256 over `{variables, attachments}` only — it does not change when only subject/body/sampleData/changelog change.

Minimal create payload (`POST /api/v1/email-templates` or MCP `create_email_template`):

```json
{
  "name": "Order confirmation",
  "description": "Sent when an order is confirmed",
  "mailBindingType": "rule",
  "mailRoutingRuleId": "R2sT5uV8wX1",
  "subject": "Order {{orderNo}} confirmed",
  "bodyFormat": "html",
  "bodyContent": "<p>Hi {{customerName}},</p><p>Your order <strong>{{orderNo}}</strong> is confirmed.</p>",
  "variables": {
    "customerName": { "type": "string", "required": true, "minLength": 2, "maxLength": 120 },
    "orderNo": { "type": "string", "required": true, "maxLength": 40 }
  },
  "attachments": [],
  "sampleData": { "customerName": "Alice", "orderNo": "SO-2026-0101" },
  "changelog": "Initial draft"
}
```

`mailBindingType` and its id may all be omitted on a draft, but a human must bind a channel or routing rule in the console before the first publish (otherwise `400 email_template_routing_required`).

## Authoring workflow (Open API / MCP)

Use `get_workspace` first; the MCP tool names are listed in parentheses. Base URL for raw HTTP: `https://api.pdfpost.app/api/v1`, `Authorization: Bearer ppk_...`. See [workflows.md](references/workflows.md) for complete call sequences with requests and responses.

1. **Check plan, scopes, and resources.** `get_workspace` → confirm `planCode` is `pro`/`business`, `allowEmailDelivery: true`, the key has the scopes you need, and remaining quota. For attachments, `list_pdf_templates` (`status=enabled`) → `get_pdf_template` to read each PDF template's `inputSchema` (its variables become attachment variables).
2. **Design the content.** Pick `bodyFormat` (`html` default, `text`, or `markdown`; the console editor only offers `html` and `markdown`). Use `{{var}}` / `{{nested.path}}` placeholders only — no filters or conditionals. In `html` and `markdown`, `{{{...}}}` and unclosed `{{` are rejected. Author variables with the email types `string | number | boolean | date | enum` (never `image`/`array`/`object`). Plan attachment slots last; see [template-json.md](references/template-json.md).
3. **Create the template + initial draft.** `create_email_template` / `POST /api/v1/email-templates`. Returns `201` with `id`, `draftVersionId`, `status: "unlaunched"`, `enabled: false`, `varCount`, `attachmentCount`, `schemaHash`. For a ready-to-adapt payload with two attachments, see [invoice-email-with-pdf-attachment.json](examples/invoice-email-with-pdf-attachment.json).
4. **Read it back, then iterate.** `get_email_template_version` / `GET /api/v1/email-templates/{id}/versions/{versionId}` returns the full content. Update with `update_email_template_draft` / `PUT .../versions/{versionId}` — this is a **full replacement**: `subject`, `bodyFormat`, `bodyContent`, and `variables` are required; omitted `attachments` → `[]`, `sampleData` → `{}`, `changelog` → `""`. To start from an existing active/published version instead, call `create_email_template_version` / `POST .../versions` with `sourceVersionId` (clone) or direct content fields. See [draft-update-request.json](examples/draft-update-request.json).
5. **Resolve merged-schema conflicts.** Same path declared by the email and an attachment (or two attachments) must have a compatible type; otherwise save fails with `400 variable_schema_conflict` (`path`, `sources[]`). Fix by renaming or by giving one attachment a `dataPath` (for example `"invoice"`), which moves its variables under `data.invoice.*`. A `dataPath` also isolates two slots that attach the same PDF template.
6. **Hand off to the console.** A human must: bind the template to a channel or routing rule if not already bound (first publish requires it), **publish** the draft (`POST /api/email-templates/{id}/versions/{versionId}/publish`; the **first publish auto-enables** the template), and optionally preview/test-send (`test-deliver`; free, 0 quota). Then check `get_email_template` → `enabled: true`, `activeVersionId` set, and inspect `inputSchema` for the exact delivery contract.
7. **Deliver.** `deliver_email` / `POST /api/v1/deliver` for one `to` plus up to 10 `cc`; `deliver_email_batch` / `POST /api/v1/deliver/batch` for `1..max_batch_size` recipients. Both return `202` + `jobId`; persist it and poll `get_job` / `GET /api/v1/jobs/{jobId}` with backoff until `succeeded`, `partial_failed`, or `failed`. Polling is **required** to learn the delivery outcome and `billed`.
8. **Inspect logs.** `get_email_template_logs` / `GET /api/v1/email-templates/{id}/logs` returns recent audit rows (≤ 100, plan retention window, recipients masked). `logs:read` scope required.

Example delivery for the order-confirmation template after publish (the invoice template's delivery payload is [delivery-request.json](examples/delivery-request.json)):

```json
{
  "emailTemplateId": "E7oRdErC1a2",
  "to": "buyer@example.com",
  "cc": ["ops@example.com"],
  "replyTo": "support@example.com",
  "data": { "customerName": "Alice", "orderNo": "SO-2026-0101" }
}
```

(That `data` matches the minimal two-variable payload above. The fuller [order-confirmation-email.json](examples/order-confirmation-email.json) additionally requires `orderTotal`, `currency`, `shippingMethod`, and `estimatedDelivery` in `data`.)

## Delivery essentials

- **Attachments**: omit `attachments` to use the template version's default slots; pass `attachments: []` to send none; pass a full slot array to override. Each override slot has `pdfTemplateId`, optional `pdfVersionId`, `filenameRule`, and optional `dataPath` — the same shape as template slots. An override **replaces** the default slots and therefore changes which attachment variables the merged schema requires from `data`.
- **Routing precedence**: explicit `channelId` or `routingRuleId` (mutually exclusive — both returns `400 invalid_deliver_routing`) overrides the template's binding; omit both to use the template binding. API overrides must belong to the workspace.
- **Routing behavior**: a single channel or a `single` rule never fails over. A `random_pool` rule picks a healthy channel at random and retries once on another healthy channel only for channel/transport-level errors (`429`/`5xx`, timeouts, SMTP `421/450/451`, auth failures). Recipient rejection (`550`/`551`/`553`) and payload-too-large (`552`) are never failed over.
- **Async + billing**: submission reserves quota `(N attachments, 1 email)` per message (`N` = resolved attachment count); a synchronous send failure or attachment render failure releases the reservation (`billed.pdf = 0`, `billed.email = 0`). A `250 OK` commits the charge. A later webhook hard bounce does **not** refund quota — it only updates `deliverySummary` (`delivered`/`bounced`/`complained`) and the audit/item status. Batch settles per successfully sent recipient (partial failures refund the rest).
- **Job view**: `GET /api/v1/jobs/{jobId}` returns `status`, `total`, `completed`, `failed`, `progressPct`, `billed {pdf, email}`, `deliverySummary {queued, sending, delivered, bounced, complained, failed}`, `totalErrors`, and up to 100 `errors[]` (`index`, `errorCode`, `message`). For a `single_deliver` job, `messageId`, `channelId`, and `routingMatchedBy` are included once available.
- Full payloads, routing/channel rules, test-deliver, webhooks, circuit breaker, and logs: [delivery-and-routing.md](references/delivery-and-routing.md).

## Limits at a glance

| Item | Limit | Notes |
| --- | --- | --- |
| Plan | Pro / Business only | Free: `403 plan_email_not_supported` |
| Email quota / month | Pro 100,000; Business 1,000,000; Free 0 | One email charge per sent message plus one PDF charge per rendered attachment |
| `name` | 1..=80 chars (trimmed) | `description` ≤ 500; `changelog` ≤ 500 |
| `subject` | ≤ 500 chars | No `\r`, `\n`, or `\0`; trimmed; rendered subject truncated to 500 |
| `bodyContent` | ≤ 512 KiB (bytes) | `sampleData` ≤ 512 KiB, must be a JSON object |
| Email variables | types `string \| number \| boolean \| date \| enum` | Dotted keys 1..=4 segments; no `image`/`array`/`object` |
| Attachment slots | ≤ 10 (`slotIndex` 0..9) | Same PDF template may repeat with different `dataPath` |
| Attachment PDF | enabled + active version | Optional `pdfVersionId` pin must be `active`/`published` |
| `filenameRule` | 1..=240 chars | No `\r`/`\n`/`\0`; sanitized result ≤ 180 chars incl. `.pdf` |
| `dataPath` | 1..=4 dotted segments | `[A-Za-z_][A-Za-z0-9_]*` per segment; reserved words rejected |
| Rendered attachments | ≤ 18 MiB total per message | Over limit aborts before sending and releases quota |
| Recipients per message | 1 `to` + ≤ 10 unique `cc` (≤ 11 total) | Batch size: Pro 100, Business 200 (`max_batch_size`) |
| Version list | ≤ 25 latest | Draft first, then version number/created time descending |
| Logs | ≤ 100 rows per request | Clipped to plan retention (Free 7 / Pro 30 / Business 90 days) |
| Workspace rate limit | Free 20 / Pro 45 / Business 90 rpm | `429 rate_limit_exceeded` with `retryAfterSecs` |
| Routing rules / channels | ≤ 50 rules; Pro 3 / Business 100 channels | Channels and rules are created in the console |
| Idempotency | 24 h replay | Same key + same payload; mismatch → `409 idempotency_key_payload_mismatch` |
| Request JSON body | ~2 MiB (Axum default; no override in router) | Larger raw JSON → `413` plain text; documented 32 MiB batch / 36 MiB MCP caps are not reachable through `/api/v1/*` until the limit is raised — keep payloads compact |

Limits and validation stages with sources: [limits-and-validation.md](references/limits-and-validation.md).

## Gotchas agents get wrong

- **The `filenameRule` variable comes from root `data`.** A slot with `dataPath: "invoice"` renders its PDF from `data.invoice`, but `filenameRule` is interpolated against the root `data` object. Declare filename variables at the root (for example as email variables) or use a literal filename; a variable that exists only under a `dataPath` renders as empty and the filename falls back to the PDF template name.
- **`PUT` is a total replacement.** Send the full intended state. Omitting `attachments`, `sampleData`, or `changelog` clears them (`[]`, `{}`, `""`). Read the version first and echo existing values.
- **The email template you just created is invisible in the default list.** `GET /api/v1/email-templates` defaults to `status=enabled`; pass `status=all` (or `unlaunched`, `has_draft`) to find drafts.
- **The API accepts `bodyFormat: "text"`, but the console editor only edits `html` and `markdown`.** Keep `text` templates consistent with what the console can round-trip if humans will maintain them.
- **`default` on an email variable is metadata, not a delivery default.** Missing optional values render as empty strings; required values must be supplied in `data`. A required `string` accepts `""` unless `minLength` is set. `date` is emitted as `{ "type": "string", "format": "date" }` but runtime validation only checks that it is a string.
- **`data` is closed.** Unknown fields fail with `unknown_field`; optional fields may be `null`; missing required fields fail with `required`. Always fetch the merged `inputSchema` from the template detail and build `data` against it.
- **Overriding `attachments` changes the required `data`.** The merged schema is recompiled from the email variables plus the *override* slots, not the template defaults.
- **`channelId` and `routingRuleId` are mutually exclusive**, and an override replaces the template binding. Prefer omitting both so routing changes in the console take effect.
- **Delivery by API/MCP needs a BYO channel.** `managed_domain` channels are filtered out by the delivery worker; a route with only managed-domain targets is accepted at submission but its job fails with `mail_channel_disabled`. Console test sends are not affected.
- **A hard bounce is not a refund.** Quota is charged when the provider accepts the message (`250 OK`); later bounces update `deliverySummary`/status only.
- **202 responses are not the delivery result.** Single delivery returns `jobId`, `requestId`, `status: "queued"`, `pollUrl`, `estimatedAttachments`; batch adds `total`. Poll `GET /api/v1/jobs/{jobId}`; do not busy-loop.
- **Version-detail and template-detail shapes differ.** Template detail returns `variables` as an array of merged summaries (`{key, type, required, source}`) and `attachments` with the resolved `pdfVersionId`; version detail returns the raw `variables` map, configured slots, `inheritedVariables` (whose `key` already includes any `dataPath` prefix), and `sampleData`.
- **An upstream PDF upgrade can break an unpinned attachment.** Publishing a new active version of a PDF template changes attachment variables for slots without `pdfVersionId`. Pin `pdfVersionId` when the contract must not drift. If a conflict exists, template detail/list may return empty `variables`/`inputSchema`; delivery and publish return `400 variable_schema_conflict`.
- **Email addresses on delivery**: `to` must be one valid address; `cc` duplicates (case-insensitive) are de-duplicated before the ≤ 10 check; `to + cc` may not exceed 11. An invalid address is reported as `400 invalid_mail_channel_params` (batch invalid `to` appears in the `422 schema_validation_failed` `fields[]` array instead).
- **HTML variables are escaped, raw template HTML is not.** `{{var}}` values are HTML-entity escaped in `html` bodies; the template's own markup is sent as authored. In `markdown`, raw HTML in the source is reduced to the 22-tag safe allowlist (dangerous blocks and `on*` attributes removed) before rendering. Never try to inject markup through variables.
- **Request-shape errors bypass the JSON error envelope.** The handlers use Axum's JSON extractor directly: missing required fields or wrong JSON types (missing `name`, missing `subject`/`bodyFormat`/`bodyContent`/`variables` on `PUT`, a slot without `filenameRule`, `cc: null`, `attachments: null` on `PUT`) return `422` with a plain-text body; a non-JSON `Content-Type` returns `415`; malformed JSON returns `400`; a JSON body over ~2 MiB returns `413`. Inspect the text, fix the field/format, and retry. Details: [limits-and-validation.md](references/limits-and-validation.md) (§7.4).
- **Read the error.** `variable_schema_conflict` carries `path` and `sources[]`; `schema_validation_failed` carries `fields[]` with `path`/`code`/`message` (`required`, `invalid_type`, `unknown_field`, `invalid_enum`, `min_length`, `max_length`, `minimum`, `maximum`, `min_items`, `max_items`). Fix the payload and retry; validation failures charge nothing.

## Validation checklist

Before handing off to the console:

- [ ] Workspace is Pro/Business; `get_workspace` shows `allowEmailDelivery: true` and enough email/PDF quota.
- [ ] Key has `templates:write` (and later `email`, `logs:read`); never paste keys into chat or commit them.
- [ ] `name` 1..=80 chars; `subject` ≤ 500 with no CR/LF/NUL; `bodyContent` ≤ 512 KiB.
- [ ] `bodyFormat` matches the content; all `{{...}}` are closed; no `{{{` in `html`/`markdown`; placeholders match merged variable paths.
- [ ] Every email variable key is a valid dotted path; `enum` has non-empty `values`; no `image`/`array`/`object` email variables.
- [ ] Each attachment slot has `pdfTemplateId` (enabled + active version), `filenameRule` 1..=240 with no control characters, optional valid `dataPath`; ≤ 10 slots.
- [ ] Filename variables used in `filenameRule` exist at root `data`.
- [ ] Merged `inputSchema` from template detail has no unexpected conflict; `sampleData` covers every required field and has no unknown keys.
- [ ] Routing binding exists and targets a healthy BYO channel for API/MCP delivery (or will be configured in the console).
- [ ] A human has published the version (first publish auto-enables) and the template shows `enabled: true` with `activeVersionId`.
- [ ] Delivery payload `data` validates against the merged schema; `attachments` omitted unless intentionally overriding; `channelId`/`routingRuleId` not both set.
- [ ] `Idempotency-Key` set for any billable call you may retry, and reused with the identical payload; `jobId` persisted and polled with backoff.
- [ ] Outcome checked via `get_job` (`status`, `deliverySummary`, `billed`, `errors`) and `get_email_template_logs`; recipients/keys/PII kept out of logs you write.

## Read when…

| Read | When |
| --- | --- |
| [template-json.md](references/template-json.md) | Writing or debugging the template JSON: field limits, body formats and escaping, `variables`, attachment slots, `dataPath`, `sampleData`, merged schema, create vs draft-update payloads |
| [delivery-and-routing.md](references/delivery-and-routing.md) | Sending email: `deliver`/`deliver/batch` payloads, attachment overrides, routing precedence and channels, async job polling, billing, test-deliver, webhooks/bounces, logs |
| [limits-and-validation.md](references/limits-and-validation.md) | Checking a number, quota, rate limit, retention, validation stage, or an error code and its fix |
| [workflows.md](references/workflows.md) | Copying an end-to-end sequence: author with attachments → console publish → deliver → poll → logs; iterate via clone; handle conflicts |
| [order-confirmation-email.json](examples/order-confirmation-email.json) | A complete create payload for an HTML email without attachments (unbound draft) |
| [invoice-email-with-pdf-attachment.json](examples/invoice-email-with-pdf-attachment.json) | A complete create payload with two namespaced PDF attachment slots (`dataPath`) and merged `sampleData` |
| [draft-update-request.json](examples/draft-update-request.json) | The full-replacement `PUT` body matching the invoice template draft |
| [delivery-request.json](examples/delivery-request.json) / [delivery-request-attachment-override.json](examples/delivery-request-attachment-override.json) | Single delivery using template-default attachments, and overriding attachments at send time |
| [delivery-batch-request.json](examples/delivery-batch-request.json) | Batch delivery payload for multiple recipients |
| [examples/README.md](examples/README.md) | What each example assumes (fake IDs and assumed PDF template variables) |
| [../pdfpost-api/SKILL.md](../pdfpost-api/SKILL.md) | MCP connection, authentication, scopes, all 26 endpoints/tools, retries |
| [../pdfpost-pdf-templates/SKILL.md](../pdfpost-pdf-templates/SKILL.md) | Authoring or changing the PDF template that an attachment slot renders |
| [../pdfpost/SKILL.md](../pdfpost/SKILL.md) | Entry point, system model, cross-cutting hard rules |
| [../pdfpost-api/references/limits-and-plans.md](../pdfpost-api/references/limits-and-plans.md) | Consolidated plan/quota/limit table across PDFPost |
| [../pdfpost-api/references/errors-and-retries.md](../pdfpost-api/references/errors-and-retries.md) | Full error matrix, idempotency, and retry/backoff policy |
| [../pdfpost/references/glossary.md](../pdfpost/references/glossary.md) | Definitions of lifecycle states, scopes, and job fields |

## Sources

Authority and evidence for this skill: `architecture/apis/email_template.md`, `architecture/apis/open_api.md` (§1, §6, §7, §8), `architecture/models/email_template.md`, `architecture/apis/mail_channel.md`, `architecture/models/mail_channel.md`, `architecture/designs/mail_delivery_pipeline.md`, `architecture/designs/mail_routing_and_security.md`; implementation `pdfpost-api/src/email_templates/{mod,schema_merger,sanitizer,templates,versions,data_plane}.rs`, `pdfpost-api/src/mail_channels.rs`, `pdfpost-api/src/mail_transport.rs`, `pdfpost-api/src/error.rs`, `pdfpost-api/src/pdf_templates/data_plane.rs`, `pdfpost-api/config/plans.toml`, `pdfpost-worker/src/{email_deliver,mq,metrics_rollup}.rs`, `pdfpost-web/src/lib/email-templates/types.ts`, `pdfpost-mcp/src/lib/mcp/tools/{email,deliver,jobs,shared}.ts`, and `pdfpost-api/tests/{email_templates_and_deliver_tests,open_api_v1_integration_tests}.rs`. Where docs and code disagree, this skill follows the code and records the discrepancy in the relevant reference.
