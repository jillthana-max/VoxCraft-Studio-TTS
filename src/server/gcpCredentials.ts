import path from 'node:path';

/**
 * Whether Google Application Default Credentials are available to firebase-admin.
 * Pure: all I/O is injected so it can be unit-tested.
 */
export function hasGoogleCredentials(
  env: NodeJS.ProcessEnv,
  fileExists: (p: string) => boolean,
  homeDir: string,
  platform: NodeJS.Platform,
): boolean {
  const keyFile = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (keyFile && fileExists(keyFile)) return true;

  // Cloud Run / Cloud Functions provide credentials through the metadata server.
  if (env.K_SERVICE) return true;

  const configDir =
    platform === 'win32'
      ? env.APPDATA
        ? path.join(env.APPDATA, 'gcloud')
        : ''
      : path.join(homeDir, '.config', 'gcloud');
  if (!configDir) return false;
  return fileExists(path.join(configDir, 'application_default_credentials.json'));
}
