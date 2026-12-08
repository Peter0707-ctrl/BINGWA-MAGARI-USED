# Bingwa Magari Used — Operations & Staff Portal (PWA)

Private internal operations portal for **Bingwa Wa Magari Used** (Magomeni, Dar es Salaam) featuring end-to-end Deal Pipeline, Vehicles & Key Custody, Cashless Sales & Lipa Polepole (Daily / Weekly / Monthly / Flexible with mandatory per-transaction receipts), Buy-In & Consignment, 50m GPS Attendance, Finance & Books, Yard Expenses, Daily & 365-Day Reports, IT Support, Staff RBAC, and an auto-updating Progressive Web App (PWA).

---

## 1. Quick Deployment on Railway (Recommended)

This repository is pre-configured via [`railway.json`](./railway.json) as a single Node.js web service serving both the **PWA frontend** (`dist/`) and the **secured backend API** (`/api/*`).

1. **Push repository to GitHub** (secrets and runtime data are excluded by `.gitignore`).
2. **Create a new Railway Project → Deploy from GitHub repo.**
   - Railway automatically runs `npm run build` and starts `npm start` (`node server/index.mjs`) with healthcheck `/api/health`.
3. **Attach a Persistent Volume** to the Railway service:
   - Mount path: `/data`
4. **Add Environment Variables** in Railway → **Variables** (see [`.env.example`](./.env.example)):
   - `BINGWA_SESSION_SECRET` — generate a random secret with:
     ```bash
     node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
     ```
   - `BINGWA_DATA_DIR=/data/state`
   - `BINGWA_BACKUP_DIR=/data/backups`
   - *(Optional)* `BINGWA_API_TOKEN` — for external backup automation.
5. **Open your Railway HTTPS URL** to complete **First-Run Production Setup** (takes ~2 minutes).

---

## 2. Day-1 Client Handover Checklist

### Step A — First-Run Setup (Director / Boss)
1. Open the live HTTPS URL. Because there is **zero hardcoded demo data**, the portal opens on **First-Time Production Setup**.
2. Enter your **Office / Yard Name**, **Physical Address**, and tap **Use Current GPS** while standing at the yard (sets the 50m attendance geofence).
3. Create the **Primary Director / Boss Account** (email, phone, username, and a strong password: minimum 8 characters with letters and numbers).
4. Submit to initialize the encrypted workspace.

### Step B — Create Department Staff Accounts
1. Open **Staff & Access** (Director) or **IT Support & Assets** (IT) and add real employees:
   - **Customer Care / Secretary** (Front desk client intake & Lipa Polepole receipts)
   - **Sales Agents** (Sales Desk 1, 2, 3...)
   - **Vehicle Inspectors / Operations** (Yard inspection, PDI, garage, 30–45 day import clearing)
   - **Accountant / Finance Officer** (Deal costing, commissions, cashless books, overdue collections)
   - **IT Support** (Password resets, office GPS settings, IT hardware tickets)
2. Copy the **one-time temporary password** banner immediately after creating each account and share privately with the employee.
3. Each employee will see a prompt upon first sign-in to set their own private password (click their name in the top bar anytime to change password).

### Step C — Register Yard Stock & Install PWA on Staff Devices
1. Add current yard vehicles in **Vehicles & Keys** (make/model, plate, chassis, cost, selling price, photos, key holder, and document vault checkboxes).
2. **Install as App (PWA):**
   - **Android (Chrome) / Windows & Mac (Chrome / Edge):** Tap the **Install App** prompt or browser address bar install icon.
   - **iPhone / iPad (Safari):** Tap **Share → Add to Home Screen**.
3. **Automatic Updates:** Whenever you deploy an update to Railway, installed PWAs receive the update on refresh, show a compact **Update Now** notification card, and auto-update after 2 days if untouched — without losing stored data.

---

## 3. Built-In Security Controls

- **Zero Plaintext Passwords:** PBKDF2-SHA256 (100,000 iterations, random 16-byte salt) on both client and server; password hashes are stripped from API responses.
- **Signed Expiring Sessions:** HMAC-SHA256 revocable 8-hour shift tokens on server + 30-minute client inactivity timeout (with 2-minute warning) + automatic session clear on browser close.
- **Brute-Force Protection:** Account and IP lockout (15 minutes, HTTP `429`) after 5 consecutive failed login attempts, plus API rate limiting.
- **Role-Based Access Control (RBAC):** Secret vehicle costs & net profits are restricted to authorized roles; revoked staff are blocked immediately across active sessions.
- **Strict Security Headers:** `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and HSTS over HTTPS.
- **Multi-Device Cloud Sync:** Authenticated Railway sessions auto-sync changes across devices with optimistic concurrency checks (`409` conflict alert prevents overwriting another staff member's work).

---

## 4. Local Development & Verification Commands

```bash
npm install
npm run dev      # Local frontend development server
npm run build    # TypeScript check + production PWA build (stamps dist/version.json & dist/sw.js)
npm start        # Run production server locally (serves dist/ + /api/* on PORT 4000)
npm test         # Run automated security & backend integration test suite
npm run lint     # Static analysis check (oxlint)
```
