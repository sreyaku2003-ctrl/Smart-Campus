# agent.md — AIVRM Smart CAMPUS Architecture & Working Guide

This document is the single-page reference for understanding, modifying, running, and verifying the **AIVRM Smart CAMPUS** repository.

---

## 1. Project Overview

- **Product:** AIVRM Smart CAMPUS (VAPS Knowledge Services / VAPS Technosoft Pvt. Ltd.)
- **Stack:** Node.js + Express (`express`, `cors`) with JSON file persistence and standalone HTML/JS/CSS frontends (no build step, no bundler).
- **Default Port:** `4000` (`PORT` env var supported; binds to `0.0.0.0` for LAN access).
- **Base Currency:** **INR (`₹`)** — single source of truth across config, backend, admin panel, quotes, proposals, invoices, and CRM estimates.

---

## 2. File & Directory Map

| Path | Purpose |
|---|---|
| `server.js` | Express server serving static HTML pages, public APIs, admin/CRM APIs, VMS lead sync + background retry worker (every 5s), and external Seamless API proxies. |
| `billing.js` | **Shared INR-native billing & config normalization module.** Handles legacy USD→INR migration, config clamping/validation (preserving `0` values), multi-currency display conversion from INR base, exact line-item-consistent billing calculation, and INR formatting. |
| `crm-analytics.js` | Telemetry event processor (`applyTelemetryEvent`), lead scoring/enrichment (`enrichLead`), and CRM dashboard computation (`computeCrmAnalytics`: 20 product metrics, 15 CRM metrics, 8 advanced analytics views). |
| `index.html` | Public onboarding & commercial app (10-step flow: Landing → Demo/Trial Choice → Institution Type → Institution Details → Add-ons → Plan Selection → Proposal → MOU Signing → Invoice → Account Created). Includes inline Help Assistant drawer. |
| `admin.html` | Protected Sales CRM & Admin console (`/admin` and `/crm`). Tabs: Sales CRM & Visitor Journeys, Demo Requests & VMS, Pricing & Plans (INR + live preview calculator + FX rates), Modules, Add-ons, Settings. |
| `config.json` | Live server configuration: `adminPassword`, `baseCurrency: "INR"`, `exchangeRates`, `pricing` (INR plans/caps/overages), `annualDiscountPct`, `taxPct`, `addonMonthlyINR`, `modules`, `addons`, `vmsConfig`. |
| `journeyLogs.json` | Persisted visitor session telemetry, events, onboarding state, server-verified `billingEstimate`, and CRM metadata. |
| `demoRequests.json` | Persisted 12-field Demo Requests (`ER-xxxxx`), acknowledgement email logs, trial associations, VMS sync status, and retry history. |
| `vmsLeads.json` | Local mirror/store for created VMS Presales leads (`VMS-LD-xxxxx`). |
| `institutions.json` | Persisted institution records created on Step 04 (`POST /api/institutions/sync`) and linked Admin signup status (`POST /api/auth/signup`). |
| `reports.json` | Implementation feedback reports submitted via `/api/submit-report` and shown at `/reports`. |
| `assets/vaps-knowledge-logo.png` | Local VAPS logo asset (note: `assets/vaps-logo.webp` does **not** exist; always use `/assets/vaps-knowledge-logo.png`). |
| `start.bat` | Windows launcher that runs `npm install` (if needed) and `node server.js` on port `4000`. |
| `AIVRM_Product_Dev_Checklist.docx` | Reference product developer checklist (15-step legacy roadmap). |

---

## 3. Running the App

```powershell
# Start server on http://localhost:4000 (and LAN IP)
npm start
# or directly:
node server.js
```

> **Important:** After editing `server.js`, `billing.js`, or `crm-analytics.js`, restart `node server.js` so Express reloads the changes.

### Web Pages
- `/` — Public onboarding & commercial app (`index.html`)
- `/admin` or `/crm` — Sales CRM & Admin panel (`admin.html`)
- `/reports` — Implementation reports dashboard (server-rendered HTML)
- `/health` — Server uptime/status JSON

---

## 4. API Routes & External Connections

