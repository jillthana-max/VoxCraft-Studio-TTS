import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { hasGoogleCredentials } from './gcpCredentials.ts';

const none = () => false;

test('true when GOOGLE_APPLICATION_CREDENTIALS points to an existing file', () => {
  const keyPath = 'C:/keys/sa.json';
  const exists = (p: string) => p === keyPath;
  assert.equal(hasGoogleCredentials({ GOOGLE_APPLICATION_CREDENTIALS: keyPath }, exists, '/home/u', 'linux'), true);
});

test('false when GOOGLE_APPLICATION_CREDENTIALS points to a missing file and nothing else is available', () => {
  assert.equal(
    hasGoogleCredentials({ GOOGLE_APPLICATION_CREDENTIALS: 'C:/keys/missing.json' }, none, '/home/u', 'linux'),
    false,
  );
});

test('true on Cloud Run (K_SERVICE set)', () => {
  assert.equal(hasGoogleCredentials({ K_SERVICE: 'voxcraft-studio' }, none, '/home/u', 'linux'), true);
});

test('true when gcloud ADC file exists (win32 uses APPDATA)', () => {
  const appData = 'C:\\Users\\u\\AppData\\Roaming';
  const adc = path.join(appData, 'gcloud', 'application_default_credentials.json');
  const exists = (p: string) => p === adc;
  assert.equal(hasGoogleCredentials({ APPDATA: appData }, exists, 'C:\\Users\\u', 'win32'), true);
});

test('true when gcloud ADC file exists (linux uses ~/.config)', () => {
  const adc = path.join('/home/u', '.config', 'gcloud', 'application_default_credentials.json');
  const exists = (p: string) => p === adc;
  assert.equal(hasGoogleCredentials({}, exists, '/home/u', 'linux'), true);
});

test('false for empty env with no files', () => {
  assert.equal(hasGoogleCredentials({}, none, '/home/u', 'linux'), false);
  assert.equal(hasGoogleCredentials({}, none, 'C:\\Users\\u', 'win32'), false);
});
