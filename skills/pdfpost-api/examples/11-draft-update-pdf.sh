#!/usr/bin/env bash
# Full-replacement update of a PDF DRAFT version (PUT /templates/{id}/versions/{version_id}).
# Scope: templates:write. Only draft versions are writable (409 template_version_not_draft otherwise).
# Required: layout + variables. Omitted/null computed CLEARS computed; omitted sampleData/changelog are preserved;
# omitted schemaVersion defaults to 2. This example sends the complete intended state.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_ID="${PDF_TEMPLATE_ID:-K7mN2pQ9xR4}"
VERSION_ID="${PDF_DRAFT_VERSION_ID:-V3dRaFt7qW2}"

status="$(curl -sS -X PUT "$API_BASE/templates/$TEMPLATE_ID/versions/$VERSION_ID" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  --data-binary @"$SCRIPT_DIR/draft-update-pdf-request.json" \
  -o draft-update-pdf-response.json -w '%{http_code}')"

echo "HTTP $status"
cat draft-update-pdf-response.json
echo
if [ "$status" != "200" ]; then
  exit 1
fi
echo "Draft updated. Preview it with 12-preview-pdf-draft.sh; publish/enable only in the console."