### Public Routes
| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/config` | Returns normalized public config (`baseCurrency`, `exchangeRates`, `pricing`, `annualDiscountPct`, `taxPct`, `addonMonthlyINR`, `modules`, `addons`). Strips `adminPassword` and `vmsConfig`. |
| `POST` | `/api/billing/calculate` | Authoritative server-side INR-base billing calculation using `billing.js` and live `config.json`. Accepts `{ plan, billingCycle, currency, studentStrength, addonIds }`. |
| `POST` | `/api/journey/track` | Records step transitions/events into `journeyLogs.json`. When `journeyData.selectedPlan` is present, recomputes authoritative `billingEstimate` server-side via `billing.js`. |
| `POST` | `/api/demo-request` | Validates 12-field demo form, generates `ER-xxxxx`, checks existing trial accounts, syncs to VMS (internal or external webhook), queues automatic retries on failure. |
| `GET` | `/api/institutions` | Lists stored institutions (optionally filtered by `?sessionId=`). |
| `GET` | `/api/institutions/next-code` | Computes sequential institution code (`PREFIX-CITY-001`) across `institutions.json` and `journeyLogs.json`. |
| `POST` | `/api/institutions/sync` | Saves institution locally and forwards payload to `https://vaps-seamless-api.onrender.com/api/v1/dynamic-templates/institutions`. |
| `POST` | `/api/auth/signup` | Forwards Superadmin signup to `https://vaps-seamless-api.onrender.com/api/AuthFacade/signup` and links status onto the institution record. |
| `POST` | `/api/vms/leads` | Direct VMS Lead Creation API endpoint. |
| `POST` | `/api/submit-report` | Appends an implementation report to `reports.json`. |
| `GET` | `/api/reports` | Returns raw `reports.json` array. |

### Admin / CRM Routes (`x-admin-token` header required)
Auth token is obtained from `POST /api/admin/login` (base64 of `cfg.adminPassword`).

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/api/admin/login` | Validates password and returns `{ success, token }`. |
| `GET` | `/api/admin/config` | Returns full normalized config (including `vmsConfig`). |
| `POST` | `/api/admin/config` | Normalizes & saves config via `billing.js` (`normalizeConfig`), always preserves `adminPassword` from disk, and returns `{ success, config }`. |
| `POST` | `/api/admin/change-password` | Updates `adminPassword` (min 6 chars) and returns `{ success, newToken }`. |
| `GET` | `/api/journey/logs` | Returns all enriched visitor sessions (newest first). |
| `GET` | `/api/journey/analytics?range=` | Returns full 20 + 15 + 8 CRM metrics & lead list (`all`, `today`, `7d`, `30d`). |
| `PATCH` | `/api/journey/leads/:sessionId` | Updates CRM status, owner, follow-up date, notes, or `paymentCompleted`. |
| `DELETE` | `/api/journey/logs/:sessionId` | Deletes a single session log. |
| `GET` | `/api/admin/demo-requests` | Returns demo requests, VMS leads, summary counts, and presales stages. |
| `POST` | `/api/admin/demo-requests/:enquiryRef/retry` | Manually retries VMS sync for a demo request. |
| `PATCH` | `/api/admin/demo-requests/:enquiryRef/vms` | Updates VMS lead ID, status, presales stage, owner, notes, or resolves alert. |
| `DELETE` | `/api/admin/demo-requests/:enquiryRef` | Deletes a demo request and matching VMS lead. |

---

## 5. INR Pricing & Billing Architecture

### Single Source of Truth: `config.json` (INR Base)
All plan rates, overage rates, and add-on rates are stored natively in **INR (`₹`)**:

```json
{
  "baseCurrency": "INR",
  "exchangeRates": {
    "INR": 1,
    "USD": 85,
    "EUR": 92.39,
    "GBP": 107.59,
    "AED": 23.16
  },
  "pricing": {
    "trial": { "inrPerStudentMonth": 0,     "cap": 50,   "durationDays": 30,   "overageINR": 0 },
    "basic": { "inrPerStudentMonth": 102,   "cap": 500,  "durationDays": null, "overageINR": 34 },
    "pro":   { "inrPerStudentMonth": 178.5, "cap": 1500, "durationDays": null, "overageINR": 51 },
    "royal": { "inrPerStudentMonth": 297.5, "cap": null, "durationDays": null, "overageINR": 0 }
  },
  "annualDiscountPct": 20,
  "taxPct": 18,
  "addonMonthlyINR": 500
}
```

- **Legacy migration:** `normalizeConfig()` in `billing.js` automatically converts any legacy `usdPerStudentMonth` / `overageUSD` keys into `inrPerStudentMonth` / `overageINR` using `exchangeRates.USD` (default `85`) and drops the stale USD keys on save.
- **Exact parity with previous USD rates (at ₹85/USD):**
  - Basic: `$1.20` → `₹102`, overage `$0.40` → `₹34`
  - Pro: `$2.10` → `₹178.50`, overage `$0.60` → `₹51`
  - Royal: `$3.50` → `₹297.50`, unlimited cap
  - Trial: `₹0`, 50-student sandbox cap, 30 days
- **Add-ons (monthly per campus in INR):**
  - Transport Management: `₹500`
  - Hostel & Dormitory: `₹600`
  - WhatsApp Integration: `₹400`
  - Library Management: `₹450`
  - Asset Management: `₹500`
  - Classwork & Homework: `₹350`
  - Fallback when an add-on has no custom price: `config.addonMonthlyINR` (default `₹500`).
- **Zero-value preservation:** Always check `val !== undefined && val !== null && val !== ''` (never `val || default`) so `0%` discount, `0%` GST (tax-exempt), and `₹0` add-ons/plans work accurately everywhere.

### Multi-Currency Display Conversion
- `exchangeRates[code]` means **INR per 1 unit of foreign currency** (`INR` is always `1`).
- Formula: `amountInCurr = round2(amountInINR / exchangeRates[code])`.
- For `INR`, no division occurs (`INR / 1 === INR`), preventing floating-point drift.

### Billing Calculation Formula (`billing.js` & `index.html`)
1. `totalStrength`: parsed positive integer from `studentStrength`, or default `650` (`usedDefaultStrength: true`).
2. `billingMonths`: `12` if `annual`, `1` if `monthly`.
3. `discountFactor`: `1 - (annualDiscountPct / 100)` if `annual`, else `1`.
4. **Seats:**
   - `trial`: `baseSeats = min(totalStrength, trialCap)`, `overageSeats = 0`, all prices & tax strictly `0`.
   - `basic` / `pro` (or any plan with `cap > 0`):
     - If `totalStrength <= cap`: `baseSeats = totalStrength`, `overageSeats = 0`.
     - If `totalStrength > cap`: `baseSeats = cap`, `overageSeats = totalStrength - cap`.
   - `royal` (`cap === null`): `baseSeats = totalStrength`, `overageSeats = 0`.
5. **Line Totals (rounded to 2 decimals with `round2`):**
   - `baseMonthlyINR = round2(plan.inrPerStudentMonth * discountFactor)`
   - `overageMonthlyINR = overageSeats > 0 ? round2(plan.overageINR * discountFactor) : 0`
   - `basePeriodTotal = round2(baseSeats * convertFromINR(baseMonthlyINR, curr) * billingMonths)`
   - `overagePeriodTotal = round2(overageSeats * convertFromINR(overageMonthlyINR, curr) * billingMonths)`
   - `addonsPeriodTotal = sum(round2(convertFromINR(addon.priceINR, curr) * billingMonths))` (sum of each selected add-on's actual price, `0` on `trial`)
6. **Totals (guaranteed visually exact):**
   - `periodSubtotal = round2(basePeriodTotal + overagePeriodTotal + addonsPeriodTotal)`
   - `tax = trial ? 0 : round2(periodSubtotal * (taxPct / 100))`
   - `grandTotal = round2(periodSubtotal + tax)`
7. **INR Audit Totals:** Always computed alongside target currency (`basePeriodTotalINR`, `overagePeriodTotalINR`, `addonsPeriodTotalINR`, `periodSubtotalINR`, `taxINR`, `grandTotalINR`) and stored in `journeyLogs.json` `billingEstimate` so the CRM always reflects accurate INR deal values.

### Formatting Rules
- **INR:** Uses `en-IN` grouping (`₹11,13,840`, `₹2,02,867.20`, `₹1,713.60`). Integers omit `.00`; fractional paise show 2 decimals.
- **USD/EUR/GBP/AED:** Uses `en-US` grouping with 2 decimals (`$1,234.56`).

---

## 6. End-to-End Connection Flow

```
admin.html (Pricing / Add-ons / FX Rates)
   │  POST /api/admin/config
   ▼
