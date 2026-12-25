# Email template examples

All files are valid JSON and use clearly fake IDs. None contains a real API key, channel credential, or rendered PDF.

## Files

| File | Used with | Purpose |
| --- | --- | --- |
| `order-confirmation-email.json` | `POST /api/v1/email-templates` (MCP `create_email_template`) | Complete create payload for an HTML email without PDF attachments. Leaves `mailBindingType`/routing ids `null` so a human must bind a channel or rule in the console before the first publish. Shows string, number, date, and enum variables plus email-only `sampleData`. |
| `invoice-email-with-pdf-attachment.json` | `POST /api/v1/email-templates` (MCP `create_email_template`) | Complete create payload for an HTML email with **two** PDF attachment slots (`pdfTemplateId`, `pdfVersionId`, `filenameRule`) and email-only `sampleData`. Bound to the fake routing rule `R2sT5uV8wX1`. |
| `draft-update-request.json` | `PUT /api/v1/email-templates/{id}/versions/{versionId}` (MCP `update_email_template_draft`) | Full-replacement body for the invoice template's draft. Adds an optional `buyerReference` email variable and its placeholder, and re-sends the complete `attachments`, email-only `sampleData`, and `changelog`. Shows why a full `GET` → edit → `PUT` round-trip matters. |
| `delivery-request.json` | `POST /api/v1/deliver` (MCP `deliver_email`) | Single delivery with email-only `data` and slot-ordered `attachments` carrying each PDF template's own `data` (`versionId` omitted → active version). |
| `delivery-request-skip-attachment.json` | `POST /api/v1/deliver` (MCP `deliver_email`) | Single delivery that renders slot 0 (`K7mN2pQ9xR4`), skips slot 1 (`P4kT8mR2wQ6`) by sending `"data": {}` (0 PDF validation/render/quota for that slot), and routes via an explicit `channelId`. |
| `delivery-batch-request.json` | `POST /api/v1/deliver/batch` (MCP `deliver_email_batch`) | Two-recipient batch with **no top-level `attachments` field**. Recipient 1 renders both PDF slots; recipient 2 skips the packing-list slot using `"data": {}`. |

## Fake IDs used

| ID | Meaning in these examples |
| --- | --- |
| `E6fG1hI4jK9` | Invoice email template created from `invoice-email-with-pdf-attachment.json` (the API generates a real id; this is illustrative) |
| `E7oRdErC1a2` | Order-confirmation email template created from `order-confirmation-email.json` (used in Workflow A; illustrative) |
| `EV9mN2pQ4rS` | Invoice template's initial draft version returned as `draftVersionId` |
| `EV5oRdErD3f` | Order-confirmation template's initial draft version (Workflow A; illustrative) |
| `EV8aCtIv3pL7` | Active/published version after the console publish (illustrative) |
| `K7mN2pQ9xR4` | Workspace PDF template "Commercial Invoice" (must exist, be enabled, have an active version) |
| `P4kT8mR2wQ6` | Workspace PDF template "Packing List" (must exist, be enabled, have an active version) |
| `R2sT5uV8wX1` | Routing rule `random_pool` pointing at BYO channels `M4nP7qR2sT5` and `M6sW2xY8zA3` |
| `M4nP7qR2sT5` | BYO Resend channel, member of the rule |
| `M6sW2xY8zA3` | BYO SMTP channel, member of the rule |
| `J8kL2mN5pQ9`, `J3mN8pQ1xR6` | Illustrative `single_deliver` and `batch_deliver` job ids |

## Assumptions about the PDF templates

The examples cannot embed another template's variable schema. `invoice-email-with-pdf-attachment.json` assumes:

- `K7mN2pQ9xR4` ("Commercial Invoice") declares PDF variables:
  - `consignee.name` — string, required
  - `amount` — number, required
  - `currency` — string, required
- `P4kT8mR2wQ6` ("Packing List") declares PDF variables:
  - `cartons` — number, required
  - `grossWeightKg` — number, required
  - `shipper.name` — string, required

Email variables and PDF slot variables stay completely separate:

```text
data:
  customerName               (email)
  invoiceNo                  (email, also used by subject and filenameRule)

attachments[0] (K7mN2pQ9xR4):
  data.consignee.name
  data.amount
  data.currency

attachments[1] (P4kT8mR2wQ6):
  data.cartons
  data.grossWeightKg
  data.shipper.name
```

Before using an example against a real workspace:

1. Replace the fake template/PDF/channel/rule IDs with real IDs from `list_email_templates`, `list_pdf_templates`, `get_workspace`/console.
2. Read each attached PDF's real `inputSchema` with `GET /api/v1/templates/{pdfTemplateId}` (or inside `GET /api/v1/email-templates/{emailTemplateId}` → `attachments[].inputSchema`) and align each slot's `data`.
3. Keep any `filenameRule` / `subject` variable (`{{invoiceNo}}` here) in email `variables` / top-level `data`.
4. Confirm the key has `templates:read` / `templates:write` (authoring) and `email` (delivery), and the workspace is Pro/Business.
5. A human must publish the draft in the console before delivery. For `invoice-email-with-pdf-attachment.json`, the routing rule binding is already supplied; for `order-confirmation-email.json`, bind a channel or rule in the console first. The first publish auto-enables the template.
6. For API/MCP delivery, make sure the route resolves to a BYO channel (`byo_resend` / `byo_smtp` / `byo_ses`); `managed_domain` channels are filtered out by the delivery worker.

## Consistency notes

- `delivery-request.json` sends email `data` without `buyerReference`; that is valid against both the initial schema and the updated schema from `draft-update-request.json` (where `buyerReference` is optional).
- `delivery-request-skip-attachment.json` keeps both template slots in exact order and passes `"data": {}` for slot 1 (`P4kT8mR2wQ6`) to skip rendering and billing the packing list; it also passes an explicit `channelId` to route directly.
- `delivery-batch-request.json` passes `attachments` inside each `recipients[]` entry (no top-level `attachments`).
- `draft-update-request.json` includes the full `attachments`, email-only `sampleData`, and `changelog`. Omitting them on `PUT` would clear them (`[]`, `{}`, `""`).
- Recipient domains use `.example` (reserved for documentation) so no real mailbox is targeted.

## Validation

```bash
# Every example must parse as JSON
for f in examples/*.json; do node -e "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))" "$f" || exit 1; done

# Spot-check field limits with jq (example: bodyContent byte size, attachment count)
jq -r '.bodyContent | length' examples/invoice-email-with-pdf-attachment.json
jq -r '.attachments | length' examples/invoice-email-with-pdf-attachment.json
```

See [../references/template-json.md](../references/template-json.md) and [../references/delivery-and-routing.md](../references/delivery-and-routing.md) for full field names, defaults, and limits.
