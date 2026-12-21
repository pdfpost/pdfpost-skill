# Examples — PDF Template Payloads

`ppk_...` in curl examples is a placeholder: use your workspace API key from an environment variable or secret manager. Each `*.json` file is a **complete create payload** for `POST /api/v1/templates` (or MCP
`create_pdf_template`) in the exact API/MCP wire shape: `name`, `description`, `category`,
`changelog`, `schemaVersion`, and the split `layout` / `variables` / (`computed`) / `sampleData`
fields. None requires a workspace asset upload: images, when present, use the read-only `builtin:`
catalog with a variable `default`.

| File | Layout | Demonstrates |
| --- | --- | --- |
| [minimal-invoice.json](minimal-invoice.json) | A4 portrait `flow` | Smallest useful template: 10 variables, nested `seller.*`/`buyer.*` namespaces, enum, number with `number:2`, optional fields hidden with `visible`, **no `computed`** (formulas are optional) |
| [invoice-with-items-table.json](invoice-with-items-table.json) | A4 portrait `flow` | Full invoice: `bleedX`/`bleedTop` header band, parties, 7-column table with computed row `amount`, conditional discount/tax/totals, `number:N` formatting, `{{_index}}`, `default` filter, Liquid `{% if discountPct and discountPct != 0 %}` inside a cell, per-row discount percentage, computed totals (`subtotal`, `discountAmount`, `taxable`, `tax`, `total`, `itemCount`) |
| [certificate-fixed-layout.json](certificate-fixed-layout.json) | A4 landscape `fixed` | Absolute `x/y/w/h` positioning, gradient page background, repeating background watermark (`repeatOnPages` + `repeatLayer`), shrink-to-fit recipient name, optional builtin seal image with variable `default`, Liquid `{% if ... != blank %}` optional clauses, conditional `visible` on seal, `TextRun[]` body content |
| [hybrid-invoice-table.json](hybrid-invoice-table.json) | A4 portrait `fixed` → **hybrid** | Fixed page with one top-level `paginate: true` table: absolutely positioned logo/title/buyer text, multi-page table with repeated header, totals band positioned below the table (`y >= table.y + table.h`), header/footer repeated on every generated page, builtin logo default, row + root computed formulas |

All four pass save-time Layer 1 validation with **zero warnings**, pass strict Layer 2 validation
against their own `sampleData` under the data-plane image policy, render to a valid one-page PDF
(except the 60-row hybrid case, which renders two pages), and produce valid SVG previews.

## How to use them

Create directly:

```bash
curl -sS -X POST "https://api.pdfpost.app/api/v1/templates" \
  -H "Authorization: Bearer ppk_..." \
  -H "Content-Type: application/json" \
  -d @minimal-invoice.json
```

The response gives `id` (templateId) and `draftVersionId`. For a `PUT` draft update
(`PUT /api/v1/templates/{id}/versions/{version_id}`), send only the draft body fields —
`schemaVersion`, `layout`, `variables`, optional `computed`, `sampleData`, `changelog`:

```bash
jq '{schemaVersion, layout, variables, computed, sampleData, changelog}' \
  invoice-with-items-table.json > draft-body.json
curl -sS -X PUT "https://api.pdfpost.app/api/v1/templates/K7mN2pQ9xR4/versions/V9mN4pQ2xR7" \
  -H "Authorization: Bearer ppk_..." -H "Content-Type: application/json" \
  -d @draft-body.json
```

Preview (draft or active version) — zero PDF quota, 30/hour/workspace:

```bash
curl -sS -X POST "https://api.pdfpost.app/api/v1/templates/K7mN2pQ9xR4/versions/V9mN4pQ2xR7/preview" \
  -H "Authorization: Bearer ppk_..." -H "Content-Type: application/json" \
  -d '{"format":"svg","data":{"invoiceNo":"INV-2026-0042","items":[{"desc":"Sensor","qty":2,"unitPrice":120}]}}'
```

The template is `unlaunched` after creation: a human must publish and enable it in the console
before `POST /api/v1/validate` or `POST /api/v1/render` will accept it (drafts preview only).

## What each example expects at render time

