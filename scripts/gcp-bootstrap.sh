#!/usr/bin/env bash
# One-time Google Cloud setup for deploying VoxCraft Studio to Cloud Run from GitHub Actions.
# Safe to re-run: every step checks before creating.
# Run from Git Bash after `gcloud auth login`. See docs/deploy.md.
set -euo pipefail

PROJECT="${PROJECT:-gen-lang-client-0941658607}"
REGION="${REGION:-asia-southeast1}"
REPO="${REPO:-jillthana-max/VoxCraft-Studio-TTS}"
# Numeric GitHub repository ID (survives renames/transfers): gh api repos/OWNER/NAME --jq .id
REPO_ID="${REPO_ID:-1495765418}"
# Only workflows running on this branch may deploy.
DEPLOY_REF="${DEPLOY_REF:-refs/heads/main}"
SERVICE="voxcraft-studio"
RUNTIME_SA_NAME="voxcraft-runtime"
DEPLOY_SA_NAME="voxcraft-deployer"
BUILD_SA_NAME="voxcraft-builder"
POOL="github"
PROVIDER="github"

step() { printf '\n==> %s\n' "$*"; }

# Git Bash on Windows does not get the Cloud SDK on its PATH; look in the default install folders.
if ! command -v gcloud >/dev/null 2>&1; then
  for dir in \
    "${LOCALAPPDATA:+$(cygpath -u "$LOCALAPPDATA" 2>/dev/null)}/Google/Cloud SDK/google-cloud-sdk/bin" \
    "/c/Program Files (x86)/Google/Cloud SDK/google-cloud-sdk/bin" \
    "/c/Program Files/Google/Cloud SDK/google-cloud-sdk/bin"; do
    if [[ -e "$dir/gcloud" ]]; then PATH="$dir:$PATH"; break; fi
  done
fi
if ! command -v gcloud >/dev/null 2>&1; then
  echo "gcloud not found. Install the Google Cloud SDK (winget install Google.CloudSDK) and open a new terminal." >&2
  exit 1
fi
echo "Using gcloud: $(command -v gcloud) as $(gcloud config get-value account 2>/dev/null)"

gcloud config set project "$PROJECT" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
RUNTIME_SA="${RUNTIME_SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
DEPLOY_SA="${DEPLOY_SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
BUILD_SA="${BUILD_SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
SOURCE_BUCKETS=("run-sources-${PROJECT}-${REGION}" "${PROJECT}_cloudbuild")

step "Enabling APIs (takes a minute the first time)"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
  firestore.googleapis.com storage.googleapis.com

ensure_sa() {
  local name="$1" display="$2"
  if ! gcloud iam service-accounts describe "${name}@${PROJECT}.iam.gserviceaccount.com" >/dev/null 2>&1; then
    gcloud iam service-accounts create "$name" --display-name "$display"
  fi
}

grant_project_role() {
  gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$1" --role "$2" \
    --condition=None --quiet >/dev/null
}

step "Service accounts"
ensure_sa "$RUNTIME_SA_NAME" "VoxCraft Cloud Run runtime"
ensure_sa "$DEPLOY_SA_NAME" "VoxCraft GitHub deployer"
ensure_sa "$BUILD_SA_NAME" "VoxCraft Cloud Build builder"

# firebaseauth.admin: the server sets the vcRole custom claim (Phase 2 roles)
for role in roles/datastore.user roles/storage.objectAdmin roles/secretmanager.secretAccessor roles/firebaseauth.admin; do
  grant_project_role "$RUNTIME_SA" "$role"
done
# Deployer: no project-wide Storage rights (user audio lives in the Firebase bucket).
for role in roles/run.admin roles/cloudbuild.builds.editor roles/artifactregistry.writer \
  roles/serviceusage.serviceUsageConsumer; do
  grant_project_role "$DEPLOY_SA" "$role"
done
# Dedicated builder instead of the default compute account (which may hold Editor).
grant_project_role "$BUILD_SA" roles/run.builder
for sa in "$RUNTIME_SA" "$BUILD_SA"; do
  gcloud iam service-accounts add-iam-policy-binding "$sa" --member "serviceAccount:$DEPLOY_SA" \
    --role roles/iam.serviceAccountUser --quiet >/dev/null
done

