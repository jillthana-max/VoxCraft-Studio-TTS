import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PNG } from 'pngjs';
import { decodeImage, readSlipQr, slipRefKey } from './slipQr.ts';

const FIXTURE_TEXT = '0041000600000101030040220TESTREF000000001';
const fixture = (name: string) => fs.readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url));

test('reads QR from png fixture', () => {
  assert.equal(readSlipQr(fixture('qr-sample.png'), 'image/png'), FIXTURE_TEXT);
});

test('reads QR from jpg fixture', () => {
  assert.equal(readSlipQr(fixture('qr-sample.jpg'), 'image/jpeg'), FIXTURE_TEXT);
});

test('returns null for an image without QR', () => {
  const png = new PNG({ width: 64, height: 64 });
  png.data.fill(255);
  assert.equal(readSlipQr(PNG.sync.write(png), 'image/png'), null);
});

test('rejects gif mime', () => {
  assert.throws(() => decodeImage(Buffer.from('GIF89a'), 'image/gif'), /Only JPEG and PNG/);
});

test('rejects broken image data', () => {
  assert.throws(() => decodeImage(Buffer.from('not an image'), 'image/png'));
});

test('slipRefKey ignores whitespace', () => {
  assert.equal(slipRefKey(' ABC 123\n'), slipRefKey('ABC123'));
  assert.match(slipRefKey('ABC123'), /^[0-9a-f]{64}$/);
  assert.notEqual(slipRefKey('ABC123'), slipRefKey('ABC124'));
});
