#!/bin/bash
# Calls the week's deck page service (notion-calendar /api/agent/prep) for the /deck skill.
# The token is read from notion-calendar's .env.local and never printed.
#   deck-api.sh GET '?coming=1'            the coming meeting's page, with lines and notes under each ticked box
#   deck-api.sh GET '?page=<id>'           one row, built or not
#   deck-api.sh POST '<json body>'         write | tick | note | slides | built
#   deck-api.sh POST @/path/to/body.json   the same, body from a file (use for the prep write)
set -euo pipefail
ENV_FILE="${DECK_ENV_FILE:-$HOME/Desktop/notion-calendar/.env.local}"
API="${CHIEF_API_BASE:-https://notion-calendar-cyan.vercel.app/api/agent}"
TOKEN=$(grep -E '^CHIEF_TOKEN=' "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"' | tr -d "'")
[ -n "$TOKEN" ] || { echo '{"ok":false,"error":"CHIEF_TOKEN not found in '"$ENV_FILE"'"}'; exit 1; }
METHOD="${1:?GET or POST}"; ARG="${2:-}"
if [ "$METHOD" = "GET" ]; then
  curl -sS --max-time 90 -H "Authorization: Bearer $TOKEN" "$API/prep$ARG"
else
  if [ "${ARG:0:1}" = "@" ]; then DATA=(--data-binary "$ARG"); else DATA=(--data "$ARG"); fi
  curl -sS --max-time 120 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" "${DATA[@]}" "$API/prep"
fi
