# Phase 1 — Stable Server, Leave AI Studio, Auto-Deploy to Cloud Run — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server never crashes for missing Google credentials, the repo builds and runs without AI Studio, and every push to `main` is tested and deployed to Cloud Run automatically.

**Architecture:** Detect Google credentials up front and fall back to the existing in-memory bot archive when there are none; add process-level guards so a stray rejection is logged instead of killing Node. Bundle `server.ts` to a root-level `server.js` with esbuild, ship it in a Node 24 Docker image, and deploy with GitHub Actions → `gcloud run deploy --source` using Workload Identity Federation (no JSON keys in GitHub).

**Tech Stack:** Node 24, Express 4, Vite 8, esbuild, firebase-admin, `node:test` via `tsx --test`, Docker, Google Cloud Run / Cloud Build / Artifact Registry / Secret Manager, GitHub Actions (`google-github-actions/auth@v2`, `setup-gcloud@v2`).

**Spec:** `docs/superpowers/specs/2026-12-14-voxcraft-public-launch-design.md` (this plan covers §5.9 items 5, 9, 10 and §5.10; later phases cover the rest).

## Global Constraints

- Node `>=24.12` everywhere (local `engines`, Docker base image, CI) — `@firebase/ai` requires it.
- Package manager is **npm**; `package-lock.json` is committed, `bun.lock` is removed; `npm ci` must succeed **without** `--legacy-peer-deps`.
- GCP project: `gen-lang-client-0941658607`; Cloud Run service `voxcraft-studio`; region `asia-southeast1`.
- Deploys use Workload Identity Federation; no service-account JSON key is stored in GitHub or committed.
- Secrets (`GEMINI_API_KEY`, `BOT_API_KEY`) come from Secret Manager in production; `.env` stays git-ignored.
- `APP_URL` is configuration, never hard-coded (spec §5.12: start on `*.run.app`, move to own domain later).
- Existing behavior of all `/api/*` routes is unchanged in this phase (no auth/credit changes yet).
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Server started with no Google credentials at all** (fresh laptop): `/api/bot/history` returns 200 from the memory fallback and the process stays up. → Task 2 test.
2. **`GOOGLE_APPLICATION_CREDENTIALS` points to a file that does not exist**: treated as "no credentials", not a crash. → Task 1 test.
3. **Running the built `server.js` from the repo root** (not from `src/`): Firebase config and `dist/` are found. → Task 4 test + verify step.
4. **A rejected promise nobody awaited** (e.g. inside google-gax): logged once with context, process keeps serving. → Task 2 test.
5. **Fresh clone CI with `npm ci`**: no peer-dependency error. → Task 3 verify step and Task 6 CI job.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/server/gcpCredentials.ts` (new) | Pure check: are Google Application Default Credentials available? |
| `src/server/firebaseConfig.ts` (new) | Load Firebase project/db/bucket config from env, then `firebase-applet-config.json` at `process.cwd()` |
| `src/server/processGuards.ts` (new) | `unhandledRejection` / `uncaughtException` handlers + Express error middleware |
| `src/server/botArchiveStore.ts` (modify) | Use the two modules above; skip Firestore when no credentials |
| `server.ts` (modify) | Use `firebaseConfig`, install guards, `USER_AGENT` constant, error middleware |
| `vite.config.ts`, `package.json`, `.gitignore` (modify) | Remove AI Studio leftovers, build scripts, engines |
| `Dockerfile`, `.dockerignore` (new) | Production image |
| `.github/workflows/ci.yml`, `.github/workflows/deploy.yml` (new) | Test on PR; test + deploy on push to `main` |
| `docs/deploy.md` (new), `README.md` (rewrite) | One-time GCP setup, local dev, env vars |

---

### Task 1: Credential detection and Firebase config loader

**Files:**
- Create: `src/server/gcpCredentials.ts`, `src/server/firebaseConfig.ts`
- Test: `src/server/gcpCredentials.test.ts`, `src/server/firebaseConfig.test.ts`
- Modify: `package.json` (add `"test"` script)

**Interfaces:**
- Produces:
  - `hasGoogleCredentials(env: NodeJS.ProcessEnv, fileExists: (p: string) => boolean, homeDir: string, platform: NodeJS.Platform): boolean`
  - `interface FirebaseServerConfig { projectId: string; firestoreDatabaseId: string; storageBucket: string }`
  - `loadFirebaseServerConfig(env: NodeJS.ProcessEnv, readFile: (p: string) => string | null, cwd: string): FirebaseServerConfig`

- [ ] **Step 1: Add test script.** In `package.json` scripts: `"test": "tsx --test src/**/*.test.ts"`. Run `npm test` → expect `# pass 50`, `# fail 0`.

