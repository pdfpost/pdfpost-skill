# Email template examples

All files are valid JSON and use clearly fake IDs. None contains a real API key, channel credential, or rendered PDF.

## Files

| File | Used with | Purpose |
| --- | --- | --- |
| `order-confirmation-email.json` | `POST /api/v1/email-templates` (MCP `create_email_template`) | Complete create payload for an HTML email without PDF attachments. Leaves `mailBindingType`/routing ids `null` so a human must bind a channel or rule in the console before the first publish. Shows string, number, date, and enum variables plus `sampleData`. |
| `invoice-email-with-pdf-attachment.json` | `POST /api/v1/email-templates` (MCP `create_email_template`) | Complete create payload for an HTML email with **two** PDF attachment slots, each isolated with a `dataPath` (`invoice`, `packing`), and a merged `sampleData`. Bound to the fake routing rule `R2sT5uV8wX1`. |
| `draft-update-request.json` | `PUT /api/v1/email-templates/{id}/versions/{versionId}` (MCP `update_email_template_draft`) | Full-replacement body for the invoice template's draft. Adds an optional `buyerReference` variable and its placeholder, and re-sends the complete `attachments`, `sampleData`, and `changelog`. Shows why a full `GET` → edit → `PUT` round-trip matters. |
| `delivery-request.json` | `POST /api/v1/deliver` (MCP `deliver_email`) | Single delivery using the invoice template's **default** attachment slots (`attachments` omitted), one `to`, one `cc`, a `replyTo`, and `data` for the two namespaced PDFs. `versionId` omitted → active version. |
| `delivery-request-attachment-override.json` | `POST /api/v1/deliver` (MCP `deliver_email`) | Single delivery that overrides the slots with a single invoice PDF (different `filenameRule`), drops the `packing` data (the merged schema now requires only email + invoice variables), and overrides routing with an explicit `channelId`. |
| `delivery-batch-request.json` | `POST /api/v1/deliver/batch` (MCP `deliver_email_batch`) | Two-recipient batch using the template's default attachments, with per-recipient `data` (one recipient also has `cc` and `replyTo`). |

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

With the two `dataPath` values, the merged schema paths are:

```text
customerName                 (email)
invoiceNo                    (email, also used by the subject and filenameRule)
invoice.consignee.name       (PDF K7mN2pQ9xR4 via dataPath "invoice")
invoice.amount               (PDF K7mN2pQ9xR4 via dataPath "invoice")
invoice.currency             (PDF K7mN2pQ9xR4 via dataPath "invoice")
packing.cartons              (PDF P4kT8mR2wQ6 via dataPath "packing")
packing.grossWeightKg        (PDF P4kT8mR2wQ6 via dataPath "packing")
packing.shipper.name         (PDF P4kT8mR2wQ6 via dataPath "packing")
```

Before using an example against a real workspace:

1. Replace the fake template/PDF/channel/rule IDs with real IDs from `list_email_templates`, `list_pdf_templates`, `get_workspace`/console.
2. Read each attached PDF's real `inputSchema` with `GET /api/v1/templates/{pdfTemplateId}` and align `dataPath`, `variables`, `sampleData`, and delivery `data` with the variables that PDF actually declares.
3. Keep any `filenameRule` / `subject` variable (`{{invoiceNo}}` here) at the root of `data`: either declare it as an email variable (as the examples do) or have a root-level attachment PDF declare it.
4. Confirm the key has `templates:read` / `templates:write` (authoring) and `email` (delivery), and the workspace is Pro/Business.
5. A human must publish the draft in the console before delivery. For `invoice-email-with-pdf-attachment.json`, the routing rule binding is already supplied; for `order-confirmation-email.json`, bind a channel or rule in the console first. The first publish auto-enables the template.
6. For API/MCP delivery, make sure the route resolves to a BYO channel (`byo_resend` / `byo_smtp` / `byo_ses`); `managed_domain` channels are filtered out by the delivery worker.

## Consistency notes

- `delivery-request.json` sends `data` without `buyerReference`; that is valid against both the initial schema and the updated schema from `draft-update-request.json` (where `buyerReference` is optional), so it works whether or not the update has been published.
- `delivery-request-attachment-override.json` intentionally omits `packing`: overriding attachments recompiles the merged schema, and `packing` would be an `unknown_field` there. It also passes an explicit `channelId`, which overrides the template's routing-rule binding for that request.
- `draft-update-request.json` includes the full `attachments`, `sampleData`, and `changelog`. Omitting them on `PUT` would clear them (`[]`, `{}`, `""`).
- Recipient domains use `.example` (reserved for documentation) so no real mailbox is targeted.

## Validation

```bash
# Every example must parse as JSON
for f in examples/*.json; do node -e "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))" "$f" || exit 1; done

# Spot-check field limits with jq (example: bodyContent byte size, attachment count)
jq -r '.bodyContent | length' examples/invoice-email-with-pdf-attachment.json
jq -r '.attachments | length' examples/invoice-email-with-pdf-attachment.json
```

The examples are payloads only. To validate them end-to-end, create the template against your workspace, read back `inputSchema` from `GET /api/v1/email-templates/{id}`, validate `sampleData` against it (the console `test-deliver` preview is free), and only then publish and deliver.

## Sources

Field names, defaults, and limits follow `pdfpost-api/src/email_templates/{schema_merger,templates,versions,data_plane,sanitizer}.rs`, `pdfpost-api/src/error.rs`, `pdfpost-mcp/src/lib/mcp/tools/{email,deliver,shared}.ts`, and `architecture/apis/open_api.md` §6. See [../references/template-json.md](../references/template-json.md) and [../references/delivery-and-routing.md](../references/delivery-and-routing.md).
