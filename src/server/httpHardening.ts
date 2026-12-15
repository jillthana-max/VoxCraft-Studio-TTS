import type { RequestHandler } from 'express';

const LARGE_BODY_PATHS = new Set(['/api/tts/transcribe', '/api/voices/replicate']);

const SLIP_UPLOAD_PATH = '/api/credits/slips';

/** JSON body size limit: large only where audio files or slip images are uploaded. */
export function bodyLimitFor(path: string): '1mb' | '12mb' | '35mb' {
  if (LARGE_BODY_PATHS.has(path)) return '35mb';
  return path === SLIP_UPLOAD_PATH ? '12mb' : '1mb';
}

/** True for routes whose JSON body parser (> 1 MB) must only run after authentication. */
export function isLargeBodyPath(path: string): boolean {
  return bodyLimitFor(path) !== '1mb';
}

// Report-only for now (BL-062: enforce after verifying Firebase sign-in popup and Google services
// produce zero violations in production). Built dist/index.html uses only external module/SW scripts,
// so 'unsafe-inline' is removed from script-src (SEC-012).
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://apis.google.com https://www.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data: https://firebasestorage.googleapis.com",
  "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com wss://*.firebaseio.com",
  'frame-src https://*.firebaseapp.com https://accounts.google.com',
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy-Report-Only', CSP);
  next();
};
