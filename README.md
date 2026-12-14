# VoxCraft Studio

Text-to-speech and voice-cloning studio built on Gemini TTS: multi-voice generation, emotion presets,
two-speaker dialogue, transcription, voice design/cloning, history with download, and an OpenBot MCP
endpoint (`/mcp`) for bots.

Stack: React + Vite (client), Express (`server.ts`), Firebase Auth / Firestore / Storage, Gemini API.

## Run locally

Requires **Node 24.12+**.

```powershell
npm ci
copy .env.example .env   # then fill in the values below
npm run dev
```

Open `http://localhost:<PORT>` (default 3000) and sign in with Google.
`localhost` must be listed in Firebase → Authentication → Settings → Authorized domains.

### `.env`

| Key | Required | Meaning |
|---|---|---|
| `GEMINI_API_KEY` | yes | Gemini API key |
| `OWNER_EMAILS` | yes | Owner Google email(s), comma-separated. Empty = nobody can sign in |
| `ALLOWED_EMAILS` | no | Extra Google emails allowed in |
| `BOT_API_KEY` | no | 16+ char key for bots / MCP; empty disables bot access |
| `PORT` | no | Server port (default 3000) |
| `APP_URL` | no | Public URL of the app (used in logs and links) |
| `FIREBASE_PROJECT_ID`, `FIREBASE_DATABASE_ID`, `FIREBASE_STORAGE_BUCKET` | no | Override `firebase-applet-config.json` |

Without Google Cloud credentials the bot history archive is kept in memory; see
[docs/deploy.md#local-credentials](docs/deploy.md#local-credentials).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with Vite hot reload |
| `npm test` | Unit tests (`node:test` via tsx) |
| `npm run lint` | Type check |
| `npm run build` | Client to `dist/`, server to `server.js` |
| `npm start` | Run the production build |

## Documentation

Start at [docs/README.md](docs/README.md) — index of the manual, changelog, rules (do / don't) and backlog.

## Deploy

Pushes to `main` deploy to Cloud Run automatically. One-time setup and operations:
[docs/deploy.md](docs/deploy.md).
