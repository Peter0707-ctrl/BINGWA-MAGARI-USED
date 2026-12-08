# Bingwa Magari Used — Operations & Staff Portal (PWA)

Private internal operations portal for **Bingwa Wa Magari Used** (Magomeni, Dar es Salaam) featuring end-to-end Deal Pipeline, Vehicles & Key Custody, Cashless Sales & Lipa Polepole (Daily / Weekly / Monthly / Flexible with mandatory per-transaction receipts), Buy-In & Consignment, 50m GPS Attendance, Finance & Books, Yard Expenses, Daily & 365-Day Reports, IT Support, Staff RBAC, and an auto-updating Progressive Web App (PWA).

---

## 1. Quick Deployment on Railway (Recommended)

This repository is pre-configured via [`railway.json`](./railway.json) as a single Node.js web service serving both the **PWA frontend** (`dist/`) and the **secured backend API** (`/api/*`).

1. **Push repository to GitHub** (secrets and runtime data are excluded by `.gitignore`).
2. **Create a new Railway Project → Deploy from GitHub repo.**
   - Railway automatically runs `npm run build` and starts `npm start` (`node server/index.mjs`) with healthcheck `/api/health`.
3. **Add Railway PostgreSQL (Recommended)** — click **+ New → Database → PostgreSQL** in Railway and link `DATABASE_URL` to your web service (tables are created automatically on boot, with zero manual migrations).
4. **Attach a Persistent Volume** (mounted at `/data`) for local encrypted backup archives and audit logs.
5. **Add Environment Variables** in Railway → **Variables** (see [`.env.example`](./.env.example)):
   - `BINGWA_SESSION_SECRET` — generate a random secret with:
     ```bash
     node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
     ```
   - `BINGWA_BACKUP_ENCRYPTION_KEY` — separate random key for AES-256-GCM backup encryption.
   - `BINGWA_DATA_DIR=/data/state` & `BINGWA_BACKUP_DIR=/data/backups`
   - *(Optional)* **Off-Site Backups (Cloudflare R2 / AWS S3 / Backblaze B2):** set `BINGWA_S3_ENDPOINT`, `BINGWA_S3_BUCKET`, `BINGWA_S3_ACCESS_KEY_ID`, `BINGWA_S3_SECRET_ACCESS_KEY`.
   - *(Optional)* **Real-Time Security Alerts:** set `BINGWA_SECURITY_WEBHOOK_URL` (Slack, Discord, Telegram, or WhatsApp relay).
6. **Edge WAF & Anti-DDoS (Cloudflare — Recommended):**
   - Point your custom domain through **Cloudflare Proxy (Orange Cloud)** → enable **Bot Fight Mode** & **WAF Managed Rules**.
   - *(Optional)* Create a free **Cloudflare Turnstile** widget and add `BINGWA_TURNSTILE_SITE_KEY` + `BINGWA_TURNSTILE_SECRET_KEY` in Railway Variables to enable automatic invisible bot verification on Sign-In.
7. **Open your HTTPS URL** to complete **First-Run Production Setup** (~2 minutes).

---

## 2. Day-1 Client Handover Checklist

### Step A — First-Run Setup (Director / Boss)
1. Open the live HTTPS URL. Because there is **zero hardcoded demo data**, the portal opens on **First-Time Production Setup**.
2. Enter your **Office / Yard Name**, **Physical Address**, and tap **Use Current GPS** while standing at the yard (sets the 50m attendance geofence).
3. Create the **Primary Director / Boss Account** (email, phone, username, and a strong password: minimum 8 characters with letters and numbers).
4. Submit to initialize the workspace.

### Step B — Create Department Staff Accounts
1. Open **Staff & Access** (Director) or **IT Support & Assets** (IT) and add real employees:
   - **Customer Care / Secretary** (Front desk client intake & Lipa Polepole receipts)
   - **Sales Agents** (Sales Desk 1, 2, 3...)
   - **Vehicle Inspectors / Operations** (Yard inspection, PDI, garage, 30–45 day import clearing)
   - **Accountant / Finance Officer** (Deal costing, commissions, cashless books, overdue collections — can enable **2FA Authenticator** from the top-bar account menu)
   - **IT Support** (Password resets, office GPS settings, lockout unlocking, 2FA recovery, IT hardware tickets)
2. Copy the **one-time temporary password** banner immediately after creating each account and share privately with the employee.
3. Each employee will see a prompt upon first sign-in to set their own private password (click their name in the top bar anytime to change password or configure 2FA on non-Director accounts).

### Step C — Register Yard Stock & Install PWA on Staff Devices
1. Add current yard vehicles in **Vehicles & Keys** (make/model, plate, chassis, cost, selling price, photos, key holder, and document vault checkboxes).
2. **Install as App (PWA):**
   - **Android (Chrome) / Windows & Mac (Chrome / Edge):** Tap the **Install App** prompt or browser address bar install icon.
   - **iPhone / iPad (Safari):** Tap **Share → Add to Home Screen**.
3. **Automatic Updates:** Whenever you deploy an update to Railway, installed PWAs receive the update on refresh, show a compact **Update Now** notification card, and auto-update after 2 days if untouched.

---

## 3. Enterprise Security Controls

- **Zero Plaintext Passwords:** PBKDF2-SHA256 (`100,000` iterations + random 16-byte salt) on both client and server; password hashes and 2FA secrets are never sent over the API.
- **Strict 4-Attempt Brute-Force Lockout:** Account + IP + Device Fingerprint lock for **30 minutes** (HTTP `429`) on the 4th failed sign-in, persisted in PostgreSQL/disk, with live Admin Unlock controls for Director & IT Support.
- **Mobile-Safe Device Fingerprint Binding:** Session tokens (`HMAC-SHA256`, 8-hour shift TTL + 30-min idle timeout) are bound to a rotation-invariant, Wi-Fi↔4G-safe device fingerprint; stolen tokens replayed from another device are revoked immediately.
- **Shared Office PC Cache Wipe:** In server-connected mode, signing out or timing out automatically clears cached workspace state (`localStorage`) and document archives (`IndexedDB`) from the browser.
- **Row-Level RBAC & Privilege-Escalation Defense:** Server strips secret vehicle costs (`buyingPriceTzs`), Boss profits (`bossProfitTzs`), and other desks' private deals/leads/sales/attendance over the wire, and safely merges updates on `PUT /api/state` while blocking DevTools role/staff tampering.
- **Non-Boss 2FA (TOTP):** Optional Google/Microsoft Authenticator 2FA + 6 one-time recovery codes for Accountant, IT, and staff (Director/Boss accounts are explicitly exempted per management policy).
- **Anti-Bot & Scanner Defense:** Invisible honeypot field, minimum human submit timing, optional Cloudflare Turnstile verification, offensive scanner User-Agent blocking, 3-probe exploit IP auto-ban (60 min), `robots.txt` + `X-Robots-Tag: noindex`, CSRF `Origin` validation, and strict CSP/HSTS headers.
- **AES-256-GCM Encrypted & Off-Site Backups:** Daily automated backups encrypted at rest, with direct AWS SigV4 push to Cloudflare R2 / AWS S3 / Backblaze B2 and real-time security alert webhooks.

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