| Example | Dynamic image fields | Notes |
| --- | --- | --- |
| `minimal-invoice.json` | none | `amount` is a fixed input (no computed); `dueDate`, `seller.email`, `buyer.address`, `note` are optional and their lines are hidden when empty/omitted |
| `invoice-with-items-table.json` | none | `items` 1..=200; `sku` default `""` renders as `-`; `discount` 0 hides the discount row; `taxEnabled: false` hides tax and sets `tax` to 0 |
| `certificate-fixed-layout.json` | `seal` (default `builtin:certificate/assets/seal.svg`) | Omit `seal` (or pass `null`) to keep the builtin default. To override at render time send a `tmp:{batchId}/{fileId}.webp` value with a `batchToken`; sending `asset:`/`builtin:`/`data:` in render `data` is rejected with `400 temp_asset_protocol_forbidden`. `showSeal: false` hides the seal image. `distinction` empty omits the distinction clause. `certNo` empty hides the certificate-number line |
| `hybrid-invoice-table.json` | `logo` (default `builtin:common/logo.svg`) | Same image rules as `seal`. **`table.h` (205 mm) and `table.y` (48 mm) place the totals band at `y >= 253 mm`**; with many rows the table paginates while the header/footer and totals stay correct. Verified with 60 rows → 2-page PDF, and with `max_output_pages: 1` → `page_limit_exceeded` |

For `sampleData` used with `/api/v1/render`, remember the data-plane image policy: leave image fields
out so the template default applies, or use `tmp:` references (preview accepts more schemes).

## Engine verification performed

A temporary harness (outside the skill repo, removed after QA) linked the real `pdfpost-pdf` engine
from the workspace's existing build artifacts and simulated the API assembly step
(`{...layout, schemaVersion, kind:"scene", variables, computed}`) exactly as
`pdfpost-api/src/pdf_templates/schema_codec.rs::assemble_scene_v2_json` does. It then ran:

1. Compile the assembled scene with the engine (`PDFPost pdf` service, `allow_typst=false`) — Layer 1 static
   validation, asserting `warnings == []` for every example.
2. `dry_run_validate_compiled_with_policy(sampleData, strict=true, DataImagePolicy::TempOnly)` —
   Layer 2 + computed + bind, with `unknownFields == []`.
3. Render the PDF with the engine (`max_output_pages: 50`, `DataImagePolicy::TempOnly` — the same policy as
   `POST /api/v1/render`), using a resolver that serves the real `builtin:` SVG files from
   `pdfpost-api/assets/library/`.
4. Render per-page SVG previews (Standard policy) and asserted non-empty SVG pages.

Results (all passing):

| Example | `varCount` | Layer 1 warnings | Strict Layer 2 | PDF | SVG |
| --- | ---: | ---: | --- | --- | --- |
| `minimal-invoice.json` | 10 | 0 | pass | 1 page, 17,944 B | 1 page |
| `invoice-with-items-table.json` | 15 | 0 | pass | 1 page, 29,394 B | 1 page |
| `certificate-fixed-layout.json` | 9 | 0 | pass | 1 page, 17,480 B | 1 page |
| `hybrid-invoice-table.json` | 8 | 0 | pass | 1 page (6 items), 28,482 B; **2 pages (60 items)**, 97,118 B | 1 page |

Additionally, edge-case assertions were executed against the engine (`pdfpost-pdf` `cf975bb`) to
verify facts in the references — e.g. `maxLength > 1024` rejected (`invalid_max_length`), 1024-byte
vs 1025-byte runtime strings, CJK byte cap, `variables` inside `layout` overwritten,
`layout.computed` removed, Liquid Tier 1 + Tier 2 tags and 33 built-in filters (`!= blank` for
optional strings and `!= 0` for numeric zero guards), `visible` vs Liquid truthiness, computed
cycles/collisions/targets/length, `type: "typst"` rejection, hybrid multi-page + page cap, table
column-width behavior, `builtin:`/`https:` render failures, `visible`/empty-`src` pruning, and
1 KiB bound-string failure.

Not verified here: HTTP-layer behavior (auth, DB state, rate limiters, R2 upload), which was verified
by reading `pdfpost-api` source and the API contract docs; and exact pixel/visual layout (the harness
validated compilation and page counts, not visual fidelity).

## Sources

- Examples are original compositions modelled on the official library gold examples in
  `pdfpost-api/assets/library/*/template.json` (e.g. `commercial-invoice`, `certificate`, `quotation`).
- Engine: `pdfpost-pdf/src/**`; API assembly: `pdfpost-api/src/pdf_templates/schema_codec.rs`.
