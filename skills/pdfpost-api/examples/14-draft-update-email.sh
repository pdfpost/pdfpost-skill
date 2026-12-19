#!/usr/bin/env bash
# Full-replacement update of an email DRAFT version (Pro/Business + templates:write).
# Required: subject, bodyFormat, bodyContent, variables. Omitted attachments -> [], sampleData -> {},
# changelog -> "" (CLEARED). Always read the version first and resend every field you want to keep.
# Attachment slots: pdfTemplateId, pdfVersionId?, filenameRule (1..240), dataPath?. Attached PDF templates
# must be enabled with an active/published version. Changing slots changes the merged inputSchema.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EMAIL_TEMPLATE_ID="${EMAIL_TEMPLATE_ID:-E6fG1hI4jK9}"
EMAIL_VERSION_ID="${EMAIL_DRAFT_VERSION_ID:-EV2dRaFt9xK1}"

status="$(curl -sS -X PUT "$API_BASE/email-templates/$EMAIL_TEMPLATE_ID/versions/$EMAIL_VERSION_ID" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  --data-binary @"$SCRIPT_DIR/draft-update-email-request.json" \
  -o draft-update-email-response.json -w '%{http_code}')"

echo "HTTP $status"
cat draft-update-email-response.json
echo
if [ "$status" != "200" ]; then
  exit 1
fi
echo "Draft updated. Publish/enable and bind routing only in the console, then deliver with 08-deliver.sh / 09-deliver-batch.sh."
