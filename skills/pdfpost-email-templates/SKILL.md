---
name: pdfpost-email-templates
description: Author and operate PDFPost email templates and email delivery. Covers the email template JSON (subject, bodyFormat html/text/markdown, bodyContent, email-owned variables, PDF attachment slots with pdfVersionId/filenameRule, email sampleData), creating and updating drafts through the PDFPost Open API or hosted MCP server, separated email and per-slot PDF attachment schemas with {} slot skipping, console publishing/enabling/routing/test-sends, and asynchronous single or batch delivery with dynamically rendered PDF attachments. Use when a task involves transactional email with PDF attachments, email template drafts, email variables, attachment slots, mail channels or routing rules, delivery receipts, delivery logs, bounces, or email template errors.
---

# PDFPost Email Templates

PDFPost email templates render an email (subject + HTML, text, or Markdown body) and up to 10 dynamically rendered PDF attachments, then deliver it through the workspace's own mail channels. Email variables (`data`) and each PDF attachment slot's variables (`attachments[i].data`) are **strictly separated**. This skill teaches how to author, validate, and hand off an email template, then deliver with it and read the delivery receipt.

## Read this first: who can do what

Open API (`/api/v1/*`) and the hosted MCP server expose the **same** email capabilities. Both are **draft-only** for template authoring and **delivery-only** for sending.

| Capability | MCP / Open API | PDFPost console (human) |
| --- | --- | --- |
| Create an email template + initial draft | Yes — `create_email_template` / `POST /api/v1/email-templates` | Yes |
| Read template, email schema, per-slot PDF schemas, versions, logs | Yes | Yes |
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
- **Scopes**: `templates:read` (read templates/versions/schemas), `templates:write` (create template/draft, update draft), `email` (deliver, batch, delivery job), `logs:read` (template logs). For inspecting PDF attachments referenced by an email template, `GET /api/v1/email-templates/{id}/attachments*` accepts `email`, `templates:read`, or `templates:write` (keys with only `email` cannot inspect email `draft` versions; PDF drafts are never exposed). Every key also carries `workspace:read`. Missing scope → `403 insufficient_scope` with `requiredScope`.
- **Current delivery limitation**: `/api/v1/deliver*` workers send only through **BYO channels** (`byo_resend`, `byo_smtp`, `byo_ses`). `managed_domain` channels are filtered out by the delivery worker: a request routed only to a `managed_domain` channel is accepted (`202`) by submission preflight, then its job item fails with `mail_channel_disabled` and nothing is sent. Configure a BYO channel for API/MCP delivery. See [delivery-and-routing.md](references/delivery-and-routing.md) (§7.5).

## What an email template is

An email template is an identity (`name`, `description`, routing binding) plus versions. Each version holds content: `subject`, `bodyFormat`, `bodyContent`, `variables` (email-owned inputs), `attachments` (PDF slots), `sampleData` (email-owned), `changelog`.