step "Source upload buckets (deployer and builder get access to these buckets only)"
for bucket in "${SOURCE_BUCKETS[@]}"; do
  if ! gcloud storage buckets describe "gs://$bucket" >/dev/null 2>&1; then
    gcloud storage buckets create "gs://$bucket" --location "$REGION" --uniform-bucket-level-access
  fi
  gcloud storage buckets add-iam-policy-binding "gs://$bucket" --member "serviceAccount:$DEPLOY_SA" \
    --role roles/storage.objectAdmin >/dev/null
  gcloud storage buckets add-iam-policy-binding "gs://$bucket" --member "serviceAccount:$BUILD_SA" \
    --role roles/storage.objectViewer >/dev/null
done

step "Artifact Registry repository for source deploys"
if ! gcloud artifacts repositories describe cloud-run-source-deploy --location "$REGION" >/dev/null 2>&1; then
  gcloud artifacts repositories create cloud-run-source-deploy --repository-format docker --location "$REGION"
fi

step "Workload Identity Federation for GitHub repo $REPO (id $REPO_ID), branch $DEPLOY_REF only"
if ! gcloud iam workload-identity-pools describe "$POOL" --location global >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create "$POOL" --location global --display-name "GitHub Actions"
fi
WIF_MAPPING="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref"
WIF_CONDITION="assertion.repository_id == '$REPO_ID' && assertion.ref == '$DEPLOY_REF'"
if ! gcloud iam workload-identity-pools providers describe "$PROVIDER" --location global \
  --workload-identity-pool "$POOL" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --location global \
    --workload-identity-pool "$POOL" --display-name "GitHub" \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "$WIF_MAPPING" --attribute-condition "$WIF_CONDITION"
else
  gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" --location global \
    --workload-identity-pool "$POOL" \
    --attribute-mapping "$WIF_MAPPING" --attribute-condition "$WIF_CONDITION" >/dev/null
fi
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" \
  --member "principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository_id/${REPO_ID}" \
  --role roles/iam.workloadIdentityUser --quiet >/dev/null
WIF_PROVIDER="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/providers/${PROVIDER}"

step "Secrets (values are read from your keyboard and never printed)"
ensure_secret() {
  local name="$1" prompt="$2" value
  if ! gcloud secrets describe "$name" >/dev/null 2>&1; then
    gcloud secrets create "$name" --replication-policy automatic >/dev/null
  fi
  if gcloud secrets versions list "$name" --filter state=enabled --limit 1 --format 'value(name)' | grep -q .; then
    read -r -p "Secret '$name' already has a value. Replace it? [y/N] " answer
    [[ "$answer" =~ ^[Yy]$ ]] || return 0
  fi
  read -r -s -p "$prompt: " value
  echo
  if [[ -z "$value" ]]; then
    if [[ "${3:-}" != "allow-empty" ]]; then
      echo "A value is required for '$name'." >&2
      return 1
    fi
    value=' ' # Secret Manager refuses empty data; the server reads a single space as an empty list
  fi
  printf '%s' "$value" | gcloud secrets versions add "$name" --data-file=- >/dev/null
}
ensure_secret gemini-api-key "Gemini API key"
ensure_secret bot-api-key "BOT_API_KEY (16+ characters)"
ensure_secret owner-emails "Owner Google email(s), comma-separated"
ensure_secret user-emails "Beta tester email(s) who pay with credits, comma-separated (Enter for none)" allow-empty

APP_URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format 'value(status.url)' 2>/dev/null || true)"

step "GitHub repository variables"
declare -A VARS=(
  [GCP_PROJECT_ID]="$PROJECT"
  [GCP_REGION]="$REGION"
  [GCP_WIF_PROVIDER]="$WIF_PROVIDER"
  [GCP_DEPLOY_SA]="$DEPLOY_SA"
  [GCP_RUNTIME_SA]="$RUNTIME_SA"
  [GCP_BUILD_SA]="$BUILD_SA"
  [APP_URL]="$APP_URL"
)
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  for k in "${!VARS[@]}"; do
    [[ -n "${VARS[$k]}" ]] && gh variable set "$k" --repo "$REPO" --body "${VARS[$k]}"
  done
  echo "GitHub variables set."
else
  echo "gh is not logged in; set these in GitHub → Settings → Secrets and variables → Actions → Variables:"
  for k in "${!VARS[@]}"; do echo "  $k=${VARS[$k]}"; done
fi

step "Done"
if [[ -z "$APP_URL" ]]; then
  echo "Service not deployed yet. Next: merge to main (or: gh workflow run deploy.yml --repo $REPO --ref main)"
  echo "Then re-run this script once so APP_URL is filled in, and add the run.app host to Firebase Authorized domains."
else
  echo "Service URL: $APP_URL — make sure its host is in Firebase → Authentication → Settings → Authorized domains."
fi
