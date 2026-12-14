import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { expressErrorHandler, installProcessGuards } from './processGuards.ts';

function fakeProcess() {
  const proc = new EventEmitter() as EventEmitter & { exitCodes: number[]; exit: (code?: number) => void };
  proc.exitCodes = [];
  proc.exit = (code?: number) => {
    proc.exitCodes.push(code ?? 0);
  };
  return proc;
}

test('unhandledRejection is logged and does not exit', () => {
  const proc = fakeProcess();
  const logged: unknown[] = [];
  installProcessGuards(proc as unknown as NodeJS.Process, (_msg, err) => logged.push(err));
  const err = new Error('NO_ADC');
  proc.emit('unhandledRejection', err, Promise.resolve());
  assert.deepEqual(logged, [err]);
  assert.deepEqual(proc.exitCodes, []);
});

test('uncaughtException exits with code 1', () => {
  const proc = fakeProcess();
  installProcessGuards(proc as unknown as NodeJS.Process, () => {});
  proc.emit('uncaughtException', new Error('boom'));
  assert.deepEqual(proc.exitCodes, [1]);
});

test('expressErrorHandler hides error details', () => {
  let statusCode = 0;
  let body: unknown;
  const res = {
    headersSent: false,
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  };
  const origError = console.error;
  console.error = () => {};
  try {
    expressErrorHandler(new Error('secret stack detail'), {} as never, res as never, () => {});
  } finally {
    console.error = origError;
  }
  assert.equal(statusCode, 500);
  assert.deepEqual(body, { error: 'Internal server error' });
});

function captureResponse() {
  const out: { status: number; body: unknown } = { status: 0, body: undefined };
  const res = {
    headersSent: false,
    status(code: number) {
      out.status = code;
      return this;
    },
    json(payload: unknown) {
      out.body = payload;
      return this;
    },
  };
  return { res, out };
}

function runHandler(err: unknown) {
  const { res, out } = captureResponse();
  const origError = console.error;
  const origWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  try {
    expressErrorHandler(err, {} as never, res as never, () => {});
  } finally {
    console.error = origError;
    console.warn = origWarn;
  }
  return out;
}

test('expressErrorHandler keeps 400 for malformed JSON bodies', () => {
  const err = Object.assign(new SyntaxError('Unexpected token } in JSON'), {
    status: 400,
    statusCode: 400,
    expose: true,
    type: 'entity.parse.failed',
  });
  const out = runHandler(err);
  assert.equal(out.status, 400);
  assert.deepEqual(out.body, { error: 'Invalid request body.' });
});

test('expressErrorHandler keeps 413 for oversized bodies', () => {
  const err = Object.assign(new Error('request entity too large'), {
    status: 413,
    statusCode: 413,
    expose: true,
    type: 'entity.too.large',
  });
  const out = runHandler(err);
  assert.equal(out.status, 413);
  assert.deepEqual(out.body, { error: 'Request body is too large.' });
});

test('expressErrorHandler treats 5xx statuses as internal errors', () => {
  const out = runHandler(Object.assign(new Error('db down'), { status: 503 }));
  assert.equal(out.status, 500);
  assert.deepEqual(out.body, { error: 'Internal server error' });
});

test('expressErrorHandler delegates when headers were already sent', () => {
  let delegated: unknown;
  const res = { headersSent: true, status: () => assert.fail('must not set status'), json: () => assert.fail('must not write') };
  const err = new Error('late');
  const origError = console.error;
  console.error = () => {};
  try {
    expressErrorHandler(err, {} as never, res as never, (e?: unknown) => {
      delegated = e;
    });
  } finally {
    console.error = origError;
  }
  assert.equal(delegated, err);
});

test('asyncRoute forwards a rejected handler to next() so the error handler answers', async () => {
  const { asyncRoute } = await import('./processGuards.ts');
  const boom = new Error('firestore down');
  let forwarded: unknown;
  const handler = asyncRoute(async () => {
    throw boom;
  });
  await handler({} as never, {} as never, (e?: unknown) => {
    forwarded = e;
  });
  assert.equal(forwarded, boom);
});
