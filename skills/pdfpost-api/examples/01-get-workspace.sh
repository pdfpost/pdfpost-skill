#!/usr/bin/env bash
# Fetch the workspace handshake: plan, quota, entitlements, and this key's scopes.
# Requires: curl; PDFPOST_API_KEY in the environment (created in the PDFPost console).
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key (PDFPost console > Settings > API Keys)}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"

status="$(curl -sS -X GET "$API_BASE/workspace" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Accept: application/json" \
  -o workspace-response.json -w '%{http_code}')"

echo "HTTP $status"
cat workspace-response.json
echo
if [ "$status" != "200" ]; then
  exit 1
fi
