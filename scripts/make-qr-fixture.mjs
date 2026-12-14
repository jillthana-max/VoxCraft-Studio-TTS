// Generates the fake slip QR fixtures used by src/server/slipQr.test.ts.
// Run once: node scripts/make-qr-fixture.mjs  (content is fake, not a real transaction)
import fs from 'node:fs';
import QRCode from 'qrcode';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';

export const FIXTURE_TEXT = '0041000600000101030040220TESTREF000000001';
const outDir = new URL('../src/server/__fixtures__/', import.meta.url);

const png = await QRCode.toBuffer(FIXTURE_TEXT, { type: 'png', width: 360, margin: 4 });
fs.writeFileSync(new URL('qr-sample.png', outDir), png);

const decoded = PNG.sync.read(png);
const jpg = jpeg.encode({ data: decoded.data, width: decoded.width, height: decoded.height }, 90);
fs.writeFileSync(new URL('qr-sample.jpg', outDir), jpg.data);
console.log('fixtures written');
