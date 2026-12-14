/**
 * Reads the QR code printed on a Thai bank transfer slip (spec §5.5). The raw QR text carries the
 * transaction reference; its whitespace-free sha256 is the duplicate-slip key.
 */
import { createHash } from 'node:crypto';
import jsQR from 'jsqr';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

const MAX_MEGAPIXELS = 25;

export interface RawImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export function decodeImage(buf: Buffer, mime: string): RawImage {
  let width: number;
  let height: number;
  let data: Uint8Array;
  if (mime === 'image/jpeg') {
    const img = jpeg.decode(buf, { useTArray: true, maxResolutionInMP: MAX_MEGAPIXELS, maxMemoryUsageInMB: 512 });
    ({ width, height, data } = img);
  } else if (mime === 'image/png') {
    const img = PNG.sync.read(buf);
    ({ width, height } = img);
    data = img.data;
  } else {
    throw new Error('Only JPEG and PNG slips are accepted.');
  }
  if (width * height > MAX_MEGAPIXELS * 1_000_000) throw new Error('Slip image is too large.');
  return { width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, width * height * 4) };
}

function halfSize(img: RawImage): RawImage {
  const w = Math.max(1, Math.floor(img.width / 2));
  const h = Math.max(1, Math.floor(img.height / 2));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const src = (y * 2 * img.width + x * 2) * 4;
      const dst = (y * w + x) * 4;
      out[dst] = img.data[src];
      out[dst + 1] = img.data[src + 1];
      out[dst + 2] = img.data[src + 2];
      out[dst + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/** QR text, or null when no QR could be read. Throws only for unsupported or broken images. */
export function readSlipQr(buf: Buffer, mime: string): string | null {
  const img = decodeImage(buf, mime);
  const tryRead = (i: RawImage) => jsQR(i.data, i.width, i.height, { inversionAttempts: 'attemptBoth' })?.data?.trim() || null;
  return tryRead(img) ?? (img.width > 400 ? tryRead(halfSize(img)) : null);
}

export function slipRefKey(qrText: string): string {
  return createHash('sha256').update(qrText.replace(/\s+/g, ''), 'utf8').digest('hex');
}