- [ ] **Step 2: Write failing tests** in `src/server/gcpCredentials.test.ts`:
  - `true when GOOGLE_APPLICATION_CREDENTIALS points to an existing file`
  - `false when GOOGLE_APPLICATION_CREDENTIALS points to a missing file and nothing else is available`
  - `true on Cloud Run (K_SERVICE set)` — env `{ K_SERVICE: 'voxcraft-studio' }`, fileExists always false
  - `true when gcloud ADC file exists` — win32: `${APPDATA}\gcloud\application_default_credentials.json`; linux/darwin: `${homeDir}/.config/gcloud/application_default_credentials.json`
  - `false for empty env with no files`

  And in `src/server/firebaseConfig.test.ts`:
  - `env vars win over file` — env `FIREBASE_PROJECT_ID=p1, FIREBASE_DATABASE_ID=d1, FIREBASE_STORAGE_BUCKET=b1` → exactly those
  - `reads firebase-applet-config.json from cwd` — readFile returns JSON for `path.join(cwd,'firebase-applet-config.json')` → `{projectId, firestoreDatabaseId, storageBucket}` from it
  - `ignores AI Studio placeholders` — `projectId: 'remixed-project-id'` → `projectId: ''`
  - `missing file and no env → all empty strings`

- [ ] **Step 3:** Run `npx tsx --test src/server/gcpCredentials.test.ts src/server/firebaseConfig.test.ts` → FAIL (modules not found).

- [ ] **Step 4: Implement** both functions. Pure; no I/O beyond the injected callbacks. `readFile` returns `null` on any error; JSON parse errors → treated as missing.

- [ ] **Step 5:** Re-run the two test files → PASS. Run `npm test` → all pass.

- [ ] **Step 6: Commit** `feat(server): detect Google credentials and load Firebase config from env or cwd`

---

### Task 2: No crash without credentials + process guards

**Files:**
- Create: `src/server/processGuards.ts`, `src/server/processGuards.test.ts`
- Modify: `src/server/botArchiveStore.ts:36-95` (replace `loadFirebaseAppletConfig`/`getAdminServices` internals), `server.ts:65-85` (`getFirebaseProjectId` → `loadFirebaseServerConfig`), `server.ts:1628-1650` (install guards, error middleware)
- Test: `src/server/botArchiveStore.test.ts` (new)

**Interfaces:**
- Consumes: `hasGoogleCredentials`, `loadFirebaseServerConfig` (Task 1)
- Produces:
  - `installProcessGuards(proc: NodeJS.Process, log: (msg: string, err: unknown) => void): void` — `unhandledRejection` → log, keep running; `uncaughtException` → log, then `proc.exit(1)` (Cloud Run restarts the container)
  - `expressErrorHandler: express.ErrorRequestHandler` — logs, responds `500 {"error":"Internal server error"}` (no stack, no message leak) unless headers already sent
  - `botArchiveStore` exports unchanged; new internal `cloudArchiveEnabled(): boolean` exported for tests as `isCloudArchiveEnabled()`

