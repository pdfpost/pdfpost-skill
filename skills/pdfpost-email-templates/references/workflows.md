# End-to-end workflows

**When to read this:** you want copyable call sequences for authoring an email template (with or without PDF attachments), publishing via the console handoff, delivering single/batch with separated email and per-slot PDF data, skipping attachment slots with `data: {}`, duplicating one PDF template across multiple slots, using routing overrides, or diagnosing jobs and logs.

Conventions:

- REST base: `https://api.pdfpost.app/api/v1`; every request sends `Authorization: Bearer $PDFPOST_API_KEY` and `Content-Type: application/json`.
- MCP endpoint: `POST https://mcp.pdfpost.app/api/mcp`.
- IDs like `E6fG1hI4jK9`, `E7oRdErC1a2`, `K7mN2pQ9xR4`, `R2sT5uV8wX1` are illustrative placeholders.
- Payload files referenced here live in [`../examples/`](../examples/README.md).

## Workflow A — first email template to first delivery (no attachments)

**1. Confirm plan, scopes, and quota** (`get_workspace` / `GET /api/v1/workspace`). Confirm `allowEmailDelivery: true` (Pro/Business), remaining quota, and scopes (`templates:write`, `templates:read`, `email`).

**2. Create the template and initial draft** with [`order-confirmation-email.json`](../examples/order-confirmation-email.json):

```bash
curl -sS -X POST "https://api.pdfpost.app/api/v1/email-templates" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -d @examples/order-confirmation-email.json
```

**3. Read back the contract** (`get_email_template` / `GET /api/v1/email-templates/E7oRdErC1a2`). Expect `templateStatus: "unlaunched"`, `status: "draft"`, email `variables[]`, `attachments: []`, and closed email `inputSchema`.

**4. Hand off to the console (human):** bind a routing rule or BYO channel, optionally preview (`60/min`) / test-send (`30/h`), and publish (first publish auto-enables).

**5. Confirm deliverable** (`get_email_template` → `enabled: true`, `activeVersionId` set, `routing` non-null).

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
    "replyTo": "support@example.com",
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

Response `202`: `{ "jobId": "J8kL2mN5pQ9", "requestId": "...", "status": "queued", "pollUrl": "/api/v1/jobs/J8kL2mN5pQ9", "estimatedAttachments": 0 }`.

**7. Poll** `get_job` / `GET /api/v1/jobs/J8kL2mN5pQ9` with backoff until terminal (`billed: { "pdf": 0, "email": 1 }`).

**8. Inspect logs** (`get_email_template_logs` / `GET /api/v1/email-templates/E7oRdErC1a2/logs?limit=20`, `logs:read`).

## Workflow B — template with PDF attachments

Goal: attach two enabled PDF templates and deliver using separated `data` and `attachments[]`.

**1. Discover candidate PDF templates** (`list_pdf_templates` with `status=enabled`). Pick `K7mN2pQ9xR4` ("Commercial Invoice") and `P4kT8mR2wQ6` ("Packing List").

**2. Define email variables only.** Declare `customerName` and `invoiceNo` in email `variables` — `invoiceNo` is used in `subject`, `bodyContent`, and both `filenameRule` values (`filenameRule` reads **email `data` only**). Do **not** copy PDF variables into email `variables`.

