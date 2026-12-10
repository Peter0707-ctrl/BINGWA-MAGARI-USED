import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decryptBackupPayload } from '../server/backup.mjs';
import { generateTotpCode } from '../server/totp.mjs';

const TEST_PORT = 4289;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const TEST_SESSION_SECRET = 'test-session-secret-with-at-least-32-characters-001';
const TEST_BACKUP_KEY = 'test-backup-aes256-gcm-encryption-key-002';

let tmpDir = '';
let dataDir = '';
let backupDir = '';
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
    backupDir = path.join(tmpDir, 'backups');
    serverProc = spawn(process.execPath, ['server/index.mjs'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(TEST_PORT),
        HOST: '127.0.0.1',
        DATABASE_URL: '',
        BINGWA_DATA_DIR: dataDir,
        BINGWA_BACKUP_DIR: backupDir,
        BINGWA_SESSION_SECRET: TEST_SESSION_SECRET,
        BINGWA_BACKUP_ENCRYPTION_KEY: TEST_BACKUP_KEY,
        BINGWA_OFFICE_IPS: '10.10.0.99',
        BINGWA_AUTO_BACKUP_HOURS: '0',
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
    const healthJson = await healthRes.json();
    assert.equal(healthJson.dbHealthy, true);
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

  it('rejects unauthenticated access to protected APIs with 401', async () => {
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

    const adminSec = await fetch(`${BASE_URL}/api/admin/security/status`, {
      headers: { 'X-Forwarded-For': '10.10.0.2' },
    });
    assert.equal(adminSec.status, 401);
  });

  it('blocks malicious scanner User-Agents (403) and auto-bans IPs probing exploit paths', async () => {
    const scannerRes = await fetch(`${BASE_URL}/api/health`, {
      headers: {
        'X-Forwarded-For': '10.10.0.3',
        'User-Agent': 'sqlmap/1.7.11#stable',
      },
    });
    assert.equal(scannerRes.status, 403);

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
            { id: 'role-boss', name: 'Director', department: 'Exec', description: '', permissions: ['view_cost_profit', 'manage_staff_access', 'manage_office_settings', 'view_all_staff_reports'] },
          ],
          offices: [{ id: 'office-1', name: 'Bingwa Magari Used', address: 'Bingwa Magari Used, Magomeni, Dar es Salaam', lat: -6.800694, lng: 39.251889, radiusMeters: 80, dailyCheckInCode: 'TEST', allowAuthorizedPcTerminal: true }],
          staff: [{ id: 'staff-dir-1', fullName: 'Test Director', username: 'director', roleId: 'role-boss', officeId: 'office-1', phone: '+255712000001', email: 'director@company.co.tz', isPrimaryDirector: true, status: 'Active', joinedDate: '2026-12-08' }],
        },
      }),
    });
    assert.equal(weakRes.status, 400);

    // Succeed with strong password and multi-role staff for RBAC/2FA tests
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
            { id: 'role-boss', name: 'Director', department: 'Exec', description: '', permissions: ['view_cost_profit', 'manage_staff_access', 'manage_office_settings', 'view_all_staff_reports'] },
            { id: 'role-sales', name: 'Sales Agent', department: 'Sales', description: '', permissions: ['view_dashboard', 'manage_sales'] },
            { id: 'role-accountant', name: 'Accountant', department: 'Finance', description: '', permissions: ['view_dashboard', 'view_cost_profit', 'view_all_staff_reports', 'manage_expenses'] },
          ],
          offices: [{ id: 'office-1', name: 'Bingwa Magari Used', address: 'Bingwa Magari Used, Magomeni, Dar es Salaam', lat: -6.800694, lng: 39.251889, radiusMeters: 80, dailyCheckInCode: 'TEST', allowAuthorizedPcTerminal: true }],
          staff: [
            { id: 'staff-dir-1', fullName: 'Test Director', username: 'director', roleId: 'role-boss', officeId: 'office-1', phone: '+255712000001', email: 'director@company.co.tz', isPrimaryDirector: true, status: 'Active', joinedDate: '2026-12-08' },
            { id: 'staff-sales-1', fullName: 'Sales Desk One', username: 'sales1', roleId: 'role-sales', officeId: 'office-1', phone: '+255712000002', email: 'sales1@company.co.tz', pin: 'SalesPass2026!', status: 'Active', joinedDate: '2026-12-08' },
            { id: 'staff-sales-2', fullName: 'Sales Desk Two', username: 'sales2', roleId: 'role-sales', officeId: 'office-1', phone: '+255712000003', email: 'sales2@company.co.tz', pin: 'SalesTwo2026!', status: 'Active', joinedDate: '2026-12-08' },
            { id: 'staff-acc-1', fullName: 'Finance Officer', username: 'accountant', roleId: 'role-accountant', officeId: 'office-1', phone: '+255712000004', email: 'finance@company.co.tz', pin: 'FinancePass2026!', status: 'Active', joinedDate: '2026-12-08' },
          ],
          vehicles: [
            { id: 'veh-1', make: 'Toyota', model: 'Harrier', year: 2018, plate: 'T 123 ABC', buyingPriceTzs: 25000000, sellingPriceTzs: 31000000, status: 'Available' },
          ],
          sales: [
            { id: 'sale-1', vehicleId: 'veh-1', salesAgentId: 'staff-sales-1', amountTzs: 31000000, approvalStatus: 'Pending Approval', payments: [{ id: 'pay-1', amountTzs: 10000000, date: '2026-12-08', method: 'Bank Transfer' }], bossProfitTzs: 4500000, bossProfitNote: 'Net after broker' },
            { id: 'sale-2', vehicleId: 'veh-1', salesAgentId: 'staff-sales-2', amountTzs: 32000000, approvalStatus: 'Approved', payments: [], bossProfitTzs: 5200000, bossProfitNote: 'Desk 2 confidential' },
          ],
          dealFiles: [
            { id: 'deal-1', assignedSalesStaffId: 'staff-sales-1', clientName: 'Desk One Client', clientPhone: '+255700111111', stage: 'At Sales Desk' },
            { id: 'deal-2', assignedSalesStaffId: 'staff-sales-2', clientName: 'Desk Two Private Client', clientPhone: '+255700222222', stage: 'At Sales Desk' },
          ],
          leads: [
            { id: 'lead-1', assignedStaffId: 'staff-sales-1', clientName: 'Lead One', clientPhone: '+255700333333' },
            { id: 'lead-2', assignedStaffId: 'staff-sales-2', clientName: 'Lead Two Secret', clientPhone: '+255700444444' },
          ],
          attendance: [
            { id: 'att-1', staffId: 'staff-sales-1', date: '2026-12-08', status: 'Present' },
            { id: 'att-2', staffId: 'staff-sales-2', date: '2026-12-08', status: 'Late' },
          ],
          expenses: [
            { id: 'exp-1', category: 'Fuel', description: 'Yard generator', amountTzs: 120000 },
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

    // Simulate mobile switching Wi-Fi -> 4G IP with same mobile-safe fingerprint -> MUST succeed
    const afterNetworkSwitch = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': '197.186.44.88',
        'X-Device-Fingerprint': mobileFp,
      },
    });
    assert.equal(afterNetworkSwitch.status, 200);

    // Hacker steals token and replays it from another device fingerprint -> 401 + token revoked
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

    // Stripping X-Device-Fingerprint header is also rejected (401)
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

  it('enforces server-side row-level isolation, safe hidden-row merge, cost shielding, and blocks DevTools privilege escalation', async () => {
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

    // GET /api/state MUST strip secret costs AND isolate Sales Desk 2's private rows completely over the wire
    const salesStateRes = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Authorization: `Bearer ${salesToken}`,
        'X-Forwarded-For': '10.10.0.6',
        'X-Device-Fingerprint': salesFp,
      },
    });
    assert.equal(salesStateRes.status, 200);
    const salesJson = await salesStateRes.json();
    const sData = salesJson.state.data;
    assert.equal(sData.vehicles[0].buyingPriceTzs, 0);
    assert.equal(sData.sales.length, 1);
    assert.equal(sData.sales[0].id, 'sale-1');
    assert.equal(sData.sales[0].bossProfitTzs, undefined);
    assert.equal(sData.dealFiles.length, 1);
    assert.equal(sData.dealFiles[0].id, 'deal-1');
    assert.equal(sData.leads.length, 1);
    assert.equal(sData.leads[0].id, 'lead-1');
    assert.equal(sData.attendance.length, 1);
    assert.equal(sData.attendance[0].staffId, 'staff-sales-1');
    assert.equal(sData.expenses.length, 0);

    // Malicious Sales Agent tampers via DevTools: overwrites cost, escalates own role to role-boss, edits roles,
    // tries to self-approve their sale, deletes recorded Lipa Polepole payment, marks deal Completed, and forges attendance!
    const tampered = structuredClone(sData);
    tampered.vehicles[0].buyingPriceTzs = 1;
    tampered.sales[0].bossProfitTzs = 0;
    tampered.sales[0].approvalStatus = 'Approved';
    tampered.sales[0].payments = [];
    tampered.dealFiles[0].stage = 'Completed';
    tampered.attendance[0].checkInTime = '07:00';
    tampered.staff[1].roleId = 'role-boss';
    tampered.roles[1].permissions.push('view_cost_profit');
    tampered.dealFiles.push({
      id: 'deal-new-from-desk1',
      assignedSalesStaffId: 'staff-sales-1',
      clientName: 'Legit New Client',
      clientPhone: '+255700999999',
      stage: 'At Sales Desk',
    });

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

    // Director verifies ALL hidden Desk 2 rows + expenses + secret costs + unchanged roles survived intact!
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
    const dData = dirJson.state.data;
    assert.equal(dData.vehicles[0].buyingPriceTzs, 25000000);
    assert.equal(dData.sales.length, 2);
    const s1 = dData.sales.find((s) => s.id === 'sale-1');
    assert.equal(s1.bossProfitTzs, 4500000);
    assert.equal(s1.approvalStatus, 'Pending Approval'); // Self-approval blocked!
    assert.equal(s1.payments.length, 1); // Recorded payment cannot be deleted!
    assert.equal(dData.sales.find((s) => s.id === 'sale-2').bossProfitTzs, 5200000);
    assert.equal(dData.dealFiles.length, 3); // deal-1 + deal-new-from-desk1 + hidden deal-2!
    assert.equal(dData.dealFiles.find((d) => d.id === 'deal-1').stage, 'At Sales Desk'); // Forged Completed blocked!
    assert.ok(dData.dealFiles.some((d) => d.id === 'deal-2'));
    assert.equal(dData.leads.length, 2);
    assert.equal(dData.attendance.length, 2);
    assert.equal(dData.attendance.find((a) => a.id === 'att-1').checkInTime, undefined); // Forged checkInTime blocked!
    assert.equal(dData.expenses.length, 1);
    assert.equal(dData.staff[1].roleId, 'role-sales');
    assert.equal(dData.roles[1].permissions.includes('view_cost_profit'), false);
  });

  it('enforces server-side 80m Bingwa Magari Used GPS geofence, office IP allowlist, and server EAT clock', async () => {
    const fp = 'att_sales_phone_fp';
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.21', 'X-Device-Fingerprint': fp },
      body: JSON.stringify({ identifier: 'sales1', password: 'SalesPass2026!' }),
    });
    const { token } = await loginRes.json();

    // Outside 80m boundary (~100m South of -6.800694, 39.251889) -> 403 Rejected
    const outsideRes = await fetch(`${BASE_URL}/api/attendance/check-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': '10.10.0.21',
        'X-Device-Fingerprint': fp,
      },
      body: JSON.stringify({
        officeId: 'office-1',
        lat: -6.8016,
        lng: 39.251889,
        accuracyMeters: 12,
        verificationMethod: 'GPS Geofence',
      }),
    });
    assert.equal(outsideRes.status, 403);

    // Coarse unreliable GPS accuracy (> 200m) -> 400 Rejected
    const coarseRes = await fetch(`${BASE_URL}/api/attendance/check-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': '10.10.0.21',
        'X-Device-Fingerprint': fp,
      },
      body: JSON.stringify({
        officeId: 'office-1',
        lat: -6.800694,
        lng: 39.251889,
        accuracyMeters: 450,
        verificationMethod: 'GPS Geofence',
      }),
    });
    assert.equal(coarseRes.status, 400);

    // Authorized Office PC from non-office IP (home Wi-Fi) -> 403 Rejected
    const homePcRes = await fetch(`${BASE_URL}/api/attendance/check-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': '10.10.0.21',
        'X-Device-Fingerprint': fp,
      },
      body: JSON.stringify({
        officeId: 'office-1',
        verificationMethod: 'Authorized Office PC',
      }),
    });
    assert.equal(homePcRes.status, 403);

    // Inside 80m Bingwa Magari Used yard (~33m from pin) -> 200 Accepted with server-stamped time
    const insideRes = await fetch(`${BASE_URL}/api/attendance/check-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': '10.10.0.21',
        'X-Device-Fingerprint': fp,
      },
      body: JSON.stringify({
        officeId: 'office-1',
        lat: -6.80045,
        lng: 39.25205,
        accuracyMeters: 8,
        verificationMethod: 'GPS Geofence',
      }),
    });
    assert.equal(insideRes.status, 200);
    const insideBody = await insideRes.json();
    assert.equal(insideBody.ok, true);
    assert.ok(insideBody.record.distanceMeters <= 80);
    assert.match(insideBody.record.checkInTime, /^\d{2}:\d{2}$/);

    // Check-out also succeeds on server
    const outRes = await fetch(`${BASE_URL}/api/attendance/check-out`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': '10.10.0.21',
        'X-Device-Fingerprint': fp,
      },
      body: JSON.stringify({}),
    });
    assert.equal(outRes.status, 200);
    const outBody = await outRes.json();
    assert.match(outBody.record.checkOutTime, /^\d{2}:\d{2}$/);

    // Whitelisted Office PC IP (10.10.0.99) succeeds for sales2
    const s2Fp = 'office_pc_fp_99';
    const s2Login = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.99', 'X-Device-Fingerprint': s2Fp },
        body: JSON.stringify({ identifier: 'sales2', password: 'SalesTwo2026!' }),
      })
    ).json();
    const officePcOk = await fetch(`${BASE_URL}/api/attendance/check-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s2Login.token}`,
        'X-Forwarded-For': '10.10.0.99',
        'X-Device-Fingerprint': s2Fp,
      },
      body: JSON.stringify({ officeId: 'office-1', verificationMethod: 'Authorized Office PC' }),
    });
    assert.equal(officePcOk.status, 200);
  });

  it('authenticates via HttpOnly SameSite=Strict cookie, persists revoked JTIs to disk, and supports anti-enumeration password reset', async () => {
    const cookieFp = 'cookie_browser_fp_007';
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '10.10.0.22',
        'X-Device-Fingerprint': cookieFp,
      },
      body: JSON.stringify({ identifier: 'director', password: 'StrongPassword2026!' }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('bingwa_session='));
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Strict'));
    const cookiePair = setCookie.split(';')[0];

    // Authenticate GET /api/state using ONLY HttpOnly cookie (NO Authorization header!)
    const stateWithCookie = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Cookie: cookiePair,
        'X-Forwarded-For': '10.10.0.22',
        'X-Device-Fingerprint': cookieFp,
      },
    });
    assert.equal(stateWithCookie.status, 200);

    // Logout revokes cookie, clears it (Max-Age=0), and persists JTI to revoked_sessions.json
    const logoutRes = await fetch(`${BASE_URL}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        'X-Forwarded-For': '10.10.0.22',
        'X-Device-Fingerprint': cookieFp,
      },
    });
    assert.equal(logoutRes.status, 200);
    assert.ok((logoutRes.headers.get('set-cookie') || '').includes('Max-Age=0'));
    assert.equal(fs.existsSync(path.join(dataDir, 'revoked_sessions.json')), true);

    const replayCookie = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Cookie: cookiePair,
        'X-Forwarded-For': '10.10.0.22',
        'X-Device-Fingerprint': cookieFp,
      },
    });
    assert.equal(replayCookie.status, 401);

    // Unauthenticated server-side Forgot Password returns uniform anti-enumeration 200 for real & fake accounts
    const realReset = await fetch(`${BASE_URL}/api/auth/request-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.23' },
      body: JSON.stringify({ identifier: 'sales1' }),
    });
    const fakeReset = await fetch(`${BASE_URL}/api/auth/request-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.23' },
      body: JSON.stringify({ identifier: 'nonexistent-user-xyz' }),
    });
    assert.equal(realReset.status, 200);
    assert.equal(fakeReset.status, 200);
    const realBody = await realReset.json();
    const fakeBody = await fakeReset.json();
    assert.equal(realBody.message, fakeBody.message);
  });

  it('supports TOTP 2FA + recovery codes for Accountant while strictly exempting Director/Boss', async () => {
    const dirFp = 'dir_2fa_check_fp';
    const dirLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.11', 'X-Device-Fingerprint': dirFp },
      body: JSON.stringify({ identifier: 'director', password: 'StrongPassword2026!' }),
    });
    const { token: dirToken } = await dirLogin.json();

    // Boss MUST be exempted from 2FA setup (403)
    const boss2faRes = await fetch(`${BASE_URL}/api/auth/2fa/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dirToken}`,
        'X-Forwarded-For': '10.10.0.11',
        'X-Device-Fingerprint': dirFp,
      },
      body: JSON.stringify({}),
    });
    assert.equal(boss2faRes.status, 403);

    // Accountant sets up 2FA
    const accFp = 'acc_phone_fp_888';
    const accLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.12', 'X-Device-Fingerprint': accFp },
      body: JSON.stringify({ identifier: 'accountant', password: 'FinancePass2026!' }),
    });
    assert.equal(accLogin.status, 200);
    const { token: accToken } = await accLogin.json();

    const setup2fa = await fetch(`${BASE_URL}/api/auth/2fa/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accToken}`,
        'X-Forwarded-For': '10.10.0.12',
        'X-Device-Fingerprint': accFp,
      },
      body: JSON.stringify({}),
    });
    assert.equal(setup2fa.status, 200);
    const setup2faBody = await setup2fa.json();
    assert.ok(setup2faBody.secret);
    assert.ok(setup2faBody.setupToken);

    const liveCode = generateTotpCode(setup2faBody.secret);
    const enable2fa = await fetch(`${BASE_URL}/api/auth/2fa/enable`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accToken}`,
        'X-Forwarded-For': '10.10.0.12',
        'X-Device-Fingerprint': accFp,
      },
      body: JSON.stringify({ setupToken: setup2faBody.setupToken, code: liveCode }),
    });
    assert.equal(enable2fa.status, 200);
    const enableBody = await enable2fa.json();
    assert.equal(enableBody.recoveryCodes.length, 6);

    // Next Accountant login MUST require 2FA challenge first
    const step1 = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.12', 'X-Device-Fingerprint': accFp },
      body: JSON.stringify({ identifier: 'accountant', password: 'FinancePass2026!' }),
    });
    assert.equal(step1.status, 200);
    const step1Body = await step1.json();
    assert.equal(step1Body.requiresTwoFactor, true);
    assert.equal(step1Body.token, undefined);

    // Wrong 2FA code rejected (401)
    const badCodeRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.12', 'X-Device-Fingerprint': accFp },
      body: JSON.stringify({ challengeToken: step1Body.challengeToken, totpCode: '000000' }),
    });
    assert.equal(badCodeRes.status, 401);

    // Valid live TOTP code completes login
    const step2 = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.12', 'X-Device-Fingerprint': accFp },
      body: JSON.stringify({
        challengeToken: step1Body.challengeToken,
        totpCode: generateTotpCode(setup2faBody.secret),
      }),
    });
    assert.equal(step2.status, 200);
    const step2Body = await step2.json();
    assert.ok(step2Body.token);

    // Recovery code also works once, then cannot be reused
    const rcStep1 = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.12', 'X-Device-Fingerprint': accFp },
        body: JSON.stringify({ identifier: 'accountant', password: 'FinancePass2026!' }),
      })
    ).json();
    const rcUse = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.12', 'X-Device-Fingerprint': accFp },
      body: JSON.stringify({
        challengeToken: rcStep1.challengeToken,
        totpCode: enableBody.recoveryCodes[0],
      }),
    });
    assert.equal(rcUse.status, 200);

    // Director resets Accountant 2FA (lost phone recovery)
    const resetRes = await fetch(`${BASE_URL}/api/admin/security/reset-2fa`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dirToken}`,
        'X-Forwarded-For': '10.10.0.11',
        'X-Device-Fingerprint': dirFp,
      },
      body: JSON.stringify({ staffId: 'staff-acc-1' }),
    });
    assert.equal(resetRes.status, 200);
  });

  it('creates AES-256-GCM encrypted server backups and blocks non-admins from backup endpoint', async () => {
    const dirFp = 'dir_backup_fp';
    const dirLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.13', 'X-Device-Fingerprint': dirFp },
      body: JSON.stringify({ identifier: 'director', password: 'StrongPassword2026!' }),
    });
    const { token: dirToken } = await dirLogin.json();

    const backupRes = await fetch(`${BASE_URL}/api/admin/security/backup-now`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dirToken}`,
        'X-Forwarded-For': '10.10.0.13',
        'X-Device-Fingerprint': dirFp,
      },
      body: JSON.stringify({}),
    });
    assert.equal(backupRes.status, 200);
    const backupBody = await backupRes.json();
    assert.equal(backupBody.encrypted, true);
    assert.ok(backupBody.backupFile.endsWith('.enc.json'));

    const rawDiskText = fs.readFileSync(path.join(backupDir, backupBody.backupFile), 'utf8');
    // Plaintext vehicle/client details MUST NOT be readable on disk
    assert.equal(rawDiskText.includes('Harrier'), false);
    assert.equal(rawDiskText.includes('25000000'), false);

    // Decryption round-trip restores intact data (v2 bundle with workspaceState + documents + invoices)
    const decrypted = decryptBackupPayload(JSON.parse(rawDiskText), TEST_BACKUP_KEY);
    const workspaceRoot = decrypted.workspaceState || decrypted;
    assert.equal(workspaceRoot.data.vehicles[0].buyingPriceTzs, 25000000);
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

  it('enforces strict 4-attempt lockout, allows Director Admin Unlock, and records immutable audit log', async () => {
    const bruteIp = '10.10.0.10';
    const bruteFp = 'brute_device_fp_123';

    for (let i = 1; i <= 3; i += 1) {
      const bad = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': bruteIp,
          'X-Device-Fingerprint': bruteFp,
        },
        body: JSON.stringify({
          identifier: 'sales2',
          password: `WrongPass${i}!`,
        }),
      });
      assert.equal(bad.status, 401);
    }

    // 4th failed attempt MUST immediately lock with 429
    const fourthBad = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': bruteIp,
        'X-Device-Fingerprint': bruteFp,
      },
      body: JSON.stringify({
        identifier: 'sales2',
        password: 'WrongPass4!',
      }),
    });
    assert.equal(fourthBad.status, 429);
    assert.ok(Number(fourthBad.headers.get('retry-after')) > 0);

    // 5th attempt even with CORRECT password MUST remain locked (429)
    const validWhileLocked = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': bruteIp,
        'X-Device-Fingerprint': bruteFp,
      },
      body: JSON.stringify({
        identifier: 'sales2',
        password: 'SalesTwo2026!',
      }),
    });
    assert.equal(validWhileLocked.status, 429);

    // Director inspects Admin Security Status and unlocks all lockouts immediately
    const dirFp = 'dir_unlock_fp';
    const dirLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.14', 'X-Device-Fingerprint': dirFp },
      body: JSON.stringify({ identifier: 'director', password: 'StrongPassword2026!' }),
    });
    const { token: dirToken } = await dirLogin.json();

    const secStatusRes = await fetch(`${BASE_URL}/api/admin/security/status`, {
      headers: { Authorization: `Bearer ${dirToken}`, 'X-Forwarded-For': '10.10.0.14', 'X-Device-Fingerprint': dirFp },
    });
    assert.equal(secStatusRes.status, 200);
    const secStatus = await secStatusRes.json();
    assert.ok(secStatus.activeLockouts.some((l) => l.key === 'acct:sales2'));

    const unlockRes = await fetch(`${BASE_URL}/api/admin/security/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dirToken}`,
        'X-Forwarded-For': '10.10.0.14',
        'X-Device-Fingerprint': dirFp,
      },
      body: JSON.stringify({ unlockAll: true }),
    });
    assert.equal(unlockRes.status, 200);
    const unlockBody = await unlockRes.json();
    assert.equal(unlockBody.activeLockouts.length, 0);

    // Immediately after Admin Unlock, sales2 can sign in cleanly!
    const afterUnlock = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': bruteIp,
        'X-Device-Fingerprint': bruteFp,
      },
      body: JSON.stringify({
        identifier: 'sales2',
        password: 'SalesTwo2026!',
      }),
    });
    assert.equal(afterUnlock.status, 200);

    // Verify immutable append-only security audit log recorded every critical event
    const auditFile = path.join(dataDir, 'security_audit.jsonl');
    assert.equal(fs.existsSync(auditFile), true);
    const auditText = fs.readFileSync(auditFile, 'utf8');
    for (const expectedEvent of [
      'WORKSPACE_INITIALIZED',
      'SCANNER_IP_BANNED',
      'TOKEN_FINGERPRINT_MISMATCH',
      'TOKEN_FINGERPRINT_MISSING',
      'TWO_FACTOR_ENABLED',
      'LOGIN_SUCCESS_2FA',
      'ADMIN_RESET_STAFF_2FA',
      'SERVER_BACKUP_CREATED',
      'BOT_HONEYPOT_LOCKED',
      'CSRF_ORIGIN_BLOCKED',
      'LOGIN_LOCKED_4_FAILURES',
      'ADMIN_UNLOCKED_ALL_LOCKOUTS',
    ]) {
      assert.ok(auditText.includes(expectedEvent), `Missing audit event: ${expectedEvent}`);
    }
  });

  it('allows staff to change temporary first-login password via server-verified /api/auth/change-password', async () => {
    const fp = 'sales2_pw_change_fp';
    const ip = '10.10.0.44';
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, 'X-Device-Fingerprint': fp },
      body: JSON.stringify({ identifier: 'sales2', password: 'SalesTwo2026!' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();

    // Wrong current password -> 401
    const wrongRes = await fetch(`${BASE_URL}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': ip,
        'X-Device-Fingerprint': fp,
      },
      body: JSON.stringify({ currentPassword: 'WrongPassword99', newPassword: 'PrivateSales2026!' }),
    });
    assert.equal(wrongRes.status, 401);

    // Same password as current -> 400
    const sameRes = await fetch(`${BASE_URL}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': ip,
        'X-Device-Fingerprint': fp,
      },
      body: JSON.stringify({ currentPassword: 'SalesTwo2026!', newPassword: 'SalesTwo2026!' }),
    });
    assert.equal(sameRes.status, 400);

    // Valid temporary password + strong new password -> 200 OK
    const okRes = await fetch(`${BASE_URL}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Forwarded-For': ip,
        'X-Device-Fingerprint': fp,
      },
      body: JSON.stringify({ currentPassword: 'SalesTwo2026!', newPassword: 'PrivateSales2026!' }),
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.ok, true);
    assert.equal(typeof okBody.revision, 'number');

    // Old temporary password no longer works
    const oldLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, 'X-Device-Fingerprint': fp },
      body: JSON.stringify({ identifier: 'sales2', password: 'SalesTwo2026!' }),
    });
    assert.equal(oldLogin.status, 401);

    // New private password works cleanly and mustChangePassword is false in state
    const newLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, 'X-Device-Fingerprint': fp },
      body: JSON.stringify({ identifier: 'sales2', password: 'PrivateSales2026!' }),
    });
    assert.equal(newLogin.status, 200);
    const newLoginBody = await newLogin.json();
    const stateAfterRes = await fetch(`${BASE_URL}/api/state`, {
      headers: {
        Authorization: `Bearer ${newLoginBody.token}`,
        'X-Forwarded-For': ip,
        'X-Device-Fingerprint': fp,
      },
    });
    assert.equal(stateAfterRes.status, 200);
    const stateAfter = await stateAfterRes.json();
    const updatedSales2 = stateAfter.state.data.staff.find((s) => s.id === newLoginBody.userId);
    assert.equal(updatedSales2.mustChangePassword, false);
    assert.equal(updatedSales2.passwordHash, undefined);

    // Verify /api/auth/verify-password confirms new password on server
    const verifyRes = await fetch(`${BASE_URL}/api/auth/verify-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${newLoginBody.token}`,
        'X-Forwarded-For': ip,
        'X-Device-Fingerprint': fp,
      },
      body: JSON.stringify({ password: 'PrivateSales2026!' }),
    });
    assert.equal(verifyRes.status, 200);
  });

  it('enforces 15-minute idle session config and grants read-only /api/reports/team-full exclusively to Isihaka Mwinyimadi among sales agents', async () => {
    // 1. Regular sales agent (sales2) is strictly forbidden from /api/reports/team-full
    const s2Fp = 'sales2_team_forbidden_fp';
    const s2Ip = '10.10.0.51';
    const s2Login = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': s2Ip, 'X-Device-Fingerprint': s2Fp },
        body: JSON.stringify({ identifier: 'sales2', password: 'PrivateSales2026!' }),
      })
    ).json();
    assert.ok(s2Login.token);

    // Ping confirms 15-minute (900,000 ms) idle timeout active for all users
    const pingRes = await fetch(`${BASE_URL}/api/auth/ping`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${s2Login.token}`,
        'X-Forwarded-For': s2Ip,
        'X-Device-Fingerprint': s2Fp,
      },
    });
    assert.equal(pingRes.status, 200);
    const pingBody = await pingRes.json();
    assert.equal(pingBody.idleTimeoutMs, 15 * 60 * 1000);

    const s2TeamRes = await fetch(`${BASE_URL}/api/reports/team-full`, {
      headers: {
        Authorization: `Bearer ${s2Login.token}`,
        'X-Forwarded-For': s2Ip,
        'X-Device-Fingerprint': s2Fp,
      },
    });
    assert.equal(s2TeamRes.status, 403);

    // 2. Director adds Sales agent Isihaka Mwinyimadi (same role-sales, no admin role escalation)
    const dirFp = 'dir_add_isihaka_fp';
    const dirIp = '10.10.0.52';
    const dirLogin = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': dirIp, 'X-Device-Fingerprint': dirFp },
        body: JSON.stringify({ identifier: 'director', password: 'StrongPassword2026!' }),
      })
    ).json();
    const curStateRes = await (
      await fetch(`${BASE_URL}/api/state`, {
        headers: { Authorization: `Bearer ${dirLogin.token}`, 'X-Forwarded-For': dirIp, 'X-Device-Fingerprint': dirFp },
      })
    ).json();
    const curData = curStateRes.state.data;
    const putRes = await fetch(`${BASE_URL}/api/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dirLogin.token}`,
        'X-Forwarded-For': dirIp,
        'X-Device-Fingerprint': dirFp,
      },
      body: JSON.stringify({
        data: {
          ...curData,
          staff: [
            ...curData.staff,
            {
              id: 'staff-isihaka',
              fullName: 'Isihaka Mwinyimadi',
              username: 'isihakaomarym@gmail.com',
              roleId: 'role-sales',
              officeId: 'office-1',
              phone: '+255712000999',
              email: 'isihakaomarym@gmail.com',
              pin: 'IsihakaTemp2026!',
              status: 'Active',
              joinedDate: '2026-12-10',
            },
          ],
        },
      }),
    });
    assert.equal(putRes.status, 200);

    // 3. Isihaka logs in and reads /api/reports/team-full cleanly with secret costs shielded
    const isiFp = 'isihaka_device_fp';
    const isiIp = '10.10.0.53';
    const isiLogin = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': isiIp, 'X-Device-Fingerprint': isiFp },
        body: JSON.stringify({ identifier: 'isihakaomarym@gmail.com', password: 'IsihakaTemp2026!' }),
      })
    ).json();
    assert.ok(isiLogin.token);

    const teamRes = await fetch(`${BASE_URL}/api/reports/team-full`, {
      headers: {
        Authorization: `Bearer ${isiLogin.token}`,
        'X-Forwarded-For': isiIp,
        'X-Device-Fingerprint': isiFp,
      },
    });
    assert.equal(teamRes.status, 200);
    const teamBody = await teamRes.json();
    assert.equal(teamBody.ok, true);
    assert.ok(teamBody.staff.length >= 4);
    assert.ok(teamBody.dealFiles.some((d) => d.assignedSalesStaffId === 'staff-sales-1'));
    assert.ok(teamBody.dealFiles.some((d) => d.assignedSalesStaffId === 'staff-sales-2'));
    assert.ok(teamBody.bossContact?.phone);
    // Secret buying costs, Boss profit, and password hashes MUST stay hidden
    assert.equal(teamBody.vehicles.every((v) => v.buyingPriceTzs === 0), true);
    assert.equal(teamBody.sales.every((s) => s.bossProfitTzs === undefined), true);
    assert.equal(teamBody.staff.every((m) => m.passwordHash === undefined), true);

    // 4. Verify Isihaka's normal GET /api/state stays row-isolated (cannot edit other agents' deals)
    const isiStateRes = await (
      await fetch(`${BASE_URL}/api/state`, {
        headers: { Authorization: `Bearer ${isiLogin.token}`, 'X-Forwarded-For': isiIp, 'X-Device-Fingerprint': isiFp },
      })
    ).json();
    assert.equal(
      isiStateRes.state.data.dealFiles.some((d) => d.assignedSalesStaffId === 'staff-sales-2'),
      false
    );
  });

  it('prevents stale PUT /api/state tabs from overwriting changed passwords, supports admin reset + auto-unlock, and preserves salesStaffId visibility', async () => {
    const isiFp = 'isi_stale_protect_fp';
    const isiIp = '10.10.0.61';
    const dirFp = 'dir_stale_push_fp';
    const dirIp = '10.10.0.62';

    // 1. Isihaka logs in with initial temp password & changes to his own private password
    const isiLogin1 = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': isiIp, 'X-Device-Fingerprint': isiFp },
        body: JSON.stringify({ identifier: 'isihakaomarym@gmail.com', password: 'IsihakaTemp2026!' }),
      })
    ).json();
    assert.ok(isiLogin1.token);

    const pwChangeRes = await fetch(`${BASE_URL}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${isiLogin1.token}`,
        'X-Forwarded-For': isiIp,
        'X-Device-Fingerprint': isiFp,
      },
      body: JSON.stringify({ currentPassword: 'IsihakaTemp2026!', newPassword: 'IsihakaPrivate2026!' }),
    });
    assert.equal(pwChangeRes.status, 200);

    // 2. Director pushes a STALE PUT /api/state containing Isihaka's OLD temp pin & mustChangePassword: true
    const dirLogin = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': dirIp, 'X-Device-Fingerprint': dirFp },
        body: JSON.stringify({ identifier: 'director', password: 'StrongPassword2026!' }),
      })
    ).json();
    const curState = await (
      await fetch(`${BASE_URL}/api/state`, {
        headers: { Authorization: `Bearer ${dirLogin.token}`, 'X-Forwarded-For': dirIp, 'X-Device-Fingerprint': dirFp },
      })
    ).json();
    const staleStaff = curState.state.data.staff.map((m) =>
      m.id === 'staff-isihaka'
        ? { ...m, pin: 'IsihakaTemp2026!', mustChangePassword: true, passwordUpdatedAt: 1000 }
        : m
    );
    const stalePush = await fetch(`${BASE_URL}/api/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dirLogin.token}`,
        'X-Forwarded-For': dirIp,
        'X-Device-Fingerprint': dirFp,
      },
      body: JSON.stringify({
        data: {
          ...curState.state.data,
          staff: staleStaff,
          sales: [
            ...(curState.state.data.sales || []),
            {
              id: 'sale-isi-own',
              vehicleId: 'veh-1',
              vehicleLabel: 'Toyota Harrier',
              regNumber: 'T 999 AAA',
              salesStaffId: 'staff-isihaka',
              officeId: 'office-1',
              customerName: 'Own Sale Client',
              customerPhone: '+255711000111',
              paymentType: 'Cash',
              totalPriceTzs: 25000000,
              depositTzs: 25000000,
              approvalStatus: 'Approved',
              createdAtDate: '2026-12-10',
              createdAtTime: '12:00',
              payments: [],
            },
          ],
          leads: [
            ...(curState.state.data.leads || []),
            {
              id: 'lead-isi-own',
              salesStaffId: 'staff-isihaka',
              officeId: 'office-1',
              clientName: 'Own Lead Client',
              clientPhone: '+255711000222',
              interestedVehicle: 'Toyota RAV4',
              budgetTzs: 30000000,
              followUpDate: '2026-12-12',
              status: 'New',
              notes: '',
              createdAtDate: '2026-12-10',
            },
          ],
        },
      }),
    });
    assert.equal(stalePush.status, 200);

    // 3. Isihaka's NEW private password MUST still work (NOT overwritten!) and his own sale/lead MUST be visible!
    const isiLogin2 = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': isiIp, 'X-Device-Fingerprint': isiFp },
      body: JSON.stringify({ identifier: 'isihakaomarym@gmail.com', password: 'IsihakaPrivate2026!' }),
    });
    assert.equal(isiLogin2.status, 200);
    const isiLogin2Body = await isiLogin2.json();
    const isiState = await (
      await fetch(`${BASE_URL}/api/state`, {
        headers: { Authorization: `Bearer ${isiLogin2Body.token}`, 'X-Forwarded-For': isiIp, 'X-Device-Fingerprint': isiFp },
      })
    ).json();
    const isiRecord = isiState.state.data.staff.find((s) => s.id === 'staff-isihaka');
    assert.equal(isiRecord.mustChangePassword, false);
    assert.equal(isiState.state.data.sales.some((s) => s.id === 'sale-isi-own'), true);
    assert.equal(isiState.state.data.leads.some((l) => l.id === 'lead-isi-own'), true);

    // 4. Trigger 4 wrong password attempts to lock Isihaka out, then Admin/IT resets password -> auto-unlocks immediately!
    const lockIp = '10.10.0.63';
    const lockFp = 'isi_locked_fp';
    for (let i = 0; i < 4; i += 1) {
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': lockIp, 'X-Device-Fingerprint': lockFp },
        body: JSON.stringify({ identifier: 'isihakaomarym@gmail.com', password: `WrongAttempt${i}!` }),
      });
    }
    const lockedRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': lockIp, 'X-Device-Fingerprint': lockFp },
      body: JSON.stringify({ identifier: 'isihakaomarym@gmail.com', password: 'IsihakaPrivate2026!' }),
    });
    assert.equal(lockedRes.status, 429);

    const adminReset = await fetch(`${BASE_URL}/api/admin/staff/reset-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dirLogin.token}`,
        'X-Forwarded-For': dirIp,
        'X-Device-Fingerprint': dirFp,
      },
      body: JSON.stringify({ staffId: 'staff-isihaka', newPassword: 'IsihakaUnlocked2026!' }),
    });
    assert.equal(adminReset.status, 200);
    const resetBody = await adminReset.json();
    assert.ok(resetBody.unlockedCount >= 1);

    // Immediately after Admin/IT password reset, Isihaka signs in from the previously locked device/IP!
    const unlockedLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': lockIp, 'X-Device-Fingerprint': lockFp },
      body: JSON.stringify({ identifier: 'isihakaomarym@gmail.com', password: 'IsihakaUnlocked2026!' }),
    });
    assert.equal(unlockedLogin.status, 200);
  });

  it('archives immutable Police/TRA documents with SHA-256 outside PUT /api/state so other staff can never wipe them', async () => {
    const isiIp = '10.10.0.70';
    const isiFp = 'isi_doc_vault_fp';
    const isiLogin = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': isiIp, 'X-Device-Fingerprint': isiFp },
        body: JSON.stringify({ identifier: 'isihakaomarym@gmail.com', password: 'IsihakaUnlocked2026!' }),
      })
    ).json();

    const originalBytes = Buffer.from('OFFICIAL-POLICE-INTERPOL-CLEARANCE-PDF-BYTES-2026');
    const uploadRes = await fetch(`${BASE_URL}/api/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${isiLogin.token}`,
        'X-Forwarded-For': isiIp,
        'X-Device-Fingerprint': isiFp,
      },
      body: JSON.stringify({
        id: 'doc_police_evidence_001',
        fileName: 'police-clearance.pdf',
        mimeType: 'application/pdf',
        encoding: 'raw',
        dataBase64: originalBytes.toString('base64'),
      }),
    });
    assert.equal(uploadRes.status, 201);
    const uploadBody = await uploadRes.json();
    assert.equal(uploadBody.ok, true);
    assert.equal(uploadBody.sha256Hex.length, 64);

    // Attempt to tamper/overwrite existing doc ID with altered bytes -> immutable (keeps original SHA-256!)
    const tamperRes = await fetch(`${BASE_URL}/api/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${isiLogin.token}`,
        'X-Forwarded-For': isiIp,
        'X-Device-Fingerprint': isiFp,
      },
      body: JSON.stringify({
        id: 'doc_police_evidence_001',
        fileName: 'fake.pdf',
        mimeType: 'application/pdf',
        encoding: 'raw',
        dataBase64: Buffer.from('TAMPERED-BYTES').toString('base64'),
      }),
    });
    assert.equal(tamperRes.status, 201);
    const tamperBody = await tamperRes.json();
    assert.equal(tamperBody.sha256Hex, uploadBody.sha256Hex);

    // Another sales agent pushes PUT /api/state with empty vaultDocuments -> MUST NOT wipe Isihaka's document!
    const s2Ip = '10.10.0.71';
    const s2Fp = 's2_doc_check_fp';
    const s2Login = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': s2Ip, 'X-Device-Fingerprint': s2Fp },
        body: JSON.stringify({ identifier: 'sales2', password: 'PrivateSales2026!' }),
      })
    ).json();
    const s2State = await (
      await fetch(`${BASE_URL}/api/state`, {
        headers: { Authorization: `Bearer ${s2Login.token}`, 'X-Forwarded-For': s2Ip, 'X-Device-Fingerprint': s2Fp },
      })
    ).json();
    // GET /api/state must NOT leak raw vaultDocuments across users
    assert.equal(s2State.state.vaultDocuments, undefined);

    const s2Put = await fetch(`${BASE_URL}/api/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s2Login.token}`,
        'X-Forwarded-For': s2Ip,
        'X-Device-Fingerprint': s2Fp,
      },
      body: JSON.stringify({ data: s2State.state.data, vaultDocuments: {} }),
    });
    assert.equal(s2Put.status, 200);

    // Document is still 100% intact for Director/Isihaka and forbidden for unrelated sales2
    const s2FetchDoc = await fetch(`${BASE_URL}/api/documents/doc_police_evidence_001`, {
      headers: { Authorization: `Bearer ${s2Login.token}`, 'X-Forwarded-For': s2Ip, 'X-Device-Fingerprint': s2Fp },
    });
    assert.equal(s2FetchDoc.status, 403);

    const isiFetchDoc = await fetch(`${BASE_URL}/api/documents/doc_police_evidence_001`, {
      headers: { Authorization: `Bearer ${isiLogin.token}`, 'X-Forwarded-For': isiIp, 'X-Device-Fingerprint': isiFp },
    });
    assert.equal(isiFetchDoc.status, 200);
    const isiDocBody = await isiFetchDoc.json();
    assert.equal(isiDocBody.document.sha256Hex, uploadBody.sha256Hex);
    assert.equal(Buffer.from(isiDocBody.document.dataBase64, 'base64').toString('utf8'), originalBytes.toString('utf8'));
  });

  it('allows IT Support to provision new staff directly via /api/admin/staff/create and supports Tanzanian 07... / +2557... phone login', async () => {
    const dirIp = '10.10.0.72';
    const dirFp = 'dir_it_prov_fp';
    const dirLogin = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': dirIp, 'X-Device-Fingerprint': dirFp },
        body: JSON.stringify({ identifier: 'director', password: 'StrongPassword2026!' }),
      })
    ).json();

    // Director creates an IT Support account via direct /api/admin/staff/create
    const createIt = await fetch(`${BASE_URL}/api/admin/staff/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dirLogin.token}`,
        'X-Forwarded-For': dirIp,
        'X-Device-Fingerprint': dirFp,
      },
      body: JSON.stringify({
        fullName: 'Amina IT Officer',
        email: 'amina.it@bingwamagariused.com',
        phone: '+255 754 222 333',
        roleId: 'role-it',
        officeId: 'office-1',
        password: 'ItOfficer2026!',
      }),
    });
    assert.equal(createIt.status, 201);

    // IT Support logs in immediately using local Tanzanian phone format (0754222333)
    const itIp = '10.10.0.73';
    const itFp = 'it_officer_fp';
    const itLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': itIp, 'X-Device-Fingerprint': itFp },
      body: JSON.stringify({ identifier: '0754222333', password: 'ItOfficer2026!' }),
    });
    assert.equal(itLogin.status, 200);
    const itLoginBody = await itLogin.json();

    // IT Support (which lacks manage_staff_access!) creates a new Sales user -> 201 Created!
    const itCreatesSales = await fetch(`${BASE_URL}/api/admin/staff/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${itLoginBody.token}`,
        'X-Forwarded-For': itIp,
        'X-Device-Fingerprint': itFp,
      },
      body: JSON.stringify({
        fullName: 'Juma New Sales',
        email: 'juma.sales@bingwamagariused.com',
        phone: '+255 718 444 555',
        roleId: 'role-sales',
        officeId: 'office-1',
        password: 'JumaTemp2026!',
      }),
    });
    assert.equal(itCreatesSales.status, 201);

    // New user created by IT Support can log in IMMEDIATELY with local 0718444555 phone!
    const jumaLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.74', 'X-Device-Fingerprint': 'juma_phone_fp' },
      body: JSON.stringify({ identifier: '0718444555', password: 'JumaTemp2026!' }),
    });
    assert.equal(jumaLogin.status, 200);
  });

  it('persists TRA official invoices, enforces immutability on approved sales/logs/vehicles, isolates shared office Wi-Fi lockouts, and verifies backup decrypt round-trip', async () => {
    const dirIp = '10.10.0.75';
    const dirFp = 'dir_tra_fp';
    const dirLogin = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': dirIp, 'X-Device-Fingerprint': dirFp },
        body: JSON.stringify({ identifier: 'director', password: 'StrongPassword2026!' }),
      })
    ).json();

    // 1. Archive official TRA Invoice
    const invRes = await fetch(`${BASE_URL}/api/invoices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dirLogin.token}`,
        'X-Forwarded-For': dirIp,
        'X-Device-Fingerprint': dirFp,
      },
      body: JSON.stringify({
        invoiceNo: 'INV-2026-TRA-001',
        invoiceDate: '10 DEC 2026',
        clientName: 'Rashid Buyer',
        clientPhone: '+255712999888',
        carName: 'Toyota Land Cruiser Prado',
        chassisNo: 'TRJ150-0091822',
        amountTzs: 85000000,
      }),
    });
    assert.equal(invRes.status, 201);
    const invBody = await invRes.json();
    assert.equal(invBody.invoice.sha256Hex.length, 64);

    // 2. Non-Boss (Isihaka) attempts to tamper with approved sale price, delete vehicle, and erase activityLogs
    const isiIp = '10.10.0.76';
    const isiFp = 'isi_immut_fp';
    const isiLogin = await (
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': isiIp, 'X-Device-Fingerprint': isiFp },
        body: JSON.stringify({ identifier: 'isihakaomarym@gmail.com', password: 'IsihakaUnlocked2026!' }),
      })
    ).json();
    const isiState = await (
      await fetch(`${BASE_URL}/api/state`, {
        headers: { Authorization: `Bearer ${isiLogin.token}`, 'X-Forwarded-For': isiIp, 'X-Device-Fingerprint': isiFp },
      })
    ).json();
    const tamperedSales = (isiState.state.data.sales || []).map((s) =>
      s.id === 'sale-isi-own' ? { ...s, totalPriceTzs: 100, customerName: 'Forged Name' } : s
    );
    const tamperPut = await fetch(`${BASE_URL}/api/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${isiLogin.token}`,
        'X-Forwarded-For': isiIp,
        'X-Device-Fingerprint': isiFp,
      },
      body: JSON.stringify({
        data: {
          ...isiState.state.data,
          sales: tamperedSales,
          vehicles: [], // Attempt to wipe yard vehicles
          activityLogs: [], // Attempt to erase audit trail
        },
      }),
    });
    assert.equal(tamperPut.status, 200);

    const verifyDirState = await (
      await fetch(`${BASE_URL}/api/state`, {
        headers: { Authorization: `Bearer ${dirLogin.token}`, 'X-Forwarded-For': dirIp, 'X-Device-Fingerprint': dirFp },
      })
    ).json();
    const checkedSale = verifyDirState.state.data.sales.find((s) => s.id === 'sale-isi-own');
    assert.equal(checkedSale.totalPriceTzs, 25000000);
    assert.equal(checkedSale.customerName, 'Own Sale Client');
    assert.ok(verifyDirState.state.data.vehicles.length >= 1);
    assert.ok(verifyDirState.state.data.activityLogs.length >= 1);

    // 3. Shared Office Wi-Fi Isolation: User A fails 4 times on shared IP 10.10.0.88 -> User B on same IP still logs in!
    const sharedOfficeIp = '10.10.0.88';
    for (let i = 0; i < 4; i += 1) {
      await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': sharedOfficeIp, 'X-Device-Fingerprint': 'office_pc_juma' },
        body: JSON.stringify({ identifier: '0718444555', password: `WrongPass${i}!` }),
      });
    }
    const jumaLocked = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': sharedOfficeIp, 'X-Device-Fingerprint': 'office_pc_juma' },
      body: JSON.stringify({ identifier: '0718444555', password: 'JumaTemp2026!' }),
    });
    assert.equal(jumaLocked.status, 429);

    const colleagueOnSameWifi = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': sharedOfficeIp, 'X-Device-Fingerprint': 'office_pc_sales2' },
      body: JSON.stringify({ identifier: 'sales2', password: 'PrivateSales2026!' }),
    });
    assert.equal(colleagueOnSameWifi.status, 200);

    // 4. Full Encrypted Backup Decrypt & Restore Verification (state + documents + TRA invoices)
    const bkpRes = await fetch(`${BASE_URL}/api/backup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dirLogin.token}`, 'X-Forwarded-For': dirIp, 'X-Device-Fingerprint': dirFp },
    });
    assert.equal(bkpRes.status, 200);
    const bkpMeta = await bkpRes.json();
    assert.ok(bkpMeta.documentCount >= 1);
    assert.ok(bkpMeta.invoiceCount >= 1);

    const encEnvelope = JSON.parse(fs.readFileSync(path.join(backupDir, bkpMeta.backupFile), 'utf8'));
    const decrypted = decryptBackupPayload(encEnvelope, TEST_BACKUP_KEY);
    assert.equal(decrypted.backupSchemaVersion, 2);
    assert.ok(decrypted.documents['doc_police_evidence_001']);
    assert.ok(decrypted.invoices.some((inv) => inv.invoiceNo === 'INV-2026-TRA-001'));
  });

  it('restricts IT Support security view to staff-only (no bots/IP bans/backups) and enables Boss & IT Document Vault search', async () => {
    const itIp = '10.10.0.91';
    const itFp = 'it_vault_fp_001';
    const itLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': itIp, 'X-Device-Fingerprint': itFp },
      body: JSON.stringify({ identifier: 'amina.it@bingwamagariused.com', password: 'ItOfficer2026!' }),
    }).then((r) => r.json());
    assert.equal(itLogin.ok, true);

    // Trigger a bot/scanner probe so a ban: entry and MALICIOUS_UA_BLOCKED audit log exist
    await fetch(`${BASE_URL}/api/auth/status`, {
      headers: { 'User-Agent': 'sqlmap/1.7', 'X-Forwarded-For': '10.10.0.250' },
    });

    // IT Support security status MUST hide bot/scanner/IP bans while exposing server backup status
    const itSecRes = await fetch(`${BASE_URL}/api/admin/security/status`, {
      headers: { Authorization: `Bearer ${itLogin.token}`, 'X-Forwarded-For': itIp, 'X-Device-Fingerprint': itFp },
    });
    assert.equal(itSecRes.status, 200);
    const itSec = await itSecRes.json();
    assert.equal(itSec.scope, 'it_staff_only');
    assert.equal(itSec.encryptedBackupsEnabled, true);
    assert.equal(
      itSec.activeLockouts.some((l) => l.type === 'ban' || l.type === 'ip'),
      false
    );
    assert.equal(
      itSec.recentAudit.some((ev) => ev.event === 'MALICIOUS_UA_BLOCKED' || ev.event === 'SCANNER_IP_BANNED'),
      false
    );

    // IT Support CAN trigger encrypted server backups, but CANNOT unlock a bot IP ban
    const itBackupRes = await fetch(`${BASE_URL}/api/admin/security/backup-now`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${itLogin.token}`,
        'X-Forwarded-For': itIp,
        'X-Device-Fingerprint': itFp,
      },
      body: JSON.stringify({}),
    });
    assert.equal(itBackupRes.status, 200);

    const itBanUnlock = await fetch(`${BASE_URL}/api/admin/security/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${itLogin.token}`,
        'X-Forwarded-For': itIp,
        'X-Device-Fingerprint': itFp,
      },
      body: JSON.stringify({ key: 'ban:10.10.0.250' }),
    });
    assert.equal(itBanUnlock.status, 403);

    // IT Support CAN search the Document Vault by name/query
    const itDocsRes = await fetch(`${BASE_URL}/api/documents?q=police`, {
      headers: { Authorization: `Bearer ${itLogin.token}`, 'X-Forwarded-For': itIp, 'X-Device-Fingerprint': itFp },
    });
    assert.equal(itDocsRes.status, 200);
    const itDocs = await itDocsRes.json();
    assert.equal(itDocs.ok, true);
    assert.ok(itDocs.documents.some((d) => d.id === 'doc_police_evidence_001'));

    // Sales agent CANNOT list the full Document Vault (403)
    const salesLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.0.92', 'X-Device-Fingerprint': 'sales_vault_fp' },
      body: JSON.stringify({ identifier: 'sales2', password: 'PrivateSales2026!' }),
    }).then((r) => r.json());
    const salesDocsRes = await fetch(`${BASE_URL}/api/documents`, {
      headers: { Authorization: `Bearer ${salesLogin.token}`, 'X-Forwarded-For': '10.10.0.92', 'X-Device-Fingerprint': 'sales_vault_fp' },
    });
    assert.equal(salesDocsRes.status, 403);
  });
});
