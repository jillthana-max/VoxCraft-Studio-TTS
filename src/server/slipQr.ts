/**
 * Reads the QR code printed on a Thai bank transfer slip (spec §5.5). The raw QR text carries the
 * transaction reference; its whitespace-free sha256 is the duplicate-slip key.
 */
import { createHash } from 'node:crypto';
import jsQR from 'jsqr';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

/** Slips are phone screenshots/photos; anything larger is refused before decoding (decompression bombs). */
const MAX_MEGAPIXELS = 16;
/** The QR search runs on at most this many pixels so one upload cannot block the event loop. */
const QR_SCAN_PIXELS = 1_200_000;

export interface RawImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function tooLarge(width: number, height: number): boolean {
  return !(width > 0 && height > 0) || width * height > MAX_MEGAPIXELS * 1_000_000;
}

/** Width/height from the PNG IHDR chunk, read without decoding. */
export function pngSize(buf: Buffer): { width: number; height: number } | null {
  const sig = '89504e470d0a1a0a';
  if (buf.length < 24 || buf.subarray(0, 8).toString('hex') !== sig || buf.subarray(12, 16).toString('ascii') !== 'IHDR') {
    return null;
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

export function decodeImage(buf: Buffer, mime: string): RawImage {
  let width: number;
  let height: number;
  let data: Uint8Array;
  if (mime === 'image/jpeg') {
    // jpeg-js checks the frame size against maxResolutionInMP before allocating pixels
    const img = jpeg.decode(buf, { useTArray: true, maxResolutionInMP: MAX_MEGAPIXELS, maxMemoryUsageInMB: 128 });
    ({ width, height, data } = img);
  } else if (mime === 'image/png') {
    const size = pngSize(buf);
    if (!size) throw new Error('Not a PNG image.');
    if (tooLarge(size.width, size.height)) throw new Error('Slip image is too large.');
    const img = PNG.sync.read(buf);
    ({ width, height } = img);
    data = img.data;
  } else {
    throw new Error('Only JPEG and PNG slips are accepted.');
  }
  if (tooLarge(width, height)) throw new Error('Slip image is too large.');
  return { width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, width * height * 4) };
}

/** Box-average downscale by an integer factor so the image has at most `maxPixels` pixels. */
export function fitForQr(img: RawImage, maxPixels = QR_SCAN_PIXELS): RawImage {
  const k = Math.ceil(Math.sqrt((img.width * img.height) / maxPixels));
  if (k <= 1) return img;
  const w = Math.floor(img.width / k);
  const h = Math.floor(img.height / k);
  const out = new Uint8ClampedArray(w * h * 4);
  const area = k * k;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < k; dy++) {
        let src = ((y * k + dy) * img.width + x * k) * 4;
        for (let dx = 0; dx < k; dx++, src += 4) {
          r += img.data[src];
          g += img.data[src + 1];
          b += img.data[src + 2];
        }
      }
      const dst = (y * w + x) * 4;
      out[dst] = r / area;
      out[dst + 1] = g / area;
      out[dst + 2] = b / area;
      out[dst + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/** QR text, or null when no QR could be read. Throws only for unsupported, broken or oversized images. */
export function readSlipQr(buf: Buffer, mime: string): string | null {
  const img = fitForQr(decodeImage(buf, mime));
  return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data?.trim() || null;
}

export function slipRefKey(qrText: string): string {
  return createHash('sha256').update(qrText.replace(/\s+/g, ''), 'utf8').digest('hex');
}
