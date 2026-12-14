#!/usr/bin/env bash
# One-time Google Cloud setup for deploying VoxCraft Studio to Cloud Run from GitHub Actions.
# Safe to re-run: every step checks before creating.
# Run from Git Bash after `gcloud auth login`. See docs/deploy.md.
set -euo pipefail

PROJECT="${PROJECT:-gen-lang-client-0941658607}"
REGION="${REGION:-asia-southeast1}"
REPO="${REPO:-jillthana-max/VoxCraft-Studio-TTS}"
SERVICE="voxcraft-studio"
RUNTIME_SA_NAME="voxcraft-runtime"
DEPLOY_SA_NAME="voxcraft-deployer"
POOL="github"
PROVIDER="github"

step() { printf '\n==> %s\n' "$*"; }

gcloud config set project "$PROJECT" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
RUNTIME_SA="${RUNTIME_SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
DEPLOY_SA="${DEPLOY_SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
COMPUTE_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"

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

for role in roles/datastore.user roles/storage.objectAdmin roles/secretmanager.secretAccessor; do
  grant_project_role "$RUNTIME_SA" "$role"
done
for role in roles/run.admin roles/cloudbuild.builds.editor roles/artifactregistry.writer \
  roles/storage.admin roles/serviceusage.serviceUsageConsumer; do
  grant_project_role "$DEPLOY_SA" "$role"
done
# Source deploys build with the default compute service account.
grant_project_role "$COMPUTE_SA" roles/run.builder
for sa in "$RUNTIME_SA" "$COMPUTE_SA"; do
  gcloud iam service-accounts add-iam-policy-binding "$sa" --member "serviceAccount:$DEPLOY_SA" \
    --role roles/iam.serviceAccountUser --quiet >/dev/null
done

step "Artifact Registry repository for source deploys"
if ! gcloud artifacts repositories describe cloud-run-source-deploy --location "$REGION" >/dev/null 2>&1; then
  gcloud artifacts repositories create cloud-run-source-deploy --repository-format docker --location "$REGION"
fi

step "Workload Identity Federation for GitHub repo $REPO"
if ! gcloud iam workload-identity-pools describe "$POOL" --location global >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create "$POOL" --location global --display-name "GitHub Actions"
fi
if ! gcloud iam workload-identity-pools providers describe "$PROVIDER" --location global \
  --workload-identity-pool "$POOL" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --location global \
    --workload-identity-pool "$POOL" --display-name "GitHub" \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" \
    --attribute-condition "assertion.repository == '$REPO'"
fi
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" \
  --member "principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/${REPO}" \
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
  printf '%s' "$value" | gcloud secrets versions add "$name" --data-file=- >/dev/null
}
ensure_secret gemini-api-key "Gemini API key"
ensure_secret bot-api-key "BOT_API_KEY (16+ characters)"
ensure_secret owner-emails "Owner Google email(s), comma-separated"

APP_URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format 'value(status.url)' 2>/dev/null || true)"

step "GitHub repository variables"
declare -A VARS=(
  [GCP_PROJECT_ID]="$PROJECT"
  [GCP_REGION]="$REGION"
  [GCP_WIF_PROVIDER]="$WIF_PROVIDER"
  [GCP_DEPLOY_SA]="$DEPLOY_SA"
  [GCP_RUNTIME_SA]="$RUNTIME_SA"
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
  echo "Service not deployed yet. Next: gh workflow run deploy.yml --repo $REPO --ref <branch>"
  echo "Then re-run this script once so APP_URL is filled in, and add the run.app host to Firebase Authorized domains."
else
  echo "Service URL: $APP_URL — make sure its host is in Firebase → Authentication → Settings → Authorized domains."
fi