- Version states: `draft` (the only writable state, no version number) → publish → `active` (the default delivery version; the old `active` becomes immutable `published`).
- Template states derived from `enabled` + `activeVersionId`: `unlaunched` (never published), `enabled`, `disabled`.
- **One draft per template.** Creating another draft returns `409 draft_already_exists`; update the existing draft with `PUT` instead.
- **Separated data contract**: email-owned `variables` compile into the email `inputSchema` (`additionalProperties: false`) for top-level `data` (which feeds `subject`, `bodyContent`, and every attachment's `filenameRule`). Each attachment slot exposes its **own** PDF `inputSchema` under `attachments[]`, validated independently against `attachments[slot].data` (or `recipients[i].attachments[slot].data` on batch). There is no cross-template schema merging.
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

1. **Check plan, scopes, and resources.** `get_workspace` → confirm `planCode` is `pro`/`business`, `allowEmailDelivery: true`, the key has the scopes you need, and remaining quota. For attachments, `list_pdf_templates` (`status=enabled`) → `get_pdf_template` to inspect each PDF template's `inputSchema`.
2. **Design the content.** Pick `bodyFormat` (`html` default, `text`, or `markdown`; the console editor only offers `html` and `markdown`). Use `{{var}}` / `{{nested.path}}` placeholders only — no filters or conditionals. In `html` and `markdown`, `{{{...}}}` and unclosed `{{` are rejected. Author email variables with `string | number | boolean | date | enum` (never `image`/`array`/`object`). Keep any variable referenced by `subject`, `bodyContent`, or `filenameRule` in the email `variables`. Plan attachment slots (`{pdfTemplateId, pdfVersionId?, filenameRule}`); see [template-json.md](references/template-json.md).
3. **Create the template + initial draft.** `create_email_template` / `POST /api/v1/email-templates`. Returns `201` with `emailTemplateId`, `draftVersionId`, `status: "unlaunched"`, `enabled: false`, `varCount`, `attachmentCount`, `schemaHash`. For a ready-to-adapt payload with two attachments, see [invoice-email-with-pdf-attachment.json](examples/invoice-email-with-pdf-attachment.json).
4. **Read it back, then iterate.** `get_email_template_version` / `GET /api/v1/email-templates/{id}/versions/{versionId}` returns full content plus per-slot PDF schemas. Update with `update_email_template_draft` / `PUT .../versions/{versionId}` — this is a **full replacement**: `subject`, `bodyFormat`, `bodyContent`, and `variables` are required; omitted `attachments` → `[]`, `sampleData` → `{}`, `changelog` → `""`. To start from an existing active/published version instead, call `create_email_template_version` / `POST .../versions` with `sourceVersionId` (clone) or direct content fields. See [draft-update-request.json](examples/draft-update-request.json).
5. **Duplicate PDF templates & slot order.** The same `pdfTemplateId` may be mounted multiple times on one email template (for example two invoices from one template). Slots are strictly ordered (`slotIndex: 0..9`) and keep completely independent schemas — no variable renaming or isolation path is needed.
6. **Hand off to the console.** A human must: bind the template to a channel or routing rule if not already bound (first publish requires it), **publish** the draft (`POST /api/email-templates/{id}/versions/{versionId}/publish`; the **first publish auto-enables** the template), and optionally preview/test-send (`test-deliver`; free, 0 quota). Then check `get_email_template` → `enabled: true`, `activeVersionId` set, and inspect email `inputSchema` plus each `attachments[].inputSchema`.
7. **Deliver.** `deliver_email` / `POST /api/v1/deliver` for one `to` plus up to 50 `cc`, email-only `data`, and slot-ordered `attachments: [{pdfTemplateId, data?}]`. `deliver_email_batch` / `POST /api/v1/deliver/batch` puts `data` and `attachments` inside each `recipients[]` entry (`1..max_batch_size`, no top-level `attachments`). Both return `202` + `jobId`; persist it and poll `get_job` / `GET /api/v1/jobs/{jobId}` with backoff until `succeeded`, `partial_failed`, or `failed`.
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

## Delivery essentials

- **Per-slot `attachments` (no runtime override)**: on `POST /api/v1/deliver`, pass `attachments: [{pdfTemplateId, data?}]` matching the template version's defined slots in exact count and `pdfTemplateId` order. Pass `data: {}` (or omit `data`) on any slot to **skip** validating, rendering, attaching, and billing that PDF. Omit `attachments` or pass `[]` only when the template defines 0 slots. Runtime changes to slot list, `pdfVersionId`, or `filenameRule` are **not supported**.
- **Batch `attachments` are per recipient**: `POST /api/v1/deliver/batch` has **no top-level `attachments` field**. Each item in `recipients[]` passes its own email-only `data` and slot-ordered `attachments[]`, so different recipients in one batch can render different subsets of PDFs using `data: {}`.
- **Routing precedence**: explicit `channelId` or `routingRuleId` (mutually exclusive — both returns `400 invalid_deliver_routing`) overrides the template's binding; omit both to use the template binding. API overrides must belong to the workspace.
- **Routing behavior**: a single channel or a `single` rule never fails over. A `random_pool` rule picks a healthy channel at random and retries once on another healthy channel only for channel/transport-level errors (`429`/`5xx`, timeouts, SMTP `421/450/451`, auth failures). Recipient rejection (`550`/`551`/`553`) and payload-too-large (`552`) are never failed over.
- **Async + billing**: submission reserves quota `(active non-skipped PDF slots, 1 + unique cc email credits)` per message; a synchronous send failure or attachment render failure releases the reservation (`billed.pdf = 0`, `billed.email = 0`). A `250 OK` commits the charge. A later webhook hard bounce does **not** refund quota — it only updates `deliverySummary` (`delivered`/`bounced`/`complained`) and the audit/item status. Batch settles per successfully sent recipient.
- **Job view**: `GET /api/v1/jobs/{jobId}` returns `status`, `total`, `completed`, `failed`, `progressPct`, `billed {pdf, email}`, `deliverySummary {queued, sending, delivered, bounced, complained, failed}`, `totalErrors`, and up to 100 `errors[]` (`index`, `errorCode`, `message`). For a `single_deliver` job, `messageId`, `channelId`, and `routingMatchedBy` are included once available.
- Full payloads, routing/channel rules, test-deliver, webhooks, circuit breaker, and logs: [delivery-and-routing.md](references/delivery-and-routing.md).

## Limits at a glance

| Item | Limit | Notes |
| --- | --- | --- |
| Plan | Pro / Business only | Free: `403 plan_email_not_supported` |
| Billing per message | `1 + unique cc` email + active PDFs | `1 + unique cc` email credits per sent message + 1 PDF charge per non-skipped attachment |
| `name` | 1..=80 chars (trimmed) | `description` ≤ 500; `changelog` ≤ 500 |
| `subject` | ≤ 500 chars | No `\r`, `\n`, or `\0`; trimmed; rendered subject truncated to 500 |
| `bodyContent` | ≤ 512 KiB (bytes) | Email `sampleData` ≤ 512 KiB, must be a JSON object |
| Email variables | types `string \| number \| boolean \| date \| enum` | Dotted keys 1..=4 segments; no `image`/`array`/`object` |
| Attachment slots | ≤ 10 (`slotIndex` 0..9) | Same `pdfTemplateId` may repeat (disambiguated by slot order) |
| Attachment PDF | enabled + active version | Optional `pdfVersionId` pin must be `active`/`published` |
| `filenameRule` | 1..=240 chars | Interpolated from email `data`; sanitized result ≤ 180 chars incl. `.pdf` |
| Rendered attachments | ≤ 18 MiB total per message | Over limit aborts before sending and releases quota |
| Recipients per message | 1 `to` + ≤ 50 unique `cc` (≤ 51 total) | Batch size: Pro 100, Business 200 (`max_batch_size`) |
| Version list | ≤ 25 latest | Draft first, then version number/created time descending |
| Logs | ≤ 100 rows per request | Clipped to plan retention (`retentionDays`) |
| Workspace rate limit | Free 20 / Pro 45 / Business 90 rpm | `429 rate_limit_exceeded` with `retryAfterSecs` |
| Routing rules | ≤ 50 rules | Channels and rules are created in the console |
| Idempotency | 24 h replay | Same key + same payload; mismatch → `409 idempotency_key_payload_mismatch` |
| Request JSON body | ~2 MiB (API default) | Larger raw JSON → `413` plain text; keep payloads compact |

Limits and validation stages with sources: [limits-and-validation.md](references/limits-and-validation.md).

## Gotchas agents get wrong

- **ID naming convention**: all email template and delivery MCP tools take and return `emailTemplateId` (strict schema; `templateId` is rejected). PDF template/render tools use `templateId`, and PDF attachment slots use `pdfTemplateId`.
- **Keep email `data` and attachment `data` strictly separate.** Never put PDF variables in top-level `data` (rejected with `unknown_field`), and never put email variables in `attachments[i].data`. `filenameRule` reads **email `data`** only.
- **Skipping a slot uses `data: {}`, not omitting the slot.** The `attachments` array must still have the exact length and `pdfTemplateId` order defined by the email template version; otherwise `422 schema_validation_failed` (`invalid_attachments_length` / `attachment_template_mismatch`).
- **Batch has no top-level `attachments`.** Put `attachments` inside each `recipients[]` entry.
- **`PUT` is a total replacement.** Send the full intended state. Omitting `attachments`, `sampleData`, or `changelog` clears them (`[]`, `{}`, `""`). Read the version first and echo existing values.
- **The email template you just created is invisible in the default list.** `GET /api/v1/email-templates` defaults to `status=enabled`; pass `status=all` (or `unlaunched`, `has_draft`) to find drafts.
- **The API accepts `bodyFormat: "text"`, but the console editor only edits `html` and `markdown`.** Keep `text` templates consistent with what the console can round-trip if humans will maintain them.
- **`default` on an email variable is metadata, not a delivery default.** Missing optional values render as empty strings; required values must be supplied in `data`. `date` is emitted as `{ "type": "string", "format": "date" }` but runtime validation only checks that it is a string.
- **`channelId` and `routingRuleId` are mutually exclusive**, and an override replaces the template binding. Prefer omitting both so routing changes in the console take effect.
- **Delivery by API/MCP needs a BYO channel.** `managed_domain` channels are filtered out by the delivery worker; a route with only managed-domain targets is accepted at submission but its job fails with `mail_channel_disabled`. Console test sends are not affected.
- **A hard bounce is not a refund.** Quota is charged when the provider accepts the message (`250 OK`); later bounces update `deliverySummary`/status only.
- **202 responses are not the delivery result.** Single delivery returns `jobId`, `requestId`, `status: "queued"`, `pollUrl`, `estimatedAttachments` (active non-skipped slots); batch adds `total`. Poll `GET /api/v1/jobs/{jobId}`; do not busy-loop.
- **An upstream PDF upgrade can break an unpinned attachment.** Publishing a new active version of a PDF template changes that slot's `inputSchema` when `pdfVersionId` is null. Pin `pdfVersionId` when the contract must not drift.
- **HTML variables are escaped, raw template HTML is not.** `{{var}}` values are HTML-entity escaped in `html` bodies; the template's own markup is sent as authored. In `markdown`, raw HTML in the source is reduced to the 22-tag safe allowlist before rendering.
- **Request-shape errors bypass the JSON error envelope.** Missing required fields or wrong JSON types return `422` plain text; non-JSON `Content-Type` returns `415`; malformed JSON returns `400`; > ~2 MiB returns `413`.

## Validation checklist

Before handing off to the console:

- [ ] Workspace is Pro/Business; `get_workspace` shows `allowEmailDelivery: true` and enough email/PDF quota.
- [ ] Key has `templates:write` (and later `email`, `logs:read`); never paste keys into chat or commit them.
- [ ] `name` 1..=80 chars; `subject` ≤ 500 with no CR/LF/NUL; `bodyContent` ≤ 512 KiB.
- [ ] `bodyFormat` matches content; all `{{...}}` are closed; no `{{{` in `html`/`markdown`; placeholders match email variable paths.
- [ ] Every email variable key is a valid dotted path; `enum` has non-empty `values`; no `image`/`array`/`object` email variables.
- [ ] Each attachment slot has `pdfTemplateId` (enabled + active version), `filenameRule` 1..=240 with no control characters; ≤ 10 slots.
- [ ] Filename variables used in `filenameRule` exist in email `variables` / `data`.
- [ ] Email `sampleData` covers required email fields with no unknown keys.
- [ ] Routing binding exists and targets a healthy BYO channel for API/MCP delivery (or will be configured in the console).
- [ ] A human has published the version (first publish auto-enables) and the template shows `enabled: true` with `activeVersionId`.
- [ ] Delivery payload separates email `data` and slot-ordered `attachments: [{pdfTemplateId, data?}]` (`data: {}` skips a slot); `channelId`/`routingRuleId` not both set.
- [ ] `Idempotency-Key` set for any billable call you may retry, and reused with the identical payload; `jobId` persisted and polled with backoff.
- [ ] Outcome checked via `get_job` (`status`, `deliverySummary`, `billed`, `errors`) and `get_email_template_logs`.

## Read when…

| Read | When |
| --- | --- |
| [template-json.md](references/template-json.md) | Writing or debugging the template JSON: field limits, body formats and escaping, `variables`, attachment slots, `sampleData`, separated schemas, create vs draft-update payloads |
| [delivery-and-routing.md](references/delivery-and-routing.md) | Sending email: `deliver`/`deliver/batch` payloads, per-slot attachment data and `{}` skipping, routing precedence and channels, async job polling, billing, test-deliver, webhooks/bounces, logs |
| [limits-and-validation.md](references/limits-and-validation.md) | Checking a number, quota, rate limit, retention, validation stage, or an error code and its fix |
| [workflows.md](references/workflows.md) | Copying an end-to-end sequence: author with attachments → console publish → deliver → poll → logs; skip slots with `{}`; duplicate PDF templates |
| [order-confirmation-email.json](examples/order-confirmation-email.json) | A complete create payload for an HTML email without attachments (unbound draft) |
| [invoice-email-with-pdf-attachment.json](examples/invoice-email-with-pdf-attachment.json) | A complete create payload with two PDF attachment slots and email-only `sampleData` |
| [draft-update-request.json](examples/draft-update-request.json) | The full-replacement `PUT` body matching the invoice template draft |
| [delivery-request.json](examples/delivery-request.json) / [delivery-request-skip-attachment.json](examples/delivery-request-skip-attachment.json) | Single delivery rendering both slots, and skipping one slot with `data: {}` |
| [delivery-batch-request.json](examples/delivery-batch-request.json) | Batch delivery payload with per-recipient `data` and `attachments` (including skipping a slot for one recipient) |
| [examples/README.md](examples/README.md) | What each example assumes (fake IDs and assumed PDF template variables) |
| [../pdfpost-api/SKILL.md](../pdfpost-api/SKILL.md) | MCP connection, authentication, scopes, all 31 endpoints/tools, retries |
| [../pdfpost-pdf-templates/SKILL.md](../pdfpost-pdf-templates/SKILL.md) | Authoring or changing the PDF template that an attachment slot renders |
| [../pdfpost/SKILL.md](../pdfpost/SKILL.md) | Entry point, system model, cross-cutting hard rules |
| [../pdfpost-api/references/limits-and-plans.md](../pdfpost-api/references/limits-and-plans.md) | Consolidated plan/quota/limit table across PDFPost |
| [../pdfpost-api/references/errors-and-retries.md](../pdfpost-api/references/errors-and-retries.md) | Full error matrix, idempotency, and retry/backoff policy |
| [../pdfpost/references/glossary.md](../pdfpost/references/glossary.md) | Definitions of lifecycle states, scopes, and job fields |