- [ ] **Step 1: Write failing tests**
  - `processGuards.test.ts`: `unhandledRejection is logged and does not exit` — fake `proc` (EventEmitter with `exit` spy), emit `unhandledRejection` with `new Error('NO_ADC')` → log called once with that error, `exit` not called. `uncaughtException exits with code 1` → `exit` called with `1`.
  - `processGuards.test.ts`: `expressErrorHandler hides error details` — fake res; assert status 500 and body `{ error: 'Internal server error' }`.
  - `botArchiveStore.test.ts`: `getBotArchiveSnapshot uses memory when no credentials` — set `process.env` with no ADC vars (and `APPDATA`/`HOME` pointed at an empty temp dir) before importing the module; `isCloudArchiveEnabled()` is `false`; `await getBotArchiveSnapshot()` resolves with `records` array (length 0) and does not throw.

- [ ] **Step 2:** Run them → FAIL.

- [ ] **Step 3: Implement.** In `botArchiveStore.ts`, `getAdminServices()` returns `null` when `!hasGoogleCredentials(process.env, fs.existsSync, os.homedir(), process.platform)` or `projectId === ''`; log once at first call: `[bot-archive] Google credentials not found — using in-memory archive (see docs/deploy.md#local-credentials)`. Config comes from `loadFirebaseServerConfig(process.env, safeRead, process.cwd())`. In `server.ts`, call `installProcessGuards(process, console.error)` as the first statement of `startServer()`, and `app.use(expressErrorHandler)` after all routes (after the static/vite handlers).

- [ ] **Step 4:** Run tests → PASS. `npm test` and `npm run lint` → clean.

- [ ] **Step 5: Manual verification (Review Focus 1).** With no ADC on the machine: `npm run dev`, then `curl.exe -s -o NUL -w "%{http_code}" http://localhost:6060/api/health` → `200`; sign in at `http://localhost:6060`, open bot history → page loads, terminal shows the one-line memory-fallback log, server still running.

- [ ] **Step 6: Commit** `fix(server): fall back to memory archive without Google credentials and stop crashing on stray rejections`

---

### Task 3: Remove AI Studio leftovers and fix dependency install

**Files:**
- Modify: `server.ts` (7× `'User-Agent': 'aistudio-build'` at lines 99, 110, 521, 1232, 1332, 1528, 1593), `vite.config.ts:104-123`, `package.json`, `.gitignore`
- Delete: `metadata.json`, `bun.lock`, tracked `dev-dist/`
- Add: `package-lock.json` (already generated, untracked)

**Interfaces:**
- Produces: `export const USER_AGENT = 'voxcraft-studio/1.0'` in `src/server/userAgent.ts`, used by every outbound Google request in `server.ts`.

