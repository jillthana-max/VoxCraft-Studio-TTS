import type { ErrorRequestHandler } from 'express';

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

export const expressErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  console.error('[http] Unhandled route error:', err);
  if (res.headersSent) {
    next(err);
    return;
  }
  res.status(500).json({ error: 'Internal server error' });
};