**3. Create the template** with [`invoice-email-with-pdf-attachment.json`](../examples/invoice-email-with-pdf-attachment.json). Both slots specify `{ pdfTemplateId, pdfVersionId: null, filenameRule }` (`pdfVersionId: null` follows the PDF's active version). `sampleData` contains email-owned values only.

**4. Inspect separated schemas** (`get_email_template`):

- Top-level `inputSchema` covers email-owned `customerName` and `invoiceNo`.
- `attachments[0]` exposes Commercial Invoice's `inputSchema`, `variables`, and `sampleData`.
- `attachments[1]` exposes Packing List's `inputSchema`, `variables`, and `sampleData`.

**5. Hand off to the console** to preview/test-send (per-tab forms edit email `data` and each slot's PDF data separately) and publish.

**6. Deliver both PDFs** using [`delivery-request.json`](../examples/delivery-request.json): top-level `data` holds `customerName`/`invoiceNo`, and `attachments` holds slot 0 and slot 1 PDF data objects in exact order. Expected `estimatedAttachments: 2` on `202`, then `billed: { "pdf": 2, "email": 1 }`.

## Workflow C — replace an existing draft (full replacement)

**1. Find the draft id** (`list_email_template_versions`). Draft sorts first with `status: "draft"`.

**2. Read the complete draft** (`get_email_template_version`). Capture `subject`, `bodyFormat`, `bodyContent`, `variables`, `attachments`, `sampleData`, `changelog`.

**3. Send the full replacement** from [`draft-update-request.json`](../examples/draft-update-request.json) via `PUT /api/v1/email-templates/E6fG1hI4jK9/versions/EV9mN2pQ4rS` (or MCP `update_email_template_draft`). Omitting `attachments`/`sampleData`/`changelog` clears them (`[]`, `{}`, `""`).

**4. Re-read** (`get_email_template`) and hand off to the console to publish.

## Workflow D — start a new draft version, or write one directly

Use `POST /api/v1/email-templates/{id}/versions` (MCP `create_email_template_version`) when the template currently has no draft.

- **Clone mode**: `{ "sourceVersionId": "EV8aCtIv3pL7", "changelog": "Start next revision" }` (or empty `{}` to clone active version). Response includes `droppedAttachments[]` if any attached PDF became ineligible.
- **Direct mode**: supply any of `subject`, `bodyFormat`, `bodyContent`, `variables`, `attachments`.
- One draft max (`409 draft_already_exists`); cloning a draft is rejected.

## Workflow E — batch delivery with per-recipient `attachments[]`

**1. Build the batch** with [`delivery-batch-request.json`](../examples/delivery-batch-request.json): **no top-level `attachments` field**. Each recipient supplies its own email-only `data` and slot-ordered `attachments[]`. Recipient 1 renders both PDFs; recipient 2 skips slot 1 (packing list) using `"data": {}`.

```bash
curl -sS -X POST "https://api.pdfpost.app/api/v1/deliver/batch" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: invoice-batch-2026-12-15" \
  -d @examples/delivery-batch-request.json
```

**2. Poll** `GET /api/v1/jobs/J3mN8pQ1xR6` with backoff. On full success for the example above, `billed` is `{ "pdf": 3, "email": 2 }` (2 PDFs for recipient 1 + 1 PDF for recipient 2).

**3. Partial failures**: `errors[].index` maps to the 0-based position in `recipients`. Resubmit only failed recipients with a new `Idempotency-Key`.

## Workflow F — skipping attachment slots (`data: {}`) & duplicate PDF templates

### Skipping a slot dynamically

Keep the `attachments` array in the **exact length and `pdfTemplateId` order** defined by the email template version, and set `"data": {}` on any slot you want to skip:

```json
{
  "attachments": [
    { "pdfTemplateId": "K7mN2pQ9xR4", "data": { "consignee": { "name": "Harbor Freight GmbH" }, "amount": 12480.5, "currency": "EUR" } },
    { "pdfTemplateId": "P4kT8mR2wQ6", "data": {} }
  ]
}
```

Slot 1 (`P4kT8mR2wQ6`) is skipped: no validation, no rendering, no PDF attached, and `0` PDF quota reserved/billed (`estimatedAttachments: 1`).

### Attaching the same PDF template twice

An email template version can mount the same `pdfTemplateId` in multiple slots (e.g., `slotIndex: 0` with `filenameRule: "Invoice-Copy-A-{{invoiceNo}}.pdf"` and `slotIndex: 1` with `filenameRule: "Invoice-Copy-B-{{invoiceNo}}.pdf"`). On delivery, supply two entries with that `pdfTemplateId` in slot order — each receives its own independent `data` object (or `{}` to skip just one copy).

## Workflow G — routing overrides and the managed-domain trap

- **Use template binding (default):** omit `channelId` and `routingRuleId`.
- **Override a channel/rule:** set either `channelId` **or** `routingRuleId` (never both → `400 invalid_deliver_routing`).
- Example: [`delivery-request-skip-attachment.json`](../examples/delivery-request-skip-attachment.json) renders slot 0, skips slot 1 with `data: {}`, and routes directly through `channelId: "M4nP7qR2sT5"`.
- **Managed-domain trap:** the delivery worker filters out `managed_domain` channels on `/api/v1/deliver*`; a route with only managed-domain targets is accepted (`202`) at preflight and fails in the worker with `mail_channel_disabled`. Ensure the route resolves to at least one healthy BYO channel (`byo_resend`, `byo_smtp`, `byo_ses`).

## Workflow H — diagnosing a delivery: job + logs

1. **`GET /api/v1/jobs/{jobId}`**: inspect `status`, `deliverySummary`, `billed`, and `errors[]` (`errorCode`, `message`, `index`).
2. **`GET /api/v1/email-templates/{id}/logs?status=failed&source=api&limit=50`** (`logs:read`): correlate `jobId`, `mailChannelId`, `routingMatchedBy`, `providerMessageId`, `errorCode`, `billedPdf`/`billedEmail`. Recipients are masked.
3. **Validation errors (`422 schema_validation_failed`)**: read `fields[].path` — `data.*` points to email variables, `attachments[slot].data.*` (or `recipients[i].attachments[slot].data.*`) points to a specific PDF slot.
4. **Console test-deliver (human)**: preview (60/min) and test-send (30/h) consume 0 quota and isolate template/render issues from production routing.

## Idempotency and retry pattern

```bash
KEY="invoice-E6fG1hI4jK9-INV-2026-0812"
curl -sS -X POST "https://api.pdfpost.app/api/v1/deliver" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $KEY" \
  -d @examples/delivery-request.json
# Retry timeouts/5xx with the exact same key and body.
# Never change data/attachments while keeping the same key.
```

## Handoff checklist for the human (console)

- Workspace + email template id/name + draft version id.
- Whether routing binding is already configured or needs to be set (must resolve to a healthy BYO channel for API/MCP delivery).
- Attached PDF template ids/names and binding mode (`latest` vs `pinned`).
- Email `sampleData` plus per-slot PDF test data for preview and test-send.
- Ask human to preview → publish (first publish auto-enables) → confirm `enabled: true` + `activeVersionId`.
