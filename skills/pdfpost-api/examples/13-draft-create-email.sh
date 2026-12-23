#!/usr/bin/env bash
# Create an unlaunched email template with its initial draft (201). Pro/Business + templates:write.
# The draft is unbound and unpublished; a human must bind a routing rule/channel if needed, publish, and enable it.
# Note: email-owned variables allow only string | number | boolean | date | enum.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

status="$(curl -sS -X POST "$API_BASE/email-templates" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  --data-binary @"$SCRIPT_DIR/draft-create-email-request.json" \
  -o draft-create-email-response.json -w '%{http_code}')"

echo "HTTP $status"
cat draft-create-email-response.json
echo
if [ "$status" != "201" ]; then
  exit 1
fi

if command -v python3 >/dev/null 2>&1; then
  python3 - <<'PY'
import json
with open("draft-create-email-response.json", encoding="utf-8") as fh:
    d = json.load(fh)
print(f"emailTemplateId={d.get('emailTemplateId')} draftVersionId={d.get('draftVersionId')} status={d.get('status')}")
print("Next: iterate with 14-draft-update-email.sh; a human publishes/enables in the console before delivery.")
PY
fi
