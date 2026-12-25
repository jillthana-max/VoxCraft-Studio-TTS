# Deploying VoxCraft Studio

VoxCraft runs on **Google Cloud Run** in project `gen-lang-client-0941658607`, region `asia-southeast1`.
Every push to `main` runs the tests and deploys automatically (`.github/workflows/deploy.yml`).
GitHub signs in to Google with Workload Identity Federation, so no Google key file is stored in GitHub.
Google only accepts that sign-in from workflows of this repository running on `main`.

## One-time setup

1. Install the Google Cloud SDK and sign in:
   ```powershell
   winget install Google.CloudSDK
   gcloud auth login
   ```
2. Make sure billing is enabled for the project (Cloud Console → Billing).
3. In **Git Bash**, from the repo root, run the bootstrap script. It enables the APIs, creates the
   service accounts and permissions, sets up GitHub ↔ Google sign-in, asks for the three secrets
   (Gemini API key, `BOT_API_KEY`, owner email(s)), and sets the GitHub repository variables:
   ```bash
   bash scripts/gcp-bootstrap.sh
   ```
4. First deploy: merge the work into `main` (only workflows running on `main` are allowed to
   deploy — other branches are refused by Google). The deploy starts by itself; watch it with:
   ```powershell
   gh run watch
   ```
   To redeploy `main` without a new commit: `gh workflow run deploy.yml --ref main`.
5. Run `bash scripts/gcp-bootstrap.sh` once more so it records the new service URL as `APP_URL`
   (answer **N** when it asks to replace secrets), then redeploy.
6. Firebase Console → **Authentication → Settings → Authorized domains** → add the host of the
   service URL (for example `voxcraft-studio-xxxxx.asia-southeast1.run.app`). Without it Google sign-in fails.
7. Let the site read stored audio (needed to save cloud recordings to a device). Put every address of the
   site in `cors.json`, then apply it. Run it again when a domain is added; `--clear-cors` undoes it.
   ```json
   [{ "origin": ["https://<site address>"], "method": ["GET"], "responseHeader": ["Content-Type"], "maxAgeSeconds": 3600 }]
   ```
   ```powershell
   gcloud storage buckets update gs://<project>.firebasestorage.app --cors-file=cors.json
   ```

## Everyday use

- Merge or push to `main` → tests → deploy → health check. Watch with `gh run watch`.
- Redeploy by hand: `gh workflow run deploy.yml --ref main` (other branches cannot deploy).
- Change a secret: `printf '%s' 'NEW VALUE' | gcloud secrets versions add gemini-api-key --data-file=-`, then redeploy.
- Logs: `gcloud run services logs read voxcraft-studio --region asia-southeast1 --limit 100`.

## Rollback

```bash
gcloud run revisions list --service voxcraft-studio --region asia-southeast1
gcloud run services update-traffic voxcraft-studio --region asia-southeast1 --to-revisions <REVISION>=100
```

## Local credentials

The server works locally without any Google credentials: the bot history archive then lives in memory
and is lost on restart (the log says `using in-memory archive`). To use the real Firestore/Storage
archive locally, sign in once with Application Default Credentials:

```powershell
gcloud auth application-default login
```

Restart `npm run dev` afterwards.
