import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const root = process.cwd();
const serverJs = path.join(root, 'server.js');
const indexHtml = path.join(root, 'dist', 'index.html');
const built = fs.existsSync(serverJs) && fs.existsSync(indexHtml);

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

test(
  'production server serves health and SPA',
  { skip: built ? false : 'run `npm run build` first (server.js or dist/index.html missing)', timeout: 60_000 },
  async () => {
    const port = await freePort();
    const child = spawn(process.execPath, ['server.js'], {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(port),
        ALLOW_MEMORY_CREDIT_STORE: 'true',
        LEGAL_CONTACT_EMAIL: 'legal-contact@example.com',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('server did not start')), 30_000);
        child.stdout.on('data', (chunk: Buffer) => {
          if (chunk.toString().includes('listening on')) {
            clearTimeout(timer);
            resolve();
          }
        });
        child.on('exit', (code) => reject(new Error(`server exited early with code ${code}`)));
      });

      const health = await fetch(`http://localhost:${port}/api/health`);
      assert.equal(health.status, 200);
      const healthJson = await health.json();
      assert.equal(healthJson.ok, true);
      assert.equal(healthJson.authRequired, true);
      assert.equal(healthJson.mcpPath, '/mcp');
      assert.equal(healthJson.legalContactEmail, 'legal-contact@example.com');

      const spa = await fetch(`http://localhost:${port}/some/client/route`);
      assert.equal(spa.status, 200);
      assert.match(spa.headers.get('content-type') ?? '', /text\/html/);
    } finally {
      child.kill();
    }
  },
);
