# End-to-end workflows

**When to read this:** you want copyable call sequences for authoring an email template (with or without PDF attachments), publishing via the console handoff, delivering single/batch, resolving schema conflicts, using routing overrides, or diagnosing jobs and logs.

Conventions used below:

- REST base: `https://api.pdfpost.app/api/v1`; every request sends `Authorization: Bearer $PDFPOST_API_KEY` and `Content-Type: application/json`.
- MCP endpoint: `POST https://mcp.pdfpost.app/api/mcp`; MCP tool arguments are shown as JSON objects. The MCP server forwards to the same REST endpoints.
- IDs like `E6fG1hI4jK9` (invoice template), `E7oRdErC1a2` (order-confirmation template), `K7mN2pQ9xR4`, `R2sT5uV8wX1` are fake placeholders; replace them with real workspace IDs. The create call itself returns the real template and draft ids.
- `ppk_...` is a placeholder for the API key from the environment; never paste a real key into chat or files.
- Payload files referenced here live in [`../examples/`](../examples/README.md).

## Workflow A — first email template to first delivery (no attachments)

Goal: create an unbound HTML email template, hand off to the console for routing/publish, then send one email.

**1. Confirm plan, scopes, and quota** (`get_workspace` / `GET /api/v1/workspace`). You need `allowEmailDelivery: true` (Pro or Business). Check `entitlements`, `quota` (`email` remaining), and the key's scopes. Authoring needs `templates:write` (and `templates:read` to read back); delivery needs `email`.

**2. Create the template and initial draft** with [`order-confirmation-email.json`](../examples/order-confirmation-email.json):

```bash
curl -sS -X POST "https://api.pdfpost.app/api/v1/email-templates" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -d @examples/order-confirmation-email.json
```

MCP equivalent: call `create_email_template` with the same fields (`name`, `description`, `subject`, `bodyFormat`, `bodyContent`, `variables`, `attachments`, `sampleData`, `changelog`; routing fields omitted/null).

Response `201` highlights:

```json
{
  "id": "E7oRdErC1a2",
  "status": "unlaunched",
  "enabled": false,
  "activeVersionId": null,
  "draftVersionId": "EV5oRdErD3f",
  "varCount": 6,
  "attachmentCount": 0,
  "mailBindingType": null,
  "schemaHash": "…64 hex…"
}
```

**3. Read back and sanity-check the contract** (`get_email_template` / `GET /api/v1/email-templates/E7oRdErC1a2`). Expect `templateStatus: "unlaunched"`, `status: "draft"`, a populated `variables[]` array, and `inputSchema` with all six variables and `additionalProperties: false`. If `variables` is empty and `inputSchema` is `{}` while you declared variables, stop: the merged schema did not compile (see Workflow F).

**4. Hand off to the console (human).** The API/MCP cannot bind routing, preview, send tests, or publish. Ask a human to:

1. Open the template in the console, edit the template meta/routing, and choose a **routing rule** or a **channel** (prefer a BYO channel for API/MCP delivery). The template had no binding; publishing without one fails with `400 email_template_routing_required`.
2. Open the preview/test-send dialog: run **preview** with `sampleData` (free, 60/min) and, when ready, **send** a test email (free, 30/h).
3. **Publish** the draft. The first publish auto-enables the template (`enabled: true`), assigns `versionNumber: 1`, and moves `draftVersionId` to `activeVersionId`.

**5. Confirm the template is deliverable** (`get_email_template` again). Expect `enabled: true`, `activeVersionId: "EV5oRdErD3f"`, `status: "active"`, `routing` non-null, and `inputSchema` populated. Delivery requires this; drafts never deliver.

**6. Deliver one email** (`deliver_email` / `POST /api/v1/deliver`):

```bash
curl -sS -X POST "https://api.pdfpost.app/api/v1/deliver" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-SO-2026-0101" \
  -d '{
    "emailTemplateId": "E7oRdErC1a2",
    "to": "buyer@example.com",
    "cc": ["ops@example.com"],
    "data": {
      "customerName": "Alice Nguyen",
      "orderNo": "SO-2026-0101",
      "orderTotal": 148.5,
      "currency": "USD",
      "shippingMethod": "express",
      "estimatedDelivery": "2026-12-22"
    }
  }'
```

