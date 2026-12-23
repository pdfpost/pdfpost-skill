#!/usr/bin/env bash
# Create an unlaunched PDF template with its initial draft (201).
# Scope: templates:write. The result is status="unlaunched", enabled=false, activeVersionId=null.
# The Open API/MCP cannot publish or enable it: a human must do that in the PDFPost console.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

status="$(curl -sS -X POST "$API_BASE/templates" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  --data-binary @"$SCRIPT_DIR/draft-create-pdf-request.json" \
  -o draft-create-pdf-response.json -w '%{http_code}')"

echo "HTTP $status"
cat draft-create-pdf-response.json
echo
if [ "$status" != "201" ]; then
  exit 1
fi

if command -v python3 >/dev/null 2>&1; then
  python3 - <<'PY'
import json
with open("draft-create-pdf-response.json", encoding="utf-8") as fh:
    d = json.load(fh)
print(f"templateId={d.get('templateId')} draftVersionId={d.get('draftVersionId')} status={d.get('status')}")
print("Next: iterate with 11-draft-update-pdf.sh, preview with 12-preview-pdf-draft.sh, then a human publishes/enables in the console.")
PY
fi