- [ ] **Step 1:** Replace all 7 `'aistudio-build'` headers with `USER_AGENT`. Verify: `git grep -n aistudio-build` → no output.
- [ ] **Step 2:** `vite.config.ts`: replace `__dirname` with `import.meta.dirname`; set `server.hmr: true`, delete the `DISABLE_HMR` comments/`watch` line. Verify: `npm run dev` prints no `configLoader: 'native'` warning.
- [ ] **Step 3:** `package.json`: `"name": "voxcraft-studio"`, `"engines": { "node": ">=24.12" }`, bump `"esbuild"` to `"^0.27.0"` (satisfies vite 8's peer), keep everything else. Delete `node_modules` and `package-lock.json`, run `npm install` (no flags) → succeeds with no `ERESOLVE`. Then `npm ci` → succeeds (Review Focus 5).
- [ ] **Step 4:** `git rm -r --cached dev-dist`, `git rm metadata.json bun.lock`; add `dev-dist/`, `server.js`, `service-account*.json` to `.gitignore`.
- [ ] **Step 5:** `npm test`, `npm run lint` → clean.
- [ ] **Step 6: Commit** `chore: remove AI Studio leftovers, switch to npm lockfile, fix esbuild peer conflict`

---

### Task 4: Production build that runs from the repo root

**Files:**
- Modify: `package.json` scripts, `server.ts:1628-1640`
- Test: `src/server/productionStart.test.ts` (new)

**Interfaces:**
- Consumes: `loadFirebaseServerConfig` (Task 1)
- Produces scripts:
  - `"build": "vite build && npm run build:server"`
  - `"build:server": "esbuild server.ts --bundle --platform=node --format=esm --target=node24 --packages=external --outfile=server.js"`
  - `"start": "node server.js"`
  - `"clean"`: cross-platform `node -e "fs.rmSync('dist',{recursive:true,force:true});fs.rmSync('server.js',{force:true})"`

- [ ] **Step 1: Write failing test** `production server serves health and SPA` — spawns `node server.js` with `NODE_ENV=production`, `PORT=0`-style free port (pick via `net.createServer().listen(0)`), waits for the `listening on` log, asserts `GET /api/health` → 200 JSON `ok: true` and `GET /some/client/route` → 200 `text/html`. Skips with a clear message if `server.js` or `dist/index.html` is missing.
- [ ] **Step 2:** Run `npm run build` then the test → FAIL or reveals path bugs (dist path / config path).
- [ ] **Step 3: Implement.** `distPath = path.resolve(process.cwd(), 'dist')`; server log line prints the actual URL from `APP_URL` if set. `server.js` must not import `vite` in production (keep the dynamic `import('vite')` inside the non-production branch).
- [ ] **Step 4:** `npm run build && npx tsx --test src/server/productionStart.test.ts` → PASS (Review Focus 3).
- [ ] **Step 5: Commit** `build: bundle server to server.js and serve dist from cwd in production`

---

### Task 5: Docker image

**Files:**
- Create: `Dockerfile`, `.dockerignore`

- [ ] **Step 1:** `Dockerfile`, two stages on `node:24-slim`:
  - build: `COPY package*.json` → `npm ci` → `COPY . .` → `npm run build` → `npm prune --omit=dev`
  - run: `ENV NODE_ENV=production`, copy `node_modules`, `dist`, `server.js`, `firebase-applet-config.json`, `package.json`; `USER node`; `EXPOSE 8080`; `CMD ["node","server.js"]`
- [ ] **Step 2:** `.dockerignore`: `node_modules`, `dist`, `dev-dist`, `server.js`, `.env*`, `service-account*.json`, `.git`, `docs`, `*.log`.
- [ ] **Step 3: Verify** (no local Docker on this machine — verified in CI): `gcloud builds submit --tag asia-southeast1-docker.pkg.dev/gen-lang-client-0941658607/voxcraft/voxcraft-studio:test` succeeds, **or** first Deploy workflow run's build step succeeds. Confirm `.env` is not in the build context: build log's uploaded file list contains no `.env`.
- [ ] **Step 4: Commit** `build: add Node 24 Docker image for Cloud Run`

---

### Task 6: GitHub Actions — CI on PRs, deploy on push to `main`

**Files:**
- Create: `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`

**Interfaces:**
- Consumes GitHub **repository variables** (not secrets — they are identifiers): `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SA`, `GCP_RUNTIME_SA`, `APP_URL`. Created in Task 7.

- [ ] **Step 1: `ci.yml`** — on `pull_request` and `push` to non-`main` branches: `actions/setup-node@v4` with `node-version: 24`, `cache: npm` → `npm ci` → `npm run lint` → `npm test` → `npm run build`.
- [ ] **Step 2: `deploy.yml`** — on `push` to `main` and `workflow_dispatch`; `concurrency: deploy-production`; `permissions: { contents: read, id-token: write }`.
  - job `test`: same steps as CI.
  - job `deploy` (`needs: test`): `google-github-actions/auth@v2` with `workload_identity_provider: ${{ vars.GCP_WIF_PROVIDER }}`, `service_account: ${{ vars.GCP_DEPLOY_SA }}` → `google-github-actions/setup-gcloud@v2` → 
    ```
    gcloud run deploy voxcraft-studio --source . --region $GCP_REGION --project $GCP_PROJECT_ID
      --service-account $GCP_RUNTIME_SA --allow-unauthenticated
      --set-secrets GEMINI_API_KEY=gemini-api-key:latest,BOT_API_KEY=bot-api-key:latest
      --set-env-vars APP_URL=$APP_URL
      --memory 1Gi --cpu 1 --timeout 300 --concurrency 40 --min-instances 0 --max-instances 3
    ```
  - final step: `curl -fsS "$(gcloud run services describe voxcraft-studio --region $GCP_REGION --format 'value(status.url)')/api/health"` → must succeed (smoke test).
- [ ] **Step 3: Verify** CI: push branch `feat/public-launch` → `gh run watch` → CI green.
- [ ] **Step 4: Commit** `ci: add CI and Cloud Run deploy workflows`

---

### Task 7: One-time Google Cloud setup + docs

**Files:**
- Create: `docs/deploy.md`, `scripts/gcp-bootstrap.sh`
- Rewrite: `README.md`

This task needs the **owner** (gcloud login and Console access); the agent prepares the script and runs it only with the owner present.

- [ ] **Step 1: `scripts/gcp-bootstrap.sh`** (idempotent; re-running is safe), with `PROJECT=gen-lang-client-0941658607`, `REGION=asia-southeast1`, `REPO=jillthana-max/VoxCraft-Studio-TTS`:
  1. Enable APIs: `run`, `cloudbuild`, `artifactregistry`, `secretmanager`, `iamcredentials`, `firestore`, `storage`.
  2. Service accounts: `voxcraft-runtime` (roles `datastore.user`, `storage.objectAdmin`, `secretmanager.secretAccessor`) and `voxcraft-deployer` (roles `run.admin`, `cloudbuild.builds.editor`, `artifactregistry.writer`, `storage.admin`, `iam.serviceAccountUser` on the runtime SA, `serviceusage.serviceUsageConsumer`).
  3. Workload Identity pool `github` + OIDC provider `github` (issuer `https://token.actions.githubusercontent.com`, attribute condition `assertion.repository == '$REPO'`), bind `roles/iam.workloadIdentityUser` on the deployer SA to `principalSet://…/attribute.repository/$REPO`.
  4. Secrets `gemini-api-key`, `bot-api-key`: create if missing; values read from stdin prompts (never from args, never echoed).
  5. Print the six values for GitHub variables; set them with `gh variable set` if `gh` is logged in.
- [ ] **Step 2: `docs/deploy.md`** — prerequisites (install Google Cloud SDK, `gcloud auth login`), run the bootstrap (Git Bash), first deploy via `gh workflow run deploy.yml`, then **add the `*.run.app` host to Firebase Console → Authentication → Settings → Authorized domains** and set `APP_URL` variable to it; section `#local-credentials`: `gcloud auth application-default login` (enables Firestore bot archive locally; without it the memory fallback is used); rollback: `gcloud run services update-traffic voxcraft-studio --to-revisions=<rev>=100`.
- [ ] **Step 3: `README.md`** — what VoxCraft is, `npm ci`, `.env` keys (`GEMINI_API_KEY`, `PORT`, `APP_URL`, `ALLOWED_EMAILS`, `BOT_API_KEY`, optional `FIREBASE_*`), `npm run dev`, `npm test`, link to `docs/deploy.md`.
- [ ] **Step 4: Verify end-to-end (owner present):** run bootstrap → merge to `main` (or `gh workflow run deploy.yml --ref feat/public-launch`) → Deploy run green including smoke test → open the `run.app` URL, sign in with Google, generate one short clip, open bot history; Cloud Run logs show no `NO_ADC` error.
- [ ] **Step 5: Commit** `docs: add Cloud Run bootstrap script, deploy guide and README`

---

## Later phases (separate plans, after Phase 1 ships)

2. Multi-user auth model, voice ownership, server-written history, security hardening (§5.1, 5.6, 5.9 items 1–4, 6–8)
3. Credits, packs, pricing, slip top-up, admin page (§5.2–5.5, 5.8)
4. Personal API keys + service keys for LINE AutoCut (§5.7, 5.12)
5. Terms/PDPA pages, consent retention, full security audit (§5.12, 5.9 item 11)