Response `202`:

```json
{
  "jobId": "J8kL2mN5pQ9",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "status": "queued",
  "pollUrl": "/api/v1/jobs/J8kL2mN5pQ9",
  "estimatedAttachments": 0
}
```

Notes: `attachments` omitted (there are none); `versionId` omitted → active version; `channelId`/`routingRuleId` omitted → template routing binding. Keep the `Idempotency-Key` and identical body if you must retry. Do not send `attachments: []` unless you intend to override; for this template it is equivalent to the default.

**7. Poll the job** (`get_job` / `GET /api/v1/jobs/J8kL2mN5pQ9`) with backoff until `status` is `succeeded` / `failed`:

```bash
curl -sS "https://api.pdfpost.app/api/v1/jobs/J8kL2mN5pQ9" \
  -H "Authorization: Bearer $PDFPOST_API_KEY"
```

Success: `completed: 1`, `failed: 0`, `billed: { "pdf": 0, "email": 1 }`, `deliverySummary.delivered: 1`, and `messageId` / `channelId` / `routingMatchedBy` on a `single_deliver` job.

**8. Read logs** (`get_email_template_logs` / `GET /api/v1/email-templates/E7oRdErC1a2/logs?limit=20`, `logs:read`). Look for `source: "api"` (or `"agent"` for MCP), `status: "succeeded"`, `providerMessageId`, `billedEmail: 1`, `recipientEmail` masked (`b***@example.com`).

## Workflow B — template with PDF attachments

Goal: attach two enabled PDF templates, isolate their data with `dataPath`, deliver with the template defaults.

**1. Discover candidate PDF templates** (`list_pdf_templates` with `status=enabled` / `GET /api/v1/templates?status=enabled`). Pick the enabled ones with active versions, e.g. `K7mN2pQ9xR4` ("Commercial Invoice") and `P4kT8mR2wQ6` ("Packing List").

**2. Read each PDF's variables** (`get_pdf_template` / `GET /api/v1/templates/{id}`) and note its `inputSchema`. For this example the PDFs declare `consignee.name`, `amount`, `currency` (invoice) and `cartons`, `grossWeightKg`, `shipper.name` (packing list). Those variable names become merged paths under the chosen `dataPath`.

**3. Choose namespaces and root variables.** Use `dataPath: "invoice"` and `"packing"` so each PDF gets its own nested object. Declare `customerName` and `invoiceNo` as email variables at the root: `invoiceNo` is used by the subject and both `filenameRule`s, and `filenameRule` interpolation reads **root** `data`.

**4. Create the template** with [`invoice-email-with-pdf-attachment.json`](../examples/invoice-email-with-pdf-attachment.json). It binds routing rule `R2sT5uV8wX1` (adjust to a real rule that resolves to BYO channels). MCP: `create_email_template` with the same fields.

Response `201` highlights: `id: "E6fG1hI4jK9"`, `draftVersionId: "EV9mN2pQ4rS"`, `attachmentCount: 2`, `varCount: 2` (email-owned only), `schemaHash` (now includes the slots).

**5. Inspect the merged contract** (`get_email_template`):

- `attachments[]` should show both slots with `pdfVersionId` resolved to each PDF's active version id, `pdfTemplateName`/`pdfVersionNum`, `filenameRule`, and `dataPath`.
- `variables[]` should include `customerName`, `invoiceNo`, and the six prefixed paths (`invoice.consignee.name`, `invoice.amount`, `invoice.currency`, `packing.cartons`, `packing.grossWeightKg`, `packing.shipper.name`) with `source` values `"email"` or `"pdf:<id>"`.
- `inputSchema` must contain `invoice` and `packing` objects with `additionalProperties: false` and `required` arrays. Compare `sampleData` against it.
- If a path is missing or `variables` is `[]`, the merged schema conflict/compile failed — see Workflow F.

