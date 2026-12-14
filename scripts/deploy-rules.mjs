#!/usr/bin/env node
// Deploys firestore.rules and storage.rules through the Firebase Rules REST API,
// using the signed-in gcloud account (no firebase-tools needed).
//
//   node scripts/deploy-rules.mjs --dry-run                 # syntax check only
//   node scripts/deploy-rules.mjs                           # create rulesets + switch releases
//   node scripts/deploy-rules.mjs --ruleset-firestore <id> --ruleset-storage <id>   # rollback
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'firebase-applet-config.json'), 'utf8'));
const project = process.env.FIREBASE_PROJECT_ID || cfg.projectId;
const dbId = process.env.FIREBASE_DATABASE_ID || cfg.firestoreDatabaseId || '(default)';
const bucket = process.env.FIREBASE_STORAGE_BUCKET || cfg.storageBucket;
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const dryRun = args.includes('--dry-run');

function gcloudToken() {
  const candidates = ['gcloud'];
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin', 'gcloud.cmd'));
  }
  for (const bin of candidates) {
    try {
      const isCmd = bin.endsWith('.cmd'); // .cmd needs a shell on Windows; quote the path (it has spaces)
      return execFileSync(isCmd ? `"${bin}"` : bin, ['auth', 'print-access-token'], {
        encoding: 'utf8',
        shell: isCmd,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      // try next
    }
  }
  throw new Error('gcloud not found or not signed in (run: gcloud auth login)');
}

const token = gcloudToken();
const api = `https://firebaserules.googleapis.com/v1/projects/${project}`;
async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'x-goog-user-project': project,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status}: ${json.error?.message ?? ''}`);
  return json;
}

const targets = [
  { file: 'firestore.rules', release: `cloud.firestore/${dbId}`, rollback: flag('--ruleset-firestore') },
  { file: 'storage.rules', release: `firebase.storage/${bucket}`, rollback: flag('--ruleset-storage') },
];

for (const t of targets) {
  const content = fs.readFileSync(path.join(root, t.file), 'utf8');
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(content)) {
    throw new Error(`${t.file} contains an email address — rules must not hold personal data`);
  }
  const source = { files: [{ name: t.file, content }] };

  if (dryRun) {
    const result = await call('POST', `${api}:test`, { source });
    const issues = result.issues ?? [];
    console.log(`${t.file}: ${issues.length ? `${issues.length} issue(s)\n${JSON.stringify(issues, null, 2)}` : 'ok'}`);
    if (issues.some((i) => i.severity === 'ERROR')) process.exitCode = 1;
    continue;
  }

  const releaseName = `projects/${project}/releases/${t.release}`;
  const current = await call('GET', `https://firebaserules.googleapis.com/v1/${releaseName}`);
  console.log(`${t.file}: previous ruleset ${current.rulesetName?.split('/').pop()}`);

  const rulesetName = t.rollback
    ? `projects/${project}/rulesets/${t.rollback}`
    : (await call('POST', `${api}/rulesets`, { source })).name;
  await call('PATCH', `https://firebaserules.googleapis.com/v1/${releaseName}`, {
    release: { name: releaseName, rulesetName },
  });
  console.log(`${t.file}: release ${t.release} → ${rulesetName.split('/').pop()}`);
}
