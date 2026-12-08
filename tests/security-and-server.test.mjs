import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TEST_PORT = 4289;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

let tmpDir = '';
let dataDir = '';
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
    dataDir = path.join(tmpDir, 'data');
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

  it('returns strict security headers, no-index tags, robots.txt, and no-cache headers', async () => {
    const healthRes = await fetch(`${BASE_URL}/api/health`, {
      headers: { 'X-Forwarded-For': '10.10.0.1' },
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(healthRes.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    assert.ok((healthRes.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'"));
    assert.ok((healthRes.headers.get('permissions-policy') || '').includes('geolocation=(self)'));

    const swRes = await fetch(`${BASE_URL}/sw.js`, {
      headers: { 'X-Forwarded-For': '10.10.0.1' },
    });
    assert.equal(swRes.status, 200);
    assert.equal(swRes.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');

    const robotsRes = await fetch(`${BASE_URL}/robots.txt`, {
      headers: { 'X-Forwarded-For': '10.10.0.1' },
    });
    assert.equal(robotsRes.status, 200);
    const robotsText = await robotsRes.text();
    assert.ok(robotsText.includes('Disallow: /'));

    const missingAssetRes = await fetch(`${BASE_URL}/assets/nonexistent-chunk.js`, {
      headers: { 'X-Forwarded-For': '10.10.0.1' },
    });
    assert.equal(missingAssetRes.status, 404);
  });

  it('rejects unauthenticated access to /api/state and /api/backup with 401', async () => {
    const getState = await fetch(`${BASE_URL}/api/state`, {
      headers: { 'X-Forwarded-For': '10.10.0.2' },
    });
    assert.equal(getState.status, 401);

    const putState = await fetch(`${BASE_URL}/api/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.2' },
      body: JSON.stringify({ data: { staff: [], roles: [] } }),
    });
    assert.equal(putState.status, 401);

    const backup = await fetch(`${BASE_URL}/api/backup`, {
      method: 'POST',
      headers: { 'X-Forwarded-For': '10.10.0.2' },
    });
    assert.equal(backup.status, 401);
  });

  it('blocks malicious scanner User-Agents (403) and auto-bans IPs probing exploit paths', async () => {
    const scannerRes = await fetch(`${BASE_URL}/api/health`, {
      headers: {
        'X-Forwarded-For': '10.10.0.3',
        'User-Agent': 'sqlmap/1.7.11#stable',
      },
    });
    assert.equal(scannerRes.status, 403);

    // 3 exploit probes from attacker IP should trigger automatic 60-min IP ban
    const attackerIp = '10.10.0.4';
    for (const probePath of ['/.env', '/.git/config', '/wp-login.php']) {
      const probeRes = await fetch(`${BASE_URL}${probePath}`, {
        headers: { 'X-Forwarded-For': attackerIp },
      });
      assert.equal(probeRes.status, 404);
    }

    const afterBan = await fetch(`${BASE_URL}/api/health`, {
      headers: { 'X-Forwarded-For': attackerIp },
    });
    assert.equal(afterBan.status, 403);
    assert.ok(Number(afterBan.headers.get('retry-after')) > 0);
  });

  it('completes one-time initial Director setup, rejects weak passwords, and blocks re-setup (409)', async () => {
    const statusBefore = await (
      await fetch(`${BASE_URL}/api/auth/status`, { headers: { 'X-Forwarded-For': '10.10.0.5' } })
    ).json();
    assert.equal(statusBefore.initialized, false);

    // Reject weak password
    const weakRes = await fetch(`${BASE_URL}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.5' },
      body: JSON.stringify({
        directorPassword: '1234',
        state: {
          roles: [
            { id: 'role-boss', name: 'Director', department: 'Exec', description: '', permissions: ['view_cost_profit', 'manage_staff_access', 'manage_office_settings'] },
          ],
          offices: [{ id: 'office-1', name: 'Main Yard', address: 'Dar', lat: -6.8, lng: 39.2, radiusMeters: 50, dailyCheckInCode: 'TEST', allowAuthorizedPcTerminal: true }],
          staff: [{ id: 'staff-dir-1', fullName: 'Test Director', username: 'director', roleId: 'role-boss', officeId: 'office-1', phone: '+255712000001', email: 'director@company.co.tz', isPrimaryDirector: true, status: 'Active', joinedDate: '2026-12-08' }],
        },
      }),
    });
    assert.equal(weakRes.status, 400);

    // Succeed with strong password
    const setupRes = await fetch(`${BASE_URL}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '10.10.0.5',
        'X-Device-Fingerprint': 'director_pc_fp_001',
      },
      body: JSON.stringify({
        directorPassword: 'StrongPassword2026!',
        state: {
          roles: [
            { id: 'role-boss', name: 'Director', department: 'Exec', description: '', permissions: ['view_cost_profit', 'manage_staff_access', 'manage_office_settings'] },
            { id: 'role-sales', name: 'Sales Agent', department: 'Sales', description: '', permissions: ['view_dashboard', 'manage_sales'] },
          ],
          offices: [{ id: 'office-1', name: 'Main Yard', address: 'Dar', lat: -6.8, lng: 39.2, radiusMeters: 50, dailyCheckInCode: 'TEST', allowAuthorizedPcTerminal: true }],
          staff: [
            { id: 'staff-dir-1', fullName: 'Test Director', username: 'director', roleId: 'role-boss', officeId: 'office-1', phone: '+255712000001', email: 'director@company.co.tz', isPrimaryDirector: true, status: 'Active', joinedDate: '2026-12-08' },
            { id: 'staff-sales-1', fullName: 'Sales Agent One', username: 'sales1', roleId: 'role-sales', officeId: 'office-1', phone: '+255712000002', email: 'sales1@company.co.tz', pin: 'SalesPass2026!', status: 'Active', joinedDate: '2026-12-08' },
          ],
          vehicles: [
            { id: 'veh-1', make: 'Toyota', model: 'Harrier', year: 2018, plate: 'T 123 ABC', buyingPriceTzs: 25000000, sellingPriceTzs: 31000000, status: 'Available' },
          ],
          sales: [
            { id: 'sale-1', vehicleId: 'veh-1', amountTzs: 31000000, bossProfitTzs: 4500000, bossProfitNote: 'Net after broker' },
          ],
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
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.5' },
      body: JSON.stringify({ directorPassword: 'AnotherPassword2026!', state: { staff: [{ id: 'x' }] } }),
    });
    assert.equal(secondSetup.status, 409);

    // Verify GET /api/state strips passwordHash and pin completely over the wire
    const stateRes = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Authorization: `Bearer ${setupBody.token}`,
        'X-Forwarded-For': '10.10.0.5',
        'X-Device-Fingerprint': 'director_pc_fp_001',
      },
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
        'X-Forwarded-For': '10.10.0.5',
        'X-Device-Fingerprint': 'director_pc_fp_001',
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
        'X-Forwarded-For': '10.10.0.5',
        'X-Device-Fingerprint': 'director_pc_fp_001',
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
      headers: {
        Authorization: `Bearer ${setupBody.token}`,
        'X-Forwarded-For': '10.10.0.5',
        'X-Device-Fingerprint': 'director_pc_fp_001',
      },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Authorization: `Bearer ${setupBody.token}`,
        'X-Forwarded-For': '10.10.0.5',
        'X-Device-Fingerprint': 'director_pc_fp_001',
      },
    });
    assert.equal(afterLogout.status, 401);
  });

  it('binds session tokens to mobile-safe device fingerprints, survives IP changes, and revokes stolen tokens', async () => {
    const mobileFp = 'mobile_android_fp_9876543210';
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '41.59.10.10',
        'X-Device-Fingerprint': mobileFp,
        'X-Device-Label': 'Mobile (Android)',
      },
      body: JSON.stringify({
        identifier: 'director@company.co.tz',
        password: 'StrongPassword2026!',
      }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();
    assert.ok(token);

    // Simulate mobile phone switching from Wi-Fi IP to 4G IP with same mobile-safe fingerprint -> MUST succeed
    const afterNetworkSwitch = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': '197.186.44.88',
        'X-Device-Fingerprint': mobileFp,
      },
    });
    assert.equal(afterNetworkSwitch.status, 200);

    // Hacker steals token and replays it from a different device fingerprint -> 401 + token revoked
    const stolenReplay = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': '185.220.101.5',
        'X-Device-Fingerprint': 'attacker_laptop_fp_000000',
      },
    });
    assert.equal(stolenReplay.status, 401);

    // Original token is now permanently revoked even with original fingerprint
    const afterRevoke = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': '197.186.44.88',
        'X-Device-Fingerprint': mobileFp,
      },
    });
    assert.equal(afterRevoke.status, 401);

    // Re-login and verify stripping X-Device-Fingerprint header is also rejected (401)
    const login2 = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '41.59.10.11',
        'X-Device-Fingerprint': mobileFp,
      },
      body: JSON.stringify({
        identifier: 'director@company.co.tz',
        password: 'StrongPassword2026!',
      }),
    });
    const body2 = await login2.json();
    const missingFpReplay = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Authorization: `Bearer ${body2.token}`,
        'X-Forwarded-For': '41.59.10.11',
      },
    });
    assert.equal(missingFpReplay.status, 401);
  });

  it('enforces server-side RBAC field shielding and blocks DevTools privilege escalation on PUT /api/state', async () => {
    const salesFp = 'sales_phone_fp_555';
    const salesLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '10.10.0.6',
        'X-Device-Fingerprint': salesFp,
      },
      body: JSON.stringify({
        identifier: 'sales1',
        password: 'SalesPass2026!',
      }),
    });
    assert.equal(salesLogin.status, 200);
    const { token: salesToken } = await salesLogin.json();

    // GET /api/state MUST strip secret buyingPriceTzs and bossProfitTzs for Sales Agent
    const salesStateRes = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Authorization: `Bearer ${salesToken}`,
        'X-Forwarded-For': '10.10.0.6',
        'X-Device-Fingerprint': salesFp,
      },
    });
    assert.equal(salesStateRes.status, 200);
    const salesJson = await salesStateRes.json();
    assert.equal(salesJson.state.data.vehicles[0].buyingPriceTzs, 0);
    assert.equal(salesJson.state.data.sales[0].bossProfitTzs, undefined);

    // Malicious Sales Agent tries to tamper via DevTools: overwrite buying price, escalate own role to role-boss, and edit role permissions
    const tampered = structuredClone(salesJson.state.data);
    tampered.vehicles[0].buyingPriceTzs = 1;
    tampered.sales[0].bossProfitTzs = 0;
    tampered.staff[1].roleId = 'role-boss';
    tampered.roles[1].permissions.push('view_cost_profit');

    const tamperedPut = await fetch(`${BASE_URL}/api/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${salesToken}`,
        'X-Forwarded-For': '10.10.0.6',
        'X-Device-Fingerprint': salesFp,
      },
      body: JSON.stringify({ data: tampered }),
    });
    assert.equal(tamperedPut.status, 200);

    // Verify Director still sees intact buyingPriceTzs, bossProfitTzs, and unchanged roles/staff permissions
    const dirFp = 'director_verify_fp_777';
    const dirLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '10.10.0.7',
        'X-Device-Fingerprint': dirFp,
      },
      body: JSON.stringify({
        identifier: 'director',
        password: 'StrongPassword2026!',
      }),
    });
    const { token: dirToken } = await dirLogin.json();
    const dirStateRes = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Authorization: `Bearer ${dirToken}`,
        'X-Forwarded-For': '10.10.0.7',
        'X-Device-Fingerprint': dirFp,
      },
    });
    const dirJson = await dirStateRes.json();
    assert.equal(dirJson.state.data.vehicles[0].buyingPriceTzs, 25000000);
    assert.equal(dirJson.state.data.sales[0].bossProfitTzs, 4500000);
    assert.equal(dirJson.state.data.staff[1].roleId, 'role-sales');
    assert.equal(dirJson.state.data.roles[1].permissions.includes('view_cost_profit'), false);
  });

  it('catches automated bots via honeypot (403) and blocks cross-origin CSRF requests (403)', async () => {
    const botIp = '10.10.0.8';
    const botFp = 'bot_device_fp_001';
    const honeypotRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': botIp,
        'X-Device-Fingerprint': botFp,
      },
      body: JSON.stringify({
        identifier: 'director',
        password: 'StrongPassword2026!',
        website: 'https://spam-bot.example',
      }),
    });
    assert.equal(honeypotRes.status, 403);
    assert.ok(Number(honeypotRes.headers.get('retry-after')) > 0);

    // Bot is now immediately locked out on subsequent normal request
    const followUp = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': botIp,
        'X-Device-Fingerprint': botFp,
      },
      body: JSON.stringify({
        identifier: 'director',
        password: 'StrongPassword2026!',
      }),
    });
    assert.equal(followUp.status, 429);

    // Cross-origin CSRF attack rejected with 403
    const csrfRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil-phishing-site.example',
        'X-Forwarded-For': '10.10.0.9',
      },
      body: JSON.stringify({
        identifier: 'director',
        password: 'StrongPassword2026!',
      }),
    });
    assert.equal(csrfRes.status, 403);
  });

  it('enforces strict 4-attempt brute-force lockout (429 on 4th failure) and records immutable security audit log', async () => {
    const bruteIp = '10.10.0.10';
    const bruteFp = 'brute_device_fp_123';

    // Attempts 1, 2, 3 -> 401 Unauthorized
    for (let i = 1; i <= 3; i += 1) {
      const bad = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': bruteIp,
          'X-Device-Fingerprint': bruteFp,
        },
        body: JSON.stringify({
          identifier: 'director@company.co.tz',
          password: `WrongPass${i}!`,
        }),
      });
      assert.equal(bad.status, 401);
    }

    // 4th failed attempt MUST immediately lock the system with 429 + Retry-After
    const fourthBad = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': bruteIp,
        'X-Device-Fingerprint': bruteFp,
      },
      body: JSON.stringify({
        identifier: 'director@company.co.tz',
        password: 'WrongPass4!',
      }),
    });
    assert.equal(fourthBad.status, 429);
    assert.ok(Number(fourthBad.headers.get('retry-after')) > 0);

    // 5th attempt even with the CORRECT password MUST remain locked (429)
    const validWhileLocked = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': bruteIp,
        'X-Device-Fingerprint': bruteFp,
      },
      body: JSON.stringify({
        identifier: 'director@company.co.tz',
        password: 'StrongPassword2026!',
      }),
    });
    assert.equal(validWhileLocked.status, 429);

    // Verify immutable append-only security audit log was written on disk
    const auditFile = path.join(dataDir, 'security_audit.jsonl');
    assert.equal(fs.existsSync(auditFile), true);
    const auditText = fs.readFileSync(auditFile, 'utf8');
    assert.ok(auditText.includes('WORKSPACE_INITIALIZED'));
    assert.ok(auditText.includes('SCANNER_IP_BANNED'));
    assert.ok(auditText.includes('TOKEN_FINGERPRINT_MISMATCH'));
    assert.ok(auditText.includes('TOKEN_FINGERPRINT_MISSING'));
    assert.ok(auditText.includes('BOT_HONEYPOT_LOCKED'));
    assert.ok(auditText.includes('CSRF_ORIGIN_BLOCKED'));
    assert.ok(auditText.includes('LOGIN_LOCKED_4_FAILURES'));
  });
});
