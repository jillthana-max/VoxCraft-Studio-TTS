import type { RequestHandler } from 'express';

const LARGE_BODY_PATHS = new Set(['/api/tts/transcribe', '/api/voices/replicate']);

/** JSON body size limit: large only where audio files are uploaded. */
export function bodyLimitFor(path: string): '1mb' | '35mb' {
  return LARGE_BODY_PATHS.has(path) ? '35mb' : '1mb';
}

// Report-only for now (backlog: enforce once no violations are reported), so the
// Firebase sign-in popup and Google services cannot break.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com",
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