**6. Hand off to the console.** Preview and test-send with `sampleData`; confirm the two attachments render, filenames interpolate to `Invoice-INV-2026-0812.pdf` and `Packing-List-INV-2026-0812.pdf`, and total size is within 18 MiB. Then publish. Because the rule binding was supplied at creation, no console routing edit is required; if the rule does not exist in your workspace, bind a real rule/channel in the console first.

**7. Deliver with template-default attachments** using [`delivery-request.json`](../examples/delivery-request.json) (`attachments` omitted). Expected `estimatedAttachments: 2` in the `202`, then on success `billed: { "pdf": 2, "email": 1 }`.

**8. For a one-off change at send time**, use an override (Workflow G): pass `attachments: [...]` and adjust `data` to the recompiled schema.

## Workflow C — replace an existing draft (full replacement)

Goal: update the active invoice draft to add an optional buyer reference.

**1. Find the draft id** (`list_email_template_versions` / `GET /api/v1/email-templates/E6fG1hI4jK9/versions`). The draft sorts first with `status: "draft"` and `versionNumber: null`.

**2. Read the complete draft** (`get_email_template_version` / `GET .../versions/EV9mN2pQ4rS`). Note `subject`, `bodyFormat`, `bodyContent`, `variables`, `attachments`, `sampleData`, `changelog`. Never `PUT` from memory.

**3. Build the full replacement** from [`draft-update-request.json`](../examples/draft-update-request.json): keep both attachments, extend `variables` with `buyerReference` (optional), add the placeholder to `bodyContent`, extend `sampleData`, update `changelog`. Then:

```bash
curl -sS -X PUT "https://api.pdfpost.app/api/v1/email-templates/E6fG1hI4jK9/versions/EV9mN2pQ4rS" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -d @examples/draft-update-request.json
```

MCP: `update_email_template_draft` with `templateId`, `versionId`, and the same required four fields plus `attachments`, `sampleData`, `changelog`. Remember: omitted `attachments` → `[]`, `sampleData` → `{}`, `changelog` → `""`.

Response `200`: `{ "versionId", "schemaHash", "varCount": 3, "attachmentCount": 2, "changelog", "updatedAt" }`.

**4. Re-read the merged contract** (`get_email_template`). `inputSchema.properties` now includes `buyerReference`; `required` does not. The `schemaHash` changed.

**5. Hand off to the console** to preview/test and publish the draft. If the template was enabled before, it stays enabled after this later publish; the new version number is previous latest + 1, and the old active version becomes `published`. (Only the first publish auto-enables; a later publish on a disabled template stays disabled unless the console publish dialog enables it.)

**6. Deliver.** Existing `delivery-request.json` data remains valid because `buyerReference` is optional; add `"buyerReference": "PO-88421"` to supply it.

Common mistakes: sending only changed fields (the required four are rejected if absent; the optional three are silently cleared), or forgetting to re-send `attachments`/`sampleData`/`changelog`.

## Workflow D — start a new draft version, or write one directly

Use `POST /api/v1/email-templates/{id}/versions` (MCP `create_email_template_version`) when the template currently has no draft (for example after the console published the previous draft, or after the console deleted a draft).

**Clone the active version (recommended for iterative edits on a live template):**

```bash
curl -sS -X POST "https://api.pdfpost.app/api/v1/email-templates/E6fG1hI4jK9/versions" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"sourceVersionId":"EV8aCtIv3pL7","changelog":"Start next invoice revision"}'
```

- An empty body `{}` also clones the active version.
- Response `201`: `versionId`/`draftVersionId` (the new draft), `sourceVersionId`, `sourceVersionNumber`, `schemaHash`, `varCount`, `attachmentCount`, `changelog`, `createdAt`, and `droppedAttachments[]` when any attached PDFs were deleted/disabled/unpublished (reasons: `pdf_template_deleted`, `pdf_template_disabled`, `pdf_version_not_found`, `pdf_version_is_draft`).
- If a draft already exists → `409 draft_already_exists`. Resolve by updating the existing draft (`PUT`) or asking the console to publish/delete it; do not retry blindly.
- If `sourceVersionId` points to a draft → `409 draft_already_exists` (a draft cannot be cloned).
- If there is no source and no active version → `400 invalid_template_params`.

Then `GET` the new draft and iterate with `PUT` (Workflow C).