server.js ──► billing.js (normalizeConfig) ──► config.json (INR base)
                                                   │
                 ┌─────────────────────────────────┴──────────────────────────────────┐
                 │ GET /api/config                                                    │ POST /api/billing/calculate
                 ▼                                                                    ▼
            index.html (live sync on init & commercial steps)              Authoritative server calculation
                 │                                                                    │
                 │ POST /api/journey/track (plan, cycle, curr, strength, addons)      │
                 └────────────────────────► server.js ────────────────────────────────┘
                                                │ recomputes billingEstimate (incl. grandTotalINR)
                                                ▼
                                         journeyLogs.json ──► crm-analytics.js ──► admin.html (Lead Drawer & CSV)
```

---

## 7. Known Gaps & Operational Notes

- **JSON file persistence:** All data is stored in flat JSON files (`journeyLogs.json`, `demoRequests.json`, `vmsLeads.json`, `institutions.json`, `reports.json`, `config.json`). Fine for prototype/internal deployments; concurrent multi-user production requires a database (see `AIVRM_Product_Dev_Checklist.docx`).
- **Admin authentication:** `adminPassword` is stored in plaintext in `config.json` and compared using a base64 token. Replace with hashed credentials + signed JWT/session tokens before public production exposure.
- **Invoice/Proposal PDF:** The `Download PDF` button on the Invoice screen is currently a placeholder `alert(...)`.
- **Testing hygiene:** Do not commit synthetic test records into `journeyLogs.json`, `demoRequests.json`, `vmsLeads.json`, `institutions.json`, or `reports.json`. Restore `config.json` if mutated during verification.
- **Windows PowerShell note:** Environment uses PowerShell 5.1 (use `;` instead of `&&` when chaining commands).
