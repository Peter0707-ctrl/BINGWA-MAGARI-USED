import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TEST_PORT = 4289;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

let tmpDir = '';
let serverProc = null;

function waitForServerReady(proc) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server failed to start within 6s')), 6000);
    proc.stdout.on('data', (chunk) => {
      if (String(chunk).includes('running at')) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.stderr.on('data', (chunk) => {
      const msg = String(chunk);
      if (msg.includes('EADDRINUSE')) {
        clearTimeout(timer);
        reject(new Error(msg));
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited prematurely with code ${code}`));
    });
  });
}

describe('Bingwa Production Server Security & Integrity Suite', () => {
  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingwa-sec-test-'));
    const dataDir = path.join(tmpDir, 'data');
    const backupDir = path.join(tmpDir, 'backups');
    serverProc = spawn(process.execPath, ['server/index.mjs'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(TEST_PORT),
        HOST: '127.0.0.1',
        BINGWA_DATA_DIR: dataDir,
        BINGWA_BACKUP_DIR: backupDir,
        BINGWA_SESSION_SECRET: 'test-session-secret-with-at-least-32-characters-001',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForServerReady(serverProc);
  });

  after(() => {
    if (serverProc && !serverProc.killed) {
      serverProc.kill();
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns strict security headers and no-cache headers on PWA shell & API', async () => {
    const healthRes = await fetch(`${BASE_URL}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok((healthRes.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'"));
    assert.ok((healthRes.headers.get('permissions-policy') || '').includes('geolocation=(self)'));

    const swRes = await fetch(`${BASE_URL}/sw.js`);
    assert.equal(swRes.status, 200);
    assert.equal(swRes.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');

    const missingAssetRes = await fetch(`${BASE_URL}/assets/nonexistent-chunk.js`);
    assert.equal(missingAssetRes.status, 404);
  });

  it('rejects unauthenticated access to /api/state and /api/backup with 401', async () => {
    const getState = await fetch(`${BASE_URL}/api/state`);
    assert.equal(getState.status, 401);

    const putState = await fetch(`${BASE_URL}/api/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { staff: [], roles: [] } }),
    });
    assert.equal(putState.status, 401);

    const backup = await fetch(`${BASE_URL}/api/backup`, { method: 'POST' });
    assert.equal(backup.status, 401);
  });

  it('completes one-time initial Director setup, rejects weak passwords, and blocks re-setup (409)', async () => {
    const statusBefore = await (await fetch(`${BASE_URL}/api/auth/status`)).json();
    assert.equal(statusBefore.initialized, false);

    // Reject weak password
    const weakRes = await fetch(`${BASE_URL}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        directorPassword: '1234',
        state: {
          roles: [{ id: 'role-boss', name: 'Director', department: 'Exec', description: '', permissions: [] }],
          offices: [{ id: 'office-1', name: 'Main Yard', address: 'Dar', lat: -6.8, lng: 39.2, radiusMeters: 50, dailyCheckInCode: 'TEST', allowAuthorizedPcTerminal: true }],
          staff: [{ id: 'staff-dir-1', fullName: 'Test Director', username: 'director', roleId: 'role-boss', officeId: 'office-1', phone: '+255712000001', email: 'director@company.co.tz', isPrimaryDirector: true, status: 'Active', joinedDate: '2026-12-08' }],
        },
      }),
    });
    assert.equal(weakRes.status, 400);

    // Succeed with strong password
    const setupRes = await fetch(`${BASE_URL}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        directorPassword: 'StrongPassword2026!',
        state: {
          roles: [{ id: 'role-boss', name: 'Director', department: 'Exec', description: '', permissions: [] }],
          offices: [{ id: 'office-1', name: 'Main Yard', address: 'Dar', lat: -6.8, lng: 39.2, radiusMeters: 50, dailyCheckInCode: 'TEST', allowAuthorizedPcTerminal: true }],
          staff: [{ id: 'staff-dir-1', fullName: 'Test Director', username: 'director', roleId: 'role-boss', officeId: 'office-1', phone: '+255712000001', email: 'director@company.co.tz', isPrimaryDirector: true, status: 'Active', joinedDate: '2026-12-08' }],
        },
      }),
    });
    assert.equal(setupRes.status, 201);
    const setupBody = await setupRes.json();
    assert.ok(setupBody.token);
    assert.equal(setupBody.userId, 'staff-dir-1');

    // Second setup attempt MUST be blocked with 409 Conflict
    const secondSetup = await fetch(`${BASE_URL}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ directorPassword: 'AnotherPassword2026!', state: { staff: [{ id: 'x' }] } }),
    });
    assert.equal(secondSetup.status, 409);

    // Verify GET /api/state strips passwordHash and pin completely over the wire
    const stateRes = await fetch(`${BASE_URL}/api/state`, {
      headers: { Authorization: `Bearer ${setupBody.token}` },
    });
    assert.equal(stateRes.status, 200);
    const stateJson = await stateRes.json();
    const returnedDirector = stateJson.state.data.staff[0];
    assert.equal(returnedDirector.hasPassword, true);
    assert.equal(returnedDirector.passwordHash, undefined);
    assert.equal(returnedDirector.pin, undefined);

    // Verify PUT /api/state preserves passwordHash on disk when client sends sanitized staff
    const putRes = await fetch(`${BASE_URL}/api/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${setupBody.token}`,
      },
      body: JSON.stringify({
        expectedRevision: 1,
        data: stateJson.state.data,
      }),
    });
    assert.equal(putRes.status, 200);

    // Verify stale expectedRevision triggers 409 Conflict
    const stalePut = await fetch(`${BASE_URL}/api/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${setupBody.token}`,
      },
      body: JSON.stringify({
        expectedRevision: 1,
        data: stateJson.state.data,
      }),
    });
    assert.equal(stalePut.status, 409);

    // Verify logout revokes token immediately
    const logoutRes = await fetch(`${BASE_URL}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${setupBody.token}` },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${BASE_URL}/api/state`, {
      headers: { Authorization: `Bearer ${setupBody.token}` },
    });
    assert.equal(afterLogout.status, 401);
  });

  it('authenticates via PBKDF2 and enforces brute-force lockout (429) after 5 failed attempts', async () => {
    // Valid login succeeds even after sanitized PUT sync
    const okLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'director@company.co.tz',
        password: 'StrongPassword2026!',
      }),
    });
    assert.equal(okLogin.status, 200);
    const okBody = await okLogin.json();
    assert.ok(okBody.token);

    // Trigger 5 consecutive failed logins
    for (let i = 0; i < 5; i += 1) {
      const bad = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: 'director@company.co.tz',
          password: `WrongPass${i}!`,
        }),
      });
      assert.equal(bad.status, 401);
    }

    // 6th attempt MUST be locked out with 429 Too Many Requests + Retry-After
    const locked = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'director@company.co.tz',
        password: 'StrongPassword2026!',
      }),
    });
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.headers.get('retry-after')) > 0);
  });
});
