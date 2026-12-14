#!/usr/bin/env bash
# 30-day retention that works even when Cloud Run is scaled to zero (spec §5.10, backlog BL-043):
#  - Firestore TTL on field `expiresAt` for history `recordings` and bot `records`
#  - Storage lifecycle: delete users/ and bot-audio/ objects older than 30 days
#    (consent/ is NOT included: consent evidence is kept longer, spec §5.12)
# Idempotent. Run from Git Bash after `gcloud auth login`.
set -euo pipefail

if ! command -v gcloud >/dev/null 2>&1; then
  for dir in "${LOCALAPPDATA:+$(cygpath -u "$LOCALAPPDATA" 2>/dev/null)}/Google/Cloud SDK/google-cloud-sdk/bin" \
    "/c/Program Files (x86)/Google/Cloud SDK/google-cloud-sdk/bin" "/c/Program Files/Google/Cloud SDK/google-cloud-sdk/bin"; do
    if [[ -e "$dir/gcloud" ]]; then PATH="$dir:$PATH"; break; fi
  done
fi

CFG="$(dirname "$0")/../firebase-applet-config.json"
field() { node -e "process.stdout.write(String(require(process.argv[1])[process.argv[2]] || ''))" "$(cd "$(dirname "$CFG")" && pwd)/$(basename "$CFG")" "$1"; }
PROJECT="${PROJECT:-$(field projectId)}"
DB="${DB:-$(field firestoreDatabaseId)}"
BUCKET="${BUCKET:-$(field storageBucket)}"

echo "==> Firestore TTL policies (database $DB)"
for group in recordings records; do
  gcloud firestore fields ttls update expiresAt --collection-group="$group" --database="$DB" \
    --enable-ttl --project "$PROJECT" --async --quiet
done

echo "==> Storage lifecycle on gs://$BUCKET (current policy shown first)"
gcloud storage buckets describe "gs://$BUCKET" --format="json(lifecycle_config)" --project "$PROJECT" || true
RULES="$(mktemp)"
cat > "$RULES" <<'JSON'
{ "rule": [ { "action": { "type": "Delete" }, "condition": { "age": 30, "matchesPrefix": ["users/", "bot-audio/"] } } ] }
JSON
gcloud storage buckets update "gs://$BUCKET" --lifecycle-file="$RULES" --project "$PROJECT"
rm -f "$RULES"
echo "Done. TTL deletion runs in the background (usually within 24h of expiry)."
