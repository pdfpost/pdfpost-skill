#!/usr/bin/env bash
# Poll an async render or delivery job. Usage: ./07-get-job.sh <jobId>
# Terminal statuses: succeeded | partial_failed | failed. Poll with backoff; do not tight-loop.
# A batch-render ZIP gets a fresh 15-minute downloadUrl on each poll while the 24h artifact is alive;
# delivery jobs expose deliverySummary and, for single_deliver, messageId/channelId/routingMatchedBy.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
JOB_ID="${1:-${JOB_ID:-J9kL4mN7pQ2}}"

status="$(curl -sS -X GET "$API_BASE/jobs/$JOB_ID" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Accept: application/json" \
  -o "job-$JOB_ID.json" -w '%{http_code}')"

echo "HTTP $status"
cat "job-$JOB_ID.json"
echo
if [ "$status" != "200" ]; then
  exit 1
fi
echo "Poll again with backoff until status is succeeded, partial_failed, or failed."
