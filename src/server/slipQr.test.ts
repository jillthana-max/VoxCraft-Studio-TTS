import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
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

/** A PNG whose header claims a huge size; the body is junk — it must be refused before decoding. */
function pngWithHeader(width: number, height: number, bitDepth = 1, colorType = 0): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  const idat = zlib.deflateSync(Buffer.alloc(1000));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('rejects a PNG whose header declares more than the megapixel cap before decoding', () => {
  const started = Date.now();
  assert.throws(() => decodeImage(pngWithHeader(12000, 12000), 'image/png'), /too large/);
  assert.ok(Date.now() - started < 1000, 'must refuse from the header, without decoding');
});

test('a large noisy image is scanned quickly (downscaled before the QR search)', { timeout: 30_000 }, () => {
  const w = 3000;
  const h = 3000;
  const png = new PNG({ width: w, height: h });
  for (let i = 0; i < png.data.length; i += 4) {
    const v = Math.random() < 0.5 ? 0 : 255;
    png.data[i] = png.data[i + 1] = png.data[i + 2] = v;
    png.data[i + 3] = 255;
  }
  const buf = PNG.sync.write(png);
  const started = Date.now();
  readSlipQr(buf, 'image/png');
  assert.ok(Date.now() - started < 8000, `took ${Date.now() - started} ms`);
});
