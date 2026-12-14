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
