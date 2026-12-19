#!/usr/bin/env bash
# Pure-SVG preview of a PDF template version (draft or published).
# Scope: templates:read. 0 PDF quota; limited to 30 previews/hour/workspace; writes an audit log.
# Only format="svg" (or omitted) is accepted; inline schema overrides are forbidden.
# Omitted data falls back to the version's sampleData, then generated sample data.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
TEMPLATE_ID="${PDF_TEMPLATE_ID:-K7mN2pQ9xR4}"
VERSION_ID="${PDF_DRAFT_VERSION_ID:-V3dRaFt7qW2}"

status="$(curl -sS -X POST "$API_BASE/templates/$TEMPLATE_ID/versions/$VERSION_ID/preview" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -d '{"format":"svg"}' \
  -o preview-response.json -w '%{http_code}')"

echo "HTTP $status"
if [ "$status" != "200" ]; then
  cat preview-response.json
  echo
  exit 1
fi

if command -v python3 >/dev/null 2>&1; then
  python3 - <<'PY'
import json
with open("preview-response.json", encoding="utf-8") as fh:
    d = json.load(fh)
pages = d.get("pages") or []
print(f"totalPages={d.get('totalPages')} truncated={d.get('truncated')} renderMs={d.get('renderMs')} warnings={len(d.get('warnings') or [])}")
for i, page in enumerate(pages[:3], start=1):
    svg = page.get("svg") or ""
    path = f"preview-page-{i}.svg"
    with open(path, "w", encoding="utf-8") as out:
        out.write(svg)
    print(f"wrote {path} ({len(svg)} chars)")
if len(pages) > 3:
    print(f"... {len(pages) - 3} more page(s) in preview-response.json")
PY
else
  echo "Preview JSON saved to preview-response.json (open pages[].svg)."
fi