**Write content directly (no prior GET needed):**

```bash
curl -sS -X POST "https://api.pdfpost.app/api/v1/email-templates/E6fG1hI4jK9/versions" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "subject": "Invoice {{invoiceNo}} for {{customerName}}",
    "bodyFormat": "html",
    "bodyContent": "<p>Dear {{customerName}}, your invoice {{invoiceNo}} is attached.</p>",
    "variables": {
      "customerName": { "type": "string", "required": true },
      "invoiceNo": { "type": "string", "required": true, "maxLength": 32 }
    },
    "attachments": [],
    "sampleData": { "customerName": "Harbor Freight GmbH", "invoiceNo": "INV-2026-0812" },
    "changelog": "Direct draft write"
  }'
```

Any of `subject`, `bodyFormat`, `bodyContent`, `variables`, `attachments` triggers direct mode; omitted ones default to `subject: ""`, `bodyFormat: "html"`, `bodyContent: ""`, `variables: {}`, `attachments: []`, `sampleData: {}`. In direct mode a `sourceVersionId` is still recorded as lineage when supplied; if omitted, the active version is recorded as source when one exists. `changelog` defaults to `"基于 vN 创建草稿"` or `"创建草稿"` when not supplied.

`POST` direct mode validates interpolation, variables, slots, PDF state, and merged schema. Clone mode drops invalid attachments and records `droppedAttachments`; it does not compile the merged schema — the next `PUT` or console publish will.

## Workflow E — batch delivery and partial failures

**1. Build the batch** with [`delivery-batch-request.json`](../examples/delivery-batch-request.json): shared `emailTemplateId`, per-recipient `to`/`cc`/`replyTo`/`data`. Attachments omitted → template defaults shared by all recipients.

```bash
curl -sS -X POST "https://api.pdfpost.app/api/v1/deliver/batch" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: invoice-batch-2026-12-15" \
  -d @examples/delivery-batch-request.json
```

Response `202`: `{ "jobId": "J3mN8pQ1xR6", "requestId": "...", "status": "queued", "total": 2, "pollUrl": "/api/v1/jobs/J3mN8pQ1xR6" }`.

**2. Poll** `GET /api/v1/jobs/J3mN8pQ1xR6` with backoff. Possible outcomes:

- `succeeded`: all recipients sent; `billed: { pdf: 4, email: 2 }` for two recipients × two attachments.
- `partial_failed`: some sent. `completed`/`failed` count items; `errors[]` has `{ "index": 1, "errorCode": "smtp_recipient_rejected", "message": "550 ..." }` where `index` is the 0-based position in `recipients`. `billed` reflects only sent items (`K` emails, `K×N` PDFs).
- `failed`: none sent; reservation released, `billed: { pdf: 0, email: 0 }`.

**3. Fix and retry only the failed recipients** with a new batch request (new `Idempotency-Key`) containing the failed subset, or ask the recipient owner to correct the address. Do not resubmit the whole batch with the same key expecting a different outcome: same key + different payload → `409 idempotency_key_payload_mismatch`; same key + same payload replays the old `202`/job.

**Batch validation failures at submission** never create a job: invalid recipient `to` and schema errors come back as `422 schema_validation_failed` with `fields[]` (≤ 50; each has `index`, `path`, `code`, `message`), and invalid `cc`/`replyTo` or > 10 `cc` return `400 invalid_mail_channel_params` / `400 recipient_limit_exceeded`. Fix all listed fields and resubmit.

## Workflow F — resolving `variable_schema_conflict`

**Symptom:** draft save (`POST`/`PUT`) returns `400`:

```json
{
  "error": "variable_schema_conflict",
  "message": "Variable `amount` has conflicting types (`number` vs `string`). Use `dataPath` on the attachment to isolate.",
  "path": "amount",
  "sources": ["email", "pdf:K7mN2pQ9xR4"],
  "billed": false
}
```

**Cause:** the email variables and one or more attachments declare the same path with incompatible kinds/bounds/enums/array items; or a `dataPath` namespace collides with a scalar variable; or two attachments without a `dataPath` collide. `sources` tells you which declarations collided (`"email"`, `"pdf:<id>"`).

