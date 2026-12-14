import path from 'node:path';

export interface FirebaseServerConfig {
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket: string;
}

const PLACEHOLDERS = new Set(['remixed-project-id', 'remixed-firestore-database-id']);

function clean(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return PLACEHOLDERS.has(trimmed) ? '' : trimmed;
}

/**
 * Firebase settings for the server: FIREBASE_* env vars first, then
 * firebase-applet-config.json in the working directory.
 */
export function loadFirebaseServerConfig(
  env: NodeJS.ProcessEnv,
  readFile: (p: string) => string | null,
  cwd: string,
): FirebaseServerConfig {
  let file: Record<string, unknown> = {};
  const raw = readFile(path.join(cwd, 'firebase-applet-config.json'));
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') file = parsed;
    } catch {
      file = {};
    }
  }

  return {
    projectId: clean(env.FIREBASE_PROJECT_ID) || clean(file.projectId),
    firestoreDatabaseId: clean(env.FIREBASE_DATABASE_ID) || clean(file.firestoreDatabaseId),
    storageBucket: clean(env.FIREBASE_STORAGE_BUCKET) || clean(file.storageBucket),
  };
}
