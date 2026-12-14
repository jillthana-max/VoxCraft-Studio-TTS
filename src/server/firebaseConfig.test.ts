import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadFirebaseServerConfig } from './firebaseConfig.ts';

const cwd = '/app';
const cfgPath = path.join(cwd, 'firebase-applet-config.json');
const fileJson = JSON.stringify({
  projectId: 'file-project',
  firestoreDatabaseId: 'file-db',
  storageBucket: 'file-bucket',
});

test('env vars win over file', () => {
  const cfg = loadFirebaseServerConfig(
    { FIREBASE_PROJECT_ID: 'p1', FIREBASE_DATABASE_ID: 'd1', FIREBASE_STORAGE_BUCKET: 'b1' },
    () => fileJson,
    cwd,
  );
  assert.deepEqual(cfg, { projectId: 'p1', firestoreDatabaseId: 'd1', storageBucket: 'b1' });
});

test('reads firebase-applet-config.json from cwd', () => {
  const cfg = loadFirebaseServerConfig({}, (p) => (p === cfgPath ? fileJson : null), cwd);
  assert.deepEqual(cfg, { projectId: 'file-project', firestoreDatabaseId: 'file-db', storageBucket: 'file-bucket' });
});

test('ignores AI Studio placeholders', () => {
  const placeholder = JSON.stringify({
    projectId: 'remixed-project-id',
    firestoreDatabaseId: 'remixed-firestore-database-id',
    storageBucket: '',
  });
  const cfg = loadFirebaseServerConfig({}, () => placeholder, cwd);
  assert.deepEqual(cfg, { projectId: '', firestoreDatabaseId: '', storageBucket: '' });
});

test('missing file and no env gives all empty strings', () => {
  assert.deepEqual(loadFirebaseServerConfig({}, () => null, cwd), {
    projectId: '',
    firestoreDatabaseId: '',
    storageBucket: '',
  });
});

test('malformed JSON is treated as missing', () => {
  assert.deepEqual(loadFirebaseServerConfig({}, () => '{not json', cwd), {
    projectId: '',
    firestoreDatabaseId: '',
    storageBucket: '',
  });
});