**Fix (in order of preference):**

1. **Add/change `dataPath` on the attachment** so its variables live under a namespace (`amount` → `invoice.amount`). Update `sampleData` and delivery `data` to put the attachment's data under `data.invoice`.
2. **Rename** the email variable or the PDF variable (the PDF variable can only be changed in the PDF template, console/PDF-skill).
3. If both are the same kind, make constraints intersect: `required` is OR-ed; `minLength`/`min` take the max; `maxLength`/`max` take the min; enum values intersect; array `itemType`/`itemFields` must match. An empty intersection (for example `min: 100` vs `max: 50`) is still a conflict.
4. For an unpinned attachment whose PDF published a new incompatible active version: pin `pdfVersionId` to the previously working published version, or isolate with `dataPath`/rename. Pinning freezes the contract for that slot.

**Symptom without a save error:** `GET /api/v1/email-templates/{id}` returns `variables: []` and `inputSchema: {}` while `attachments` is non-empty and the template has email variables. This happens when the merged schema fails to compile on read (for example an unpinned PDF upgrade introduced a conflict). Delivery of that template then fails with `400 variable_schema_conflict`. Resolve with the same fixes, or re-pin the PDF version.

**Structural conflict example:** an email variable `invoice` of type `string` plus an attachment with `dataPath: "invoice"` → conflict at `invoice`; rename the email scalar or use a different `dataPath`.

## Workflow G — routing overrides and the managed-domain trap

- **Use the template binding (default):** omit `channelId` and `routingRuleId`. Changing the binding later in the console affects new deliveries automatically.
- **Override a channel:** `"channelId": "M4nP7qR2sT5"` (must be an enabled BYO channel in this workspace; a managed-domain channel is accepted at submission only if DNS-verified, then fails in the worker).
- **Override a routing rule:** `"routingRuleId": "R2sT5uV8wX1"` (its healthy candidates are used; with `random_pool`, failover applies).
- **Both set** → `400 invalid_deliver_routing`.

Example: [`delivery-request-attachment-override.json`](../examples/delivery-request-attachment-override.json) overrides both the attachment list (only the invoice PDF) and the channel (`channelId: "M4nP7qR2sT5"`). Because the attachment list changed, its `data` deliberately omits `packing`; sending `packing` would produce `422 schema_validation_failed` with `unknown_field`.

**Managed-domain trap:** if the template/rule targets only `managed_domain` channels, submission preflight passes (when DNS-verified) and returns `202`, but the worker excludes managed-domain channels; the job ends `failed` with `errors[0].errorCode = "mail_channel_disabled"` and message "Managed custom domain channels are not supported; configure a BYO channel." Check `routing.channels[].mode` in template detail or the console route list before sending; configure a BYO channel (`byo_resend`, `byo_smtp`, `byo_ses`) and target that. If the template binding is a `random_pool` mixing BYO and managed-domain channels, BYO candidates are used; a mixed pool with one healthy BYO channel still works.

**Disabled/unverified channel at submission:** if the target channel is disabled → `400 mail_channel_disabled` (`pausedReason` when known); if an unverified managed domain → `400 mail_channel_dns_not_verified`. These fail before a job is created. Fix the channel in the console (enable / verify DNS) or override to a healthy BYO channel.

## Workflow H — diagnosing a delivery: job + logs

1. **`GET /api/v1/jobs/{jobId}`**:
   - `status: "failed"` with `errors[]` → inspect `errorCode`/`message`. Early failures (`email_template_disabled`, `attachment_pdf_not_published`, `invalid_template_params`) mean the template/PDF state changed after acceptance; render failures (`render_failed`, `page_limit_exceeded`, `attachments_size_exceeded`, `temp_asset_protocol_forbidden`) mean an attachment could not be produced; route errors (`mail_channel_*`) mean the channel became unavailable or is managed-only.
   - `status: "partial_failed"` → `errors[].index` maps to the batch recipient order; `billed` shows only successful sends.
   - `status: "succeeded"` but `deliverySummary.bounced > 0` → the provider accepted (`250 OK`, billed) and a webhook later reported a hard bounce. Quota is not refunded; the audit log row (single) or item `delivery_status` (batch) records `hard_bounce`.
   - `status` still `processing` for a long time → channel pacing (batch over SMTP 5/s), retries on transient errors, or worker backlog; check the queue tier and recipient count before assuming a failure. A stuck job is re-armed by the watchdog after 15 minutes of inactivity and force-converged after 60 minutes (`job_watchdog_timeout`); a job that exhausts transient retries is force-converged as `worker_max_retries_exceeded`.
