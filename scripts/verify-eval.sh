#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${1:-http://127.0.0.1:4000}"
echo "=== Verifying Mirro API at $BASE_URL ==="

echo "1. Health check..."
curl -sf "$BASE_URL/health" | grep -q '"status":"ok"' && echo "   PASS: /health"

echo "2. Creating eval session..."
SESSION=$(curl -sf -X POST "$BASE_URL/api/eval/session")
BOARD_ID=$(echo "$SESSION" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.board_id);")
OWNER=$(echo "$SESSION" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.owner_token);")
COMMENTER=$(echo "$SESSION" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.commenter_token);")
VIEWER=$(echo "$SESSION" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.viewer_token);")
echo "   PASS: board_id=$BOARD_ID"

echo "3. Creating sticky as owner..."
OBJ_ID=$(curl -sf -X POST "$BASE_URL/api/boards/$BOARD_ID/objects" \
  -H "Authorization: Bearer $OWNER" \
  -H "Content-Type: application/json" \
  -d '{"type":"sticky","x":100,"y":120,"text":"API test note"}' \
  | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.id);")
echo "   PASS: created object=$OBJ_ID"

echo "4. Verifying RBAC blocks viewer & commenter writes (expect 403)..."
VIEWER_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE_URL/api/boards/$BOARD_ID/objects" \
  -H "Authorization: Bearer $VIEWER" \
  -H "Content-Type: application/json" \
  -d '{"type":"sticky","x":0,"y":0,"text":"Blocked"}')
test "$VIEWER_CODE" -eq 403 && echo "   PASS: viewer rejected with 403"

COMMENTER_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE_URL/api/boards/$BOARD_ID/objects" \
  -H "Authorization: Bearer $COMMENTER" \
  -H "Content-Type: application/json" \
  -d '{"type":"sticky","x":0,"y":0,"text":"Blocked"}')
test "$COMMENTER_CODE" -eq 403 && echo "   PASS: commenter rejected with 403"

echo "5. Patching object as owner..."
curl -sf -X PATCH "$BASE_URL/api/boards/$BOARD_ID/objects/$OBJ_ID" \
  -H "Authorization: Bearer $OWNER" \
  -H "Content-Type: application/json" \
  -d '{"text":"Updated API test note"}' | grep -q "$OBJ_ID" && echo "   PASS: patched object"

echo "6. Starting async AI diagram job..."
JOB_ID=$(curl -sf -X POST "$BASE_URL/api/boards/$BOARD_ID/ai" \
  -H "Authorization: Bearer $OWNER" \
  -H "Content-Type: application/json" \
  -d '{"task":"diagram","prompt":"Client -> API -> DB"}' \
  | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.jobId);")
sleep 1.2
AI_STATUS=$(curl -sf "$BASE_URL/api/boards/$BOARD_ID/ai/$JOB_ID" \
  -H "Authorization: Bearer $OWNER" \
  | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.status);")
test "$AI_STATUS" = "done" && echo "   PASS: AI job completed ($JOB_ID)"

echo "=== ALL EVAL CHECKS PASSED ==="
