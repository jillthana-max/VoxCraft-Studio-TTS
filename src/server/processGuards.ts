import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import { firestoreDailyQuotaInfo, isFirestoreDailyQuotaError } from './firestoreQuota.ts';

/**
 * Express 4 does not catch rejected async handlers: the request would hang. Wrap async
 * handlers so a rejection goes to next(err) and expressErrorHandler answers.
 */
export function asyncRoute(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

/**
 * Keep the server alive when a library leaks a rejected promise (e.g. google-gax
 * failing to find credentials), but exit on a truly uncaught exception so the
 * platform (Cloud Run) restarts a clean process.
 */
export function installProcessGuards(
  proc: NodeJS.Process,
  log: (msg: string, err: unknown) => void,
): void {
  proc.on('unhandledRejection', (reason) => {
    log('[process] Unhandled promise rejection (server kept running):', reason);
  });
  proc.on('uncaughtException', (err) => {
    log('[process] Uncaught exception, exiting:', err);
    proc.exit(1);
  });
}

function clientErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const { status, statusCode } = err as { status?: unknown; statusCode?: unknown };
  const code = typeof status === 'number' ? status : typeof statusCode === 'number' ? statusCode : NaN;
  return code >= 400 && code < 500 ? code : null;
}

export const expressErrorHandler: ErrorRequestHandler = (err, req, res, next) => {
  const clientStatus = clientErrorStatus(err);
  if (clientStatus !== null) {
    // Client mistakes (e.g. malformed JSON → 400, oversized body → 413) keep their status.
    console.warn(`[http] Client error ${clientStatus}:`, err instanceof Error ? err.message : err);
  } else {
    console.error('[http] Unhandled route error:', err);
  }
  if (res.headersSent) {
    next(err);
    return;
  }
  if (isFirestoreDailyQuotaError(err)) {
    const { status, code, message, retryAfterSec } = firestoreDailyQuotaInfo();
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(status).json(
      req.path === '/mcp'
        ? { jsonrpc: '2.0', id: null, error: { code: -32000, message, data: { code, retryAfterSec } } }
        : { code, error: message },
    );
    return;
  }
  if (clientStatus === 413) {
    res.status(413).json({ error: 'Request body is too large.' });
  } else if (clientStatus !== null) {
    res.status(clientStatus).json({ error: 'Invalid request body.' });
  } else {
    res.status(500).json({ error: 'Internal server error' });
  }
};