2. **`GET /api/v1/email-templates/{id}/logs?status=failed&source=api&limit=50`** (`logs:read`): correlate `jobId`, `emailVersionId`, `mailChannelId`, `routingMatchedBy`, `providerMessageId`, `errorCode`, `billedPdf`/`billedEmail`, timings. Recipients are masked (`a***@example.com`). The console log tab has the same rows with unmasked recipients and pagination.
3. **Idempotency check:** before retrying a timed-out submission, check whether you received a `jobId`; if you did, poll it. If you did not, retry with the same `Idempotency-Key` and identical body—if the original was accepted, you receive the same `202`/`jobId`; if the payload differs, you receive `409 idempotency_key_payload_mismatch`.
4. **Template/PDF state check:** `get_email_template` should still show `enabled: true`, `activeVersionId`, and a populated `inputSchema`; `get_pdf_template` for each attachment should show enabled and active versions. If a PDF is disabled/deleted, publish/re-enable it or override the attachments on the next send; the old job cannot be resumed.
5. **Reproduce with console test-deliver (human):** preview is free and does not validate data; test-send is free, validates data and renders attachments, and sends through the template binding with `source: "console"` (0 quota, no bounce-circuit impact). This isolates template/render issues from production routing.

## Idempotency and retry pattern

```bash
# Use a deterministic key per logical delivery.
KEY="invoice-E6fG1hI4jK9-INV-2026-0812"
curl -sS -X POST "https://api.pdfpost.app/api/v1/deliver" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $KEY" \
  -d @examples/delivery-request.json
# On network timeout/5xx: retry the SAME command with the SAME key and body.
# On 409 idempotency_key_in_progress: wait >= retryAfterSecs (2s), then retry.
# On 429: wait retryAfterSecs / Retry-After before retrying.
# Never change the payload while keeping the key; use a new key for a new logical delivery.
```

- On `202`, persist `jobId` and `requestId`; poll `GET /api/v1/jobs/{jobId}` with backoff.
- MCP: pass the same `idempotencyKey` argument on `deliver_email` / `deliver_email_batch`.
- Replays consume 0 quota; only the original accepted request reserves/settles quota.

## Handoff checklist for the human (console)

Give the human these exact items so they can act without guessing:

- Workspace + email template id and name; draft version id (`GET /api/v1/email-templates/{id}`).
- What is missing in the draft (for a fresh API-created template: routing binding).
- Which PDF templates are attached (ids/names, pinned or unpinned) and whether they are still enabled.
- The `sampleData` / test data to use for preview and test-send, and whether the test should be `preview` or `send`.
- Request: bind the channel/rule (if needed) → preview → publish (first publish auto-enables) → confirm `enabled: true` + `activeVersionId`.
- Reminder for Go-live: verify the route resolves to a BYO channel and the target key has the `email` scope.

## Sources

- Docs: `architecture/apis/email_template.md` (§4–§5), `architecture/apis/open_api.md` (§6–§7), `architecture/designs/mail_delivery_pipeline.md`, `architecture/designs/mail_routing_and_security.md`.
- Code: `pdfpost-api/src/email_templates/{templates,versions,data_plane,schema_merger}.rs`, `pdfpost-api/src/mail_channels.rs`, `pdfpost-api/src/error.rs`, `pdfpost-worker/src/{email_deliver,mq}.rs`.
- MCP: `pdfpost-mcp/src/lib/mcp/tools/{email,deliver,jobs,shared}.ts`; tests: `pdfpost-api/tests/{open_api_v1_integration_tests,email_templates_and_deliver_tests}.rs`, `pdfpost-worker/tests/worker_email_deliver_tests.rs`.
