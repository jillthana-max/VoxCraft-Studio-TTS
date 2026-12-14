# VoxCraft Studio — instructions for AI assistants

Text-to-speech / voice-cloning studio on Gemini TTS. Express server (`server.ts`) + React/Vite client,
Firebase Auth/Firestore/Storage, deployed to Cloud Run. The owner communicates in **Thai**; reply in Thai.

## Read first (do not read all docs — use the indexes)
- `docs/README.md` — master index of all documentation
- `docs/rules.md` — **do / don't rules. Binding.** Read before changing auth, money, IAM, secrets, deploy.
- `docs/manual/README.md` — system manual index; open only the system file you need
- `docs/backlog.md` — open work (BL-xxx IDs) and known issues
- Approved design: `docs/superpowers/specs/2026-12-14-voxcraft-public-launch-design.md`

## Hard rules (summary of docs/rules.md)
- Never commit or print secrets: `.env`, API keys, `BOT_API_KEY`, service-account JSON, tokens. Do not read `.env` unless the owner asks.
- Never hardcode real email addresses or personal data in code, tests or docs. Owners come from `OWNER_EMAILS`; tests use `@example.com`.
- Every Gemini call must go through the `/api` auth gate (or `/mcp` with key check). Never add an unauthenticated paid path.
- Never use client-writable data (e.g. Firestore `users/{uid}/meta/costLedger`) for money/credits.
- Never loosen `firestore.rules`, IAM to project-wide, or the deploy trust (deploys only from `main`) without the owner's OK.
- Never push to `main` directly — it deploys production. Work on a branch, open a PR, wait for CI.
- Never use `--legacy-peer-deps`, `--no-verify`, or force-push.
- Voice cloning always requires consent audio.

## Workflow
- Node ≥ 24.12, npm only (`package-lock.json`).
- `npm test` (node:test via tsx, files `src/**/*.test.ts`), `npm run lint` (tsc), `npm run build`, `npm run dev`.
- Write the failing test first, then the code. Run `npm test` and `npm run lint` before committing.
- Changing behavior of a system → update its file in `docs/manual/` and add a changelog entry
  (`CHANGELOG.md` row + `docs/changelog/YYYY-MM-DD-<topic>.md`) in the same change.
- New/closed work → update `docs/backlog.md`.
- New env var → `.env.example` + `docs/manual/configuration.md`. New secret → Secret Manager, `scripts/gcp-bootstrap.sh`, `--set-secrets` in `.github/workflows/deploy.yml`.
- Commit messages: conventional style (`feat:`, `fix:`, `docs:`, `chore:`, `build:`, `ci:`).

## Incidents
Follow `docs/runbook.md` (key leak, site down, quota, bad deploy, rollback).
