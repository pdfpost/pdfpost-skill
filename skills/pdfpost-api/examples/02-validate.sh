#!/usr/bin/env bash
# Zero-charge dry-run validation of render data against a published PDF template.
# Scope: render OR templates:read. Consumes no quota and writes no audit log.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

status="$(curl -sS -X POST "$API_BASE/validate" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  --data-binary @"$SCRIPT_DIR/validate-request.json" \
  -o validate-response.json -w '%{http_code}')"

echo "HTTP $status"
cat validate-response.json
echo
# 200 -> {"valid":true,...}; 422 -> schema_validation_failed with fields[] (path/code/error); 400 -> template_disabled etc.
if [ "$status" != "200" ]; then
  exit 1
fi
