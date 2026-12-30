const express = require('express');
const fs = require('fs');
const path = require('path');
const cors = require('cors');
const os = require('os');
const {
  applyTelemetryEvent,
  enrichLead,
  computeCrmAnalytics
} = require('./crm-analytics');
const {
  DEFAULT_BASE_CURRENCY,
  DEFAULT_EXCHANGE_RATES,
  DEFAULT_PRICING_INR,
  normalizeConfig,
  calculateBilling
} = require('./billing');

const app = express();
const PORT = process.env.PORT || 4000;

// ── File paths ────────────────────────────────────────────────────────────────
const REPORTS_FILE = path.join(__dirname, 'reports.json');
const CONFIG_FILE = path.join(__dirname, 'config.json');
const JOURNEY_LOGS_FILE = path.join(__dirname, 'journeyLogs.json');
const DEMO_REQUESTS_FILE = path.join(__dirname, 'demoRequests.json');
const VMS_LEADS_FILE = path.join(__dirname, 'vmsLeads.json');
const INSTITUTIONS_FILE = path.join(__dirname, 'institutions.json');

const VMS_PRESALES_STAGES = [
  'Lead Verification',
  'Lead Assignment / Transfer',
  'Demo Scheduling',
  'Demo Update',
  'Lead Follow-up',
  'Quotation Request',
  'Quotation Approval',
  'Negotiation & Approval',
  'Lead Conversion / Closure'
];

const DEFAULT_VMS_CONFIG = {
  enabled: true,
  mode: 'internal',
  externalApiUrl: '',
  apiKey: '',
  leadSource: 'Website',
  maxRetries: 3,
  retryDelaySeconds: 15,
  timeoutMs: 5000,
  simulateFailure: false
};

// ── Default config (written if config.json is missing) ───────────────────────
const DEFAULT_CONFIG = {
  adminPassword: 'vaps@admin2026',
  baseCurrency: DEFAULT_BASE_CURRENCY,
  exchangeRates: { ...DEFAULT_EXCHANGE_RATES },
  pricing: {
    trial: { ...DEFAULT_PRICING_INR.trial },
    basic: { ...DEFAULT_PRICING_INR.basic },
    pro:   { ...DEFAULT_PRICING_INR.pro },
    royal: { ...DEFAULT_PRICING_INR.royal }
  },
  annualDiscountPct: 20,
  taxPct: 18,
  addonMonthlyINR: 500,
  modules: [
    { id: 'pre_admission_admission', name: 'Pre-Admission & Admission', enabled: true, icon: '📝', badge: 'Admissions Suite', desc: 'Inquiries, online forms, merit & enrollment.' },
    { id: 'fees', name: 'Fees & Payments', enabled: true, icon: '💳', badge: 'Finance & Accounts', desc: 'Fee rules, online payments & receipts.' },
    { id: 'exam', name: 'Exam Management', enabled: true, icon: '📊', badge: 'Academics & Grading', desc: 'Schedules, marks entry & report cards.' },
    { id: 'hrms', name: 'HRMS & Payroll', enabled: true, icon: '👥', badge: 'Staff & Payroll', desc: 'Biometric attendance, leaves & payroll.' },
    { id: 'portals_dashboards', name: 'Portals & Dashboards', enabled: true, icon: '🖥️', badge: 'Portals & Dashboards', desc: 'Student, parent & staff role-based portals.' }
  ],
  addons: [
    { id: 'transport', name: 'Transport Management', priceINR: 500, enabled: true, icon: '🚌', badge: 'Fleet & GPS', desc: 'Bus routes, live GPS & alerts.' },
    { id: 'hostel', name: 'Hostel & Dormitory', priceINR: 600, enabled: true, icon: '🏠', badge: 'Residency', desc: 'Rooms, mess billing & gate passes.' },
    { id: 'whatsapp', name: 'WhatsApp Integration', priceINR: 400, enabled: true, icon: '💬', badge: 'Instant Comms', desc: 'Fee receipts, alerts & broadcasts.' },
    { id: 'library', name: 'Library Management', priceINR: 450, enabled: true, icon: '📚', badge: 'Catalog & Barcode', desc: 'Catalog, barcode/RFID & fines.' },
    { id: 'assetManagement', name: 'Asset Management', priceINR: 500, enabled: true, icon: '🗃️', badge: 'Fixed Assets & IT', desc: 'Inventory, lab upkeep & warranties.' },
    { id: 'classworkHomework', name: 'Classwork & Homework', priceINR: 350, enabled: true, icon: '📓', badge: 'Digital Academics', desc: 'Daily tasks, submissions & grading.' }
  ],
  vmsConfig: { ...DEFAULT_VMS_CONFIG }
};

// ── Helper: load/save JSON files ─────────────────────────────────────────────
function loadJSON(filePath, fallback) {
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2));
    return fallback;
  }
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
  catch (e) { return fallback; }
}
function saveJSON(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}
function loadConfig() {
  const raw = loadJSON(CONFIG_FILE, DEFAULT_CONFIG);
  const cfg = normalizeConfig(raw, DEFAULT_CONFIG);
  cfg.vmsConfig = { ...DEFAULT_VMS_CONFIG, ...(cfg.vmsConfig || {}) };
  return cfg;
}
function loadJourneyLogs() { return loadJSON(JOURNEY_LOGS_FILE, []); }
function loadReports() { return loadJSON(REPORTS_FILE, []); }
function loadDemoRequests() { return loadJSON(DEMO_REQUESTS_FILE, []); }
function loadVmsLeads() { return loadJSON(VMS_LEADS_FILE, []); }
function loadInstitutions() { return loadJSON(INSTITUTIONS_FILE, []); }

// ── Demo Request & VMS Presales Helpers ──────────────────────────────────────
function generateUniqueRef(prefix, existingArr, field) {
  const used = new Set((existingArr || []).map(item => item && item[field]).filter(Boolean));
  for (let i = 0; i < 30; i++) {
    const num = Math.floor(10000 + Math.random() * 90000);
    const ref = `${prefix}${num}`;
    if (!used.has(ref)) return ref;
  }
  return `${prefix}${String(Date.now()).slice(-6)}`;
}

function normalizePhoneDigits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function validateDemoRequestPayload(body) {
  const b = body || {};
  const errors = {};

  const contactPerson = String(b.contactPerson || '').trim();
  const email = String(b.email || '').trim();
  const mobile = String(b.mobile || '').trim();
  const institutionName = String(b.institutionName || '').trim();
  const institutionType = String(b.institutionType || '').trim();
  const location = String(b.location || '').trim();
  const studentStrength = Number(b.studentStrength);
  const modulesOfInterest = Array.isArray(b.modulesOfInterest)
    ? b.modulesOfInterest.map(m => String(m).trim()).filter(Boolean)
    : [];
  const preferredDate = String(b.preferredDate || '').trim();
  const preferredTime = String(b.preferredTime || '').trim();
  const timeZone = String(b.timeZone || '').trim();
  const comments = String(b.comments || '').trim();
  const privacyConsent = b.privacyConsent === true;

  if (contactPerson.length < 2) errors.contactPerson = 'Contact person name is required (min 2 characters).';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'Please enter a valid email address.';

  const phoneDigits = mobile.replace(/\D/g, '');
  if (!/^\+?[\d\s\-()]{7,20}$/.test(mobile) || phoneDigits.length < 7 || phoneDigits.length > 15) {
    errors.mobile = 'Please enter a valid mobile number (7–15 digits).';
  }

  if (institutionName.length < 2) errors.institutionName = 'Institution name is required.';
  if (!institutionType) errors.institutionType = 'Please select an institution type.';
  if (location.length < 2) errors.location = 'Location (City / State / Country) is required.';
  if (!Number.isFinite(studentStrength) || studentStrength < 1 || studentStrength > 500000) {
    errors.studentStrength = 'Please enter a valid number of students (1 or more).';
  }
  if (modulesOfInterest.length === 0) errors.modulesOfInterest = 'Please select at least one module of interest.';

  if (!/^\d{4}-\d{2}-\d{2}$/.test(preferredDate)) {
    errors.preferredDate = 'Please select a valid preferred demo date.';
  } else {
    const todayStr = new Date().toISOString().slice(0, 10);
    if (preferredDate < todayStr) {
      errors.preferredDate = 'Preferred demo date cannot be in the past.';
    }
  }
  if (!preferredTime) errors.preferredTime = 'Please select a preferred demo time.';
  if (!timeZone) errors.timeZone = 'Please select your time zone.';
  if (!privacyConsent) errors.privacyConsent = 'You must acknowledge and accept the Privacy Policy.';

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    sanitized: {
      contactPerson,
      email,
      mobile,
      institutionName,
      institutionType,
      location,
      studentStrength: Math.round(studentStrength) || 0,
      modulesOfInterest,
      preferredDate,
      preferredTime,
      timeZone,
      comments,
      privacyConsent
    }
  };
}

function findExistingTrialAccount(email, logs) {
  const normEmail = String(email || '').trim().toLowerCase();
  if (!normEmail) return { found: false };
  const arr = Array.isArray(logs) ? logs : [];
  for (let i = arr.length - 1; i >= 0; i--) {
    const l = arr[i];
    if (!l) continue;
    const accEmail = String(l.accountEmail || '').trim().toLowerCase();
    const conEmail = String(l.contactEmail || '').trim().toLowerCase();
    if (accEmail !== normEmail && conEmail !== normEmail) continue;

    const hasTrial = Boolean(
      l.isAccountCreated ||
      l.entryPath === 'trial' ||
      l.selectedPlan === 'trial' ||
      (l.milestones && l.milestones.trialStartedAt) ||
      (Array.isArray(l.steps) && l.steps.includes('free_access'))
    );
    if (hasTrial) {
      const slug = (l.institutionName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      return {
        found: true,
        trialSessionId: l.sessionId,
        accountEmail: l.accountEmail || l.contactEmail || email,
        institutionName: l.institutionName || null,
        accountSubdomain: l.accountSubdomain || (slug ? `https://${slug}.vaps.smartcampus.io` : null),
        trialPlan: l.selectedPlan || 'trial',
        trialCreatedAt: (l.milestones && l.milestones.trialStartedAt) || l.startedAt || null
      };
    }
  }
  return { found: false };
}

function syncDemoRequestToJourneyLogs(enquiry, ip, isDuplicateAttempt = false) {
  const logs = loadJourneyLogs();
  const targetSessionId = enquiry.sessionId || `sess_demo_${enquiry.enquiryRef}`;
  const idx = logs.findIndex(l => l.sessionId === targetSessionId);
  const now = new Date().toISOString();

  const updated = applyTelemetryEvent(idx === -1 ? null : logs[idx], {
    sessionId: targetSessionId,
    visitorId: enquiry.visitorId || targetSessionId,
    stepId: 'demo_choice',
    eventType: isDuplicateAttempt ? 'demo_request_duplicate' : 'demo_request_submitted',
    eventMeta: {
      enquiryRef: enquiry.enquiryRef,
      vmsLeadId: enquiry.vmsLeadId || null,
      vmsStatus: enquiry.vmsStatus,
      preferredDate: enquiry.preferredDate,
      preferredTime: enquiry.preferredTime
    },
    sourceInfo: enquiry.sourceInfo || { channel: 'Website Demo Request', referrer: '', utmSource: '', utmMedium: '', utmCampaign: '' },
    journeyData: {
      entryPath: 'demo',
      demoType: 'request_demo',
      institutionName: enquiry.institutionName,
      institutionType: enquiry.institutionType,
      studentStrength: enquiry.studentStrength,
      contactPerson: enquiry.contactPerson,
      contactEmail: enquiry.email,
      contactPhone: enquiry.mobile,
      location: enquiry.location,
      modulesOfInterest: enquiry.modulesOfInterest,
      preferredDemoDate: enquiry.preferredDate,
      preferredDemoTime: enquiry.preferredTime,
      timeZone: enquiry.timeZone,
      demoComments: enquiry.comments,
      privacyConsent: enquiry.privacyConsent,
      demoRequestRef: enquiry.enquiryRef,
      vmsLeadId: enquiry.vmsLeadId || null,
      vmsSyncStatus: enquiry.vmsStatus,
      presalesStage: enquiry.presalesStage || 'Lead Verification',
      trialAssociation: enquiry.trialAssociation || { found: false }
    }
  }, ip || enquiry.ip || 'unknown', now);

  if (!updated.crm) updated.crm = { status: 'New', owner: '', followUpDate: null, notes: [], updatedAt: null };
  if (updated.crm.status === 'New' && enquiry.vmsStatus === 'Successfully Created') {
    updated.crm.status = 'Demo Scheduled';
    updated.crm.followUpDate = enquiry.preferredDate || updated.crm.followUpDate;
  }
  if (!Array.isArray(updated.crm.notes)) updated.crm.notes = [];

  if (isDuplicateAttempt) {
    updated.crm.notes.unshift({
      text: `Duplicate Demo Request (${enquiry.enquiryRef}) submitted for existing VMS Lead ${enquiry.vmsLeadId || '—'}. Preferred slot: ${enquiry.preferredDate} ${enquiry.preferredTime} (${enquiry.timeZone}).`,
      ts: now
    });
  } else if (enquiry.vmsStatus === 'Successfully Created') {
    updated.crm.notes.unshift({
      text: `Demo Request ${enquiry.enquiryRef} synced to VMS (${enquiry.vmsLeadId}). Modules: ${(enquiry.modulesOfInterest || []).join(', ')}. Slot: ${enquiry.preferredDate} ${enquiry.preferredTime} (${enquiry.timeZone}).`,
      ts: now
    });
  } else if (enquiry.vmsStatus === 'Manual Intervention Required') {
    updated.crm.status = 'Follow-up Required';
    updated.crm.notes.unshift({
      text: `ALERT: Demo Request ${enquiry.enquiryRef} failed VMS sync after ${enquiry.retryCount} retries. Manual intervention required.`,
      ts: now
    });
  }
  updated.crm.updatedAt = now;

  if (idx === -1) logs.push(updated);
  else logs[idx] = updated;
  saveJSON(JOURNEY_LOGS_FILE, logs);
}

async function processVmsLeadCreation(enquiry, vmsCfg) {
  const cfg = { ...DEFAULT_VMS_CONFIG, ...(vmsCfg || {}) };

  if (cfg.simulateFailure) {
    return {
      outcome: 'error',
      errorType: 'Service/Validation/Timeout',
      message: 'VMS Presales Lead API unavailable (simulated service/timeout error).'
    };
  }

  // Optional external VMS webhook proxy
  if (cfg.mode === 'external' && cfg.externalApiUrl) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Number(cfg.timeoutMs) || 5000);
      const resp = await fetch(cfg.externalApiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(cfg.apiKey ? { 'Authorization': `Bearer ${cfg.apiKey}`, 'x-api-key': cfg.apiKey } : {})
        },
        body: JSON.stringify({
          enquiryRef: enquiry.enquiryRef,
          leadSource: cfg.leadSource || 'Website',
          contactPerson: enquiry.contactPerson,
          email: enquiry.email,
          mobile: enquiry.mobile,
          institutionName: enquiry.institutionName,
          institutionType: enquiry.institutionType,
          location: enquiry.location,
          studentStrength: enquiry.studentStrength,
          modulesOfInterest: enquiry.modulesOfInterest,
          preferredDate: enquiry.preferredDate,
          preferredTime: enquiry.preferredTime,
          timeZone: enquiry.timeZone,
          comments: enquiry.comments,
          trialAssociation: enquiry.trialAssociation
        }),
        signal: controller.signal
      });
      clearTimeout(timer);

      if (!resp.ok) {
        return {
          outcome: 'error',
          errorType: 'Service/Validation/Timeout',
          message: `External VMS API returned HTTP ${resp.status}.`
        };
      }
      const extData = await resp.json().catch(() => ({}));
      if (extData.duplicate || extData.status === 'Duplicate') {
        return {
          outcome: 'duplicate',
          existingLeadId: extData.existingLeadId || extData.leadId || 'EXT-DUP',
          existingEnquiryRef: extData.existingEnquiryRef || null,
          message: extData.message || 'Enquiry already registered'
        };
      }
      const extLeadId = extData.leadId || generateUniqueRef('VMS-LD-', loadVmsLeads(), 'leadId');
      // Mirror into local VMS Presales store for /admin visibility
      const leads = loadVmsLeads();
      leads.push({
        leadId: extLeadId,
        enquiryRef: enquiry.enquiryRef,
        leadSource: cfg.leadSource || 'Website',
        contactPerson: enquiry.contactPerson,
        email: enquiry.email,
        mobile: enquiry.mobile,
        institutionName: enquiry.institutionName,
        institutionType: enquiry.institutionType,
        location: enquiry.location,
        studentStrength: enquiry.studentStrength,
        modulesOfInterest: enquiry.modulesOfInterest,
        preferredDate: enquiry.preferredDate,
        preferredTime: enquiry.preferredTime,
        timeZone: enquiry.timeZone,
        comments: enquiry.comments,
        trialAssociation: enquiry.trialAssociation,
        presalesStage: 'Lead Verification',
        owner: '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      saveJSON(VMS_LEADS_FILE, leads);
      return { outcome: 'success', leadId: extLeadId, presalesStage: 'Lead Verification' };
    } catch (err) {
      return {
        outcome: 'error',
        errorType: 'Service/Validation/Timeout',
        message: err && err.name === 'AbortError'
          ? 'External VMS Lead Creation API timed out.'
          : (`External VMS API error: ${(err && err.message) || 'Network failure'}`)
      };
    }
  }

  // Built-in VMS Presales Processing (Validates lead data, checks duplicates, creates lead)
  if (!enquiry.email || !enquiry.mobile || !enquiry.contactPerson || !enquiry.institutionName) {
    return {
      outcome: 'error',
      errorType: 'Service/Validation/Timeout',
      message: 'VMS validation failed: missing mandatory lead fields.'
    };
  }

  const vmsLeads = loadVmsLeads();
  const normEmail = enquiry.email.trim().toLowerCase();
  const normPhone = normalizePhoneDigits(enquiry.mobile);

  const duplicateLead = vmsLeads.find(l => {
    if (!l || l.enquiryRef === enquiry.enquiryRef) return false;
    const eMatch = String(l.email || '').trim().toLowerCase() === normEmail;
    const pMatch = normPhone.length >= 7 && normalizePhoneDigits(l.mobile) === normPhone;
    return eMatch || pMatch;
  });

  if (duplicateLead) {
    return {
      outcome: 'duplicate',
      existingLeadId: duplicateLead.leadId,
      existingEnquiryRef: duplicateLead.enquiryRef,
      message: 'Enquiry already registered'
    };
  }

  const now = new Date().toISOString();
  const leadId = generateUniqueRef('VMS-LD-', vmsLeads, 'leadId');
  vmsLeads.push({
    leadId,
    enquiryRef: enquiry.enquiryRef,
    leadSource: cfg.leadSource || 'Website',
    contactPerson: enquiry.contactPerson,
    email: enquiry.email,
    mobile: enquiry.mobile,
    institutionName: enquiry.institutionName,
    institutionType: enquiry.institutionType,
    location: enquiry.location,
    studentStrength: enquiry.studentStrength,
    modulesOfInterest: enquiry.modulesOfInterest,
    preferredDate: enquiry.preferredDate,
    preferredTime: enquiry.preferredTime,
    timeZone: enquiry.timeZone,
    comments: enquiry.comments,
    trialAssociation: enquiry.trialAssociation,
    presalesStage: 'Lead Verification',
    owner: '',
    createdAt: now,
    updatedAt: now
  });
  saveJSON(VMS_LEADS_FILE, vmsLeads);

  return { outcome: 'success', leadId, presalesStage: 'Lead Verification' };
}

let retrySweepActive = false;
async function runVmsRetrySweep() {
  if (retrySweepActive) return;
  retrySweepActive = true;
  try {
    const requests = loadDemoRequests();
    const cfg = loadConfig();
    const vmsCfg = cfg.vmsConfig || DEFAULT_VMS_CONFIG;
    const nowMs = Date.now();
    let changed = false;

    for (let i = 0; i < requests.length; i++) {
      const reqItem = requests[i];
      if (!reqItem || reqItem.vmsStatus !== 'Pending Retry') continue;
      if (reqItem.nextRetryAt && reqItem.nextRetryAt > nowMs) continue;

      const nextAttempt = (reqItem.retryCount || 0) + 1;
      const maxRetries = Number(reqItem.maxRetries ?? vmsCfg.maxRetries ?? 3);
      const vmsRes = await processVmsLeadCreation(reqItem, vmsCfg);
      const nowIso = new Date().toISOString();

      reqItem.retryCount = nextAttempt;
      if (!Array.isArray(reqItem.retryHistory)) reqItem.retryHistory = [];

      if (vmsRes.outcome === 'success') {
        reqItem.vmsStatus = 'Successfully Created';
        reqItem.vmsLeadId = vmsRes.leadId;
        reqItem.presalesStage = vmsRes.presalesStage || 'Lead Verification';
        reqItem.nextRetryAt = null;
        reqItem.lastError = null;
        reqItem.retryHistory.push({ attempt: nextAttempt, ts: nowIso, result: 'Success', leadId: vmsRes.leadId });
        syncDemoRequestToJourneyLogs(reqItem, reqItem.ip, false);
      } else if (vmsRes.outcome === 'duplicate') {
        reqItem.vmsStatus = 'Duplicate';
        reqItem.vmsLeadId = vmsRes.existingLeadId;
        reqItem.duplicateOf = vmsRes.existingEnquiryRef || null;
        reqItem.nextRetryAt = null;
        reqItem.lastError = null;
        reqItem.retryHistory.push({ attempt: nextAttempt, ts: nowIso, result: 'Duplicate', leadId: vmsRes.existingLeadId });
        syncDemoRequestToJourneyLogs(reqItem, reqItem.ip, true);
      } else {
        reqItem.lastError = vmsRes.message;
        reqItem.retryHistory.push({ attempt: nextAttempt, ts: nowIso, result: 'Failed', error: vmsRes.message });
        if (nextAttempt >= maxRetries) {
          reqItem.vmsStatus = 'Manual Intervention Required';
          reqItem.nextRetryAt = null;
          reqItem.adminNotification = {
            notified: true,
            notifiedAt: nowIso,
            resolved: false,
            reason: `Automatic VMS sync failed after ${nextAttempt} attempt(s): ${vmsRes.message}`
          };
          console.warn(`[VMS ALERT] ${reqItem.enquiryRef} exhausted ${nextAttempt} retries — Admin manual intervention required.`);
          syncDemoRequestToJourneyLogs(reqItem, reqItem.ip, false);
        } else {
          const delaySec = Math.max(3, Number(vmsCfg.retryDelaySeconds) || 15);
          reqItem.nextRetryAt = Date.now() + delaySec * 1000;
        }
      }
      reqItem.updatedAt = nowIso;
      changed = true;
    }

    if (changed) saveJSON(DEMO_REQUESTS_FILE, requests);
  } catch (e) {
    console.error('VMS retry sweep error:', e);
  } finally {
    retrySweepActive = false;
  }
}

// ── Admin auth middleware ─────────────────────────────────────────────────────
function requireAdmin(req, res, next) {
  const token = req.headers['x-admin-token'] || req.query.token || '';
  const cfg = loadConfig();
  const expected = Buffer.from(cfg.adminPassword).toString('base64');
  if (token !== expected) return res.status(401).json({ error: 'Unauthorized — invalid admin token.' });
  next();
}

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(__dirname));

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC ROUTES
// ─────────────────────────────────────────────────────────────────────────────

// Main app
app.get('/', (req, res) => {
  const p = path.join(__dirname, 'index.html');
  fs.existsSync(p) ? res.sendFile(p) : res.status(404).send('index.html not found.');
});

// ── GET /api/config — public config (prices, modules, addons) ────────────────
app.get('/api/config', (req, res) => {
  const cfg = loadConfig();
  // Strip admin password & private VMS secrets from public response
  const { adminPassword, vmsConfig, ...pub } = cfg;
  res.json(pub);
});

// ── POST /api/billing/calculate — authoritative INR-base billing calculation ─
app.post('/api/billing/calculate', (req, res) => {
  const cfg = loadConfig();
  const b = req.body || {};
  const estimate = calculateBilling(cfg, {
    plan: b.plan,
    billingCycle: b.billingCycle,
    currency: b.currency || cfg.baseCurrency || 'INR',
    studentStrength: b.studentStrength,
    addonIds: Array.isArray(b.addonIds) ? b.addonIds : (Array.isArray(b.addons) ? b.addons : [])
  });
  res.json(estimate);
});

// ── POST /api/submit-report ───────────────────────────────────────────────────
app.post('/api/submit-report', (req, res) => {
  const { name, department, role, suggestions } = req.body;
  if (!name || !department || !role || !suggestions)
    return res.status(400).json({ error: 'Name, Department, Role and Suggestions are required.' });

  const record = {
    id: Date.now(),
    submittedAt: new Date().toISOString(),
    name: name.trim(),
    department: department.trim(),
    role,
    suggestions: suggestions.trim()
  };
  const data = loadReports();
  data.push(record);
  saveJSON(REPORTS_FILE, data);
  console.log(`[${record.submittedAt}] Report by ${record.name} (${record.role})`);
  res.json({ success: true, id: record.id });
});

// ── GET /api/reports — raw JSON ───────────────────────────────────────────────
app.get('/api/reports', (req, res) => res.json(loadReports()));

// ── POST /api/journey/track — visitor step & CRM telemetry tracking ──────────
app.post('/api/journey/track', (req, res) => {
  try {
    const payload = req.body || {};
    const { sessionId, stepId, eventType } = payload;
    if (!sessionId || (!stepId && !eventType)) return res.json({ ok: true });

    const logs = loadJourneyLogs();
    const idx = logs.findIndex(l => l.sessionId === sessionId);
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    const now = new Date().toISOString();

    // Server-verify billingEstimate from authoritative config.json whenever a plan is selected
    const jd = payload.journeyData;
    if (jd && typeof jd === 'object' && jd.selectedPlan) {
      const cfg = loadConfig();
      const est = calculateBilling(cfg, {
        plan: jd.selectedPlan,
        billingCycle: jd.billingCycle || 'annual',
        currency: jd.currency || cfg.baseCurrency || 'INR',
        studentStrength: jd.studentStrength,
        addonIds: Array.isArray(jd.addons) ? jd.addons : []
      });
      jd.billingEstimate = {
        baseCurrency: est.baseCurrency,
        currencyCode: est.currencyCode,
        billingCycle: est.billingCycle,
        studentStrengthUsed: est.totalStrength,
        usedDefaultStrength: est.usedDefaultStrength,
        baseSeats: est.baseSeats,
        overageSeats: est.overageSeats,
        discountPct: est.discountPct,
        taxPct: est.taxPct,
        basePeriodTotal: est.basePeriodTotal,
        overagePeriodTotal: est.overagePeriodTotal,
        addonsPeriodTotal: est.addonsPeriodTotal,
        periodSubtotal: est.periodSubtotal,
        tax: est.tax,
        grandTotal: est.grandTotal,
        periodSubtotalINR: est.periodSubtotalINR,
        taxINR: est.taxINR,
        grandTotalINR: est.grandTotalINR
      };
    }

    const updated = applyTelemetryEvent(idx === -1 ? null : logs[idx], payload, ip, now);
    if (idx === -1) logs.push(updated);
    else logs[idx] = updated;

    saveJSON(JOURNEY_LOGS_FILE, logs);
  } catch (e) { /* never block visitor */ }
  res.json({ ok: true });
});

// ── POST /api/demo-request — AIVRM Demo Request Form (12 Fields + Privacy Consent)
app.post('/api/demo-request', async (req, res) => {
  try {
    const validation = validateDemoRequestPayload(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: 'Please correct the highlighted validation errors.',
        errors: validation.errors
      });
    }

    const cfg = loadConfig();
    const vmsCfg = cfg.vmsConfig || DEFAULT_VMS_CONFIG;
    const requests = loadDemoRequests();
    const logs = loadJourneyLogs();
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    const now = new Date().toISOString();

    const enquiryRef = generateUniqueRef('ER-', requests, 'enquiryRef');
    const trialAssociation = findExistingTrialAccount(validation.sanitized.email, logs);

    const acknowledgementEmail = {
      sent: true,
      to: validation.sanitized.email,
      subject: `AIVRM Smart CAMPUS — Enquiry Received (${enquiryRef})`,
      bodySummary: `Dear ${validation.sanitized.contactPerson}, thank you for requesting a live demo for ${validation.sanitized.institutionName}. Your unique Enquiry Reference is ${enquiryRef}. Preferred slot: ${validation.sanitized.preferredDate} at ${validation.sanitized.preferredTime} (${validation.sanitized.timeZone}).`,
      sentAt: now
    };

    const enquiry = {
      enquiryRef,
      ...validation.sanitized,
      sessionId: (req.body && req.body.sessionId) || null,
      visitorId: (req.body && req.body.visitorId) || null,
      sourceInfo: (req.body && req.body.sourceInfo) || { channel: 'Website Demo Request' },
      leadSource: vmsCfg.leadSource || 'Website',
      ip,
      submittedAt: now,
      updatedAt: now,
      enquiryStatus: 'Enquiry Received',
      acknowledgementEmail,
      trialAssociation,
      vmsStatus: 'Pending',
      vmsLeadId: null,
      duplicateOf: null,
      presalesStage: 'Lead Verification',
      retryCount: 0,
      maxRetries: Number(vmsCfg.maxRetries ?? 3),
      nextRetryAt: null,
      lastError: null,
      retryHistory: [],
      adminNotification: { notified: false, resolved: false }
    };

    // Phase 5: Submit enquiry to VMS Lead Creation API (Lead Source: Website)
    const vmsRes = await processVmsLeadCreation(enquiry, vmsCfg);

    if (vmsRes.outcome === 'success') {
      enquiry.vmsStatus = 'Successfully Created';
      enquiry.vmsLeadId = vmsRes.leadId;
      enquiry.presalesStage = vmsRes.presalesStage || 'Lead Verification';
      requests.push(enquiry);
      saveJSON(DEMO_REQUESTS_FILE, requests);
      syncDemoRequestToJourneyLogs(enquiry, ip, false);

      return res.json({
        success: true,
        enquiryRef,
        enquiryStatus: 'Enquiry Received',
        vmsStatus: enquiry.vmsStatus,
        vmsLeadId: enquiry.vmsLeadId,
        isDuplicate: false,
        trialAssociation,
        acknowledgementEmail,
        presalesStage: enquiry.presalesStage,
        message: 'Enquiry Received'
      });
    }

    if (vmsRes.outcome === 'duplicate') {
      enquiry.vmsStatus = 'Duplicate';
      enquiry.vmsLeadId = vmsRes.existingLeadId;
      enquiry.duplicateOf = vmsRes.existingEnquiryRef || null;
      requests.push(enquiry);
      saveJSON(DEMO_REQUESTS_FILE, requests);
      syncDemoRequestToJourneyLogs(enquiry, ip, true);

      return res.json({
        success: true,
        enquiryRef,
        enquiryStatus: 'Enquiry Received',
        vmsStatus: 'Duplicate',
        vmsLeadId: vmsRes.existingLeadId,
        existingLeadId: vmsRes.existingLeadId,
        existingEnquiryRef: vmsRes.existingEnquiryRef || null,
        isDuplicate: true,
        trialAssociation,
        acknowledgementEmail,
        message: 'Enquiry already registered'
      });
    }

    // Failure / Unavailable -> Mark for automatic retry
    const maxRetries = Number(vmsCfg.maxRetries ?? 3);
    const delaySec = Math.max(3, Number(vmsCfg.retryDelaySeconds) || 15);
    enquiry.lastError = vmsRes.message;
    enquiry.retryHistory.push({ attempt: 0, ts: now, result: 'Failed', error: vmsRes.message });

    if (maxRetries <= 0) {
      enquiry.vmsStatus = 'Manual Intervention Required';
      enquiry.adminNotification = {
        notified: true,
        notifiedAt: now,
        resolved: false,
        reason: `VMS Lead Creation failed and maxRetries is 0: ${vmsRes.message}`
      };
    } else {
      enquiry.vmsStatus = 'Pending Retry';
      enquiry.nextRetryAt = Date.now() + delaySec * 1000;
    }

    requests.push(enquiry);
    saveJSON(DEMO_REQUESTS_FILE, requests);
    syncDemoRequestToJourneyLogs(enquiry, ip, false);

    return res.json({
      success: true,
      enquiryRef,
      enquiryStatus: 'Enquiry Received',
      vmsStatus: enquiry.vmsStatus,
      vmsLeadId: null,
      isDuplicate: false,
      retryScheduled: enquiry.vmsStatus === 'Pending Retry',
      maxRetries,
      trialAssociation,
      acknowledgementEmail,
      message: 'Enquiry Received'
    });
  } catch (e) {
    console.error('Demo request submission error:', e);
    return res.status(500).json({ success: false, message: 'Server error processing demo request.' });
  }
});

function deriveLogoText(instName) {
  const cleaned = String(instName || '').replace(/['’]/g, '').trim();
  if (!cleaned) return '';
  const words = cleaned.match(/[A-Za-z0-9]+/g) || [];
  if (words.length === 0) return '';
  if (/^[A-Z0-9]{2,6}$/.test(words[0])) return words[0];
  if (words.length === 1) return words[0].slice(0, 4).toUpperCase();
  return words.map(w => w[0]).join('').toUpperCase();
}

// ── GET /api/institutions — Retrieve stored institution details
app.get('/api/institutions', (req, res) => {
  const list = loadInstitutions();
  const sid = String(req.query.sessionId || '').trim();
  if (sid) {
    return res.json(list.filter(item => item && item.sessionId === sid));
  }
  res.json(list);
});

// ── GET /api/institutions/next-code — Sequence Institution Code by Prefix & City
app.get('/api/institutions/next-code', (req, res) => {
  const prefix = String(req.query.prefix || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cityCode = String(req.query.cityCode || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  const currentSessionId = String(req.query.sessionId || '').trim();

  if (!prefix || !cityCode) {
    return res.json({ nextSeq: 1, seqStr: '001', institutionCode: prefix && cityCode ? `${prefix}-${cityCode}-001` : '' });
  }

  const pattern = new RegExp(`^${prefix}-${cityCode}-(\\d+)$`);
  let maxSeq = 0;

  for (const inst of loadInstitutions()) {
    if (!inst || (currentSessionId && inst.sessionId === currentSessionId)) continue;
    const code = String(inst.institutionCode || '').trim().toUpperCase();
    const m = code.match(pattern);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxSeq) maxSeq = n;
    }
  }

  for (const l of loadJourneyLogs()) {
    if (!l || (currentSessionId && l.sessionId === currentSessionId)) continue;
    const code = String(l.institutionCode || '').trim().toUpperCase();
    const m = code.match(pattern);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxSeq) maxSeq = n;
    }
  }

  const nextSeq = maxSeq + 1;
  const seqStr = String(nextSeq).padStart(3, '0');
  res.json({
    nextSeq,
    seqStr,
    institutionCode: `${prefix}-${cityCode}-${seqStr}`
  });
});

// ── POST /api/institutions/sync — Store Institution locally & Forward to Seamless API
app.post('/api/institutions/sync', async (req, res) => {
  const b = req.body || {};
  const cleanStr = (val) => (val !== undefined && val !== null) ? String(val).trim() : '';

  const institutionName = cleanStr(b.institutionName);
  const logoText = cleanStr(b.logoText) || deriveLogoText(institutionName);

  const payload = {
    institutionCode: cleanStr(b.institutionCode),
    institutionName,
    boardCode: cleanStr(b.boardCode),
    address: cleanStr(b.address),
    phone: cleanStr(b.phone),
    email: cleanStr(b.email),
    logoText,
    isActive: typeof b.isActive === 'boolean' ? b.isActive : true
  };

  const nowIso = new Date().toISOString();
  const upsertStoredInstitution = (syncMeta) => {
    const list = loadInstitutions();
    const sid = cleanStr(b.sessionId);
    const codeKey = payload.institutionCode;
    const idx = list.findIndex(item =>
      (sid && item.sessionId === sid) ||
      (codeKey && item.institutionCode === codeKey)
    );
    const record = {
      id: idx >= 0 && list[idx].id ? list[idx].id : ('INST-' + Date.now()),
      sessionId: sid || null,
      institutionType: cleanStr(b.institutionType) || 'School',
      institutionCode: payload.institutionCode,
      institutionName: payload.institutionName,
      boardCode: payload.boardCode,
      city: cleanStr(b.city),
      cityCode: cleanStr(b.cityCode),
      address: payload.address,
      studentStrength: Number(b.studentStrength) || 0,
      academicYear: cleanStr(b.academicYear),
      fullName: cleanStr(b.fullName),
      contactPerson: cleanStr(b.contactPerson) || cleanStr(b.fullName),
      phone: payload.phone,
      email: payload.email,
      logoText: payload.logoText,
      isActive: payload.isActive,
      externalSync: syncMeta,
      createdAt: idx >= 0 && list[idx].createdAt ? list[idx].createdAt : nowIso,
      updatedAt: nowIso
    };
    if (idx >= 0) list[idx] = record;
    else list.push(record);
    saveJSON(INSTITUTIONS_FILE, list);
    return record;
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const extRes = await fetch('https://vaps-seamless-api.onrender.com/api/v1/dynamic-templates/institutions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);

    const text = await extRes.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) { data = { raw: text }; }

    const storedRecord = upsertStoredInstitution({
      success: extRes.ok,
      status: extRes.status,
      response: data,
      syncedAt: nowIso
    });

    if (!extRes.ok) {
      console.warn(`[Institutions Sync] HTTP ${extRes.status} for "${payload.institutionName}":`, text.slice(0, 300));
    } else {
      console.log(`[Institutions Sync] HTTP ${extRes.status} for "${payload.institutionName}"`);
    }
    return res.status(extRes.status).json({
      success: extRes.ok,
      status: extRes.status,
      sentPayload: payload,
      storedInstitution: storedRecord,
      response: data
    });
  } catch (err) {
    const errMsg = (err && err.name === 'AbortError')
      ? 'Seamless Institutions API timed out after 30s.'
      : ((err && err.message) || 'Failed to reach Seamless Institutions API');
    const storedRecord = upsertStoredInstitution({
      success: false,
      status: 502,
      error: errMsg,
      syncedAt: nowIso
    });
    console.error('[Institutions Sync] Error:', err && err.message);
    return res.status(502).json({
      success: false,
      error: errMsg,
      sentPayload: payload,
      storedInstitution: storedRecord
    });
  }
});

// ── POST /api/auth/signup — Forward Admin Signup to Seamless AuthFacade API
app.post('/api/auth/signup', async (req, res) => {
  const b = req.body || {};
  const cleanStr = (val) => (val !== undefined && val !== null) ? String(val).trim() : '';

  const payload = {
    email: cleanStr(b.email),
    fullName: cleanStr(b.fullName),
    password: String(b.password !== undefined && b.password !== null ? b.password : ''),
    role: cleanStr(b.role) || 'INSTITUTION_ADMIN',
    institutionCode: cleanStr(b.institutionCode)
  };

  if (!payload.email || !payload.fullName || !payload.password || !payload.institutionCode) {
    return res.status(400).json({
      success: false,
      status: 400,
      error: 'email, fullName, password, role, and institutionCode are required.',
      sentPayload: { ...payload, password: payload.password ? '***' : '' }
    });
  }

  const nowIso = new Date().toISOString();
  const recordSignupResult = (syncMeta) => {
    const list = loadInstitutions();
    const sid = cleanStr(b.sessionId);
    const idx = list.findIndex(item =>
      (sid && item.sessionId === sid) ||
      (payload.institutionCode && item.institutionCode === payload.institutionCode)
    );
    if (idx >= 0) {
      list[idx].signupAccount = {
        email: payload.email,
        fullName: payload.fullName,
        role: payload.role,
        institutionCode: payload.institutionCode,
        externalSync: syncMeta,
        updatedAt: nowIso
      };
      list[idx].updatedAt = nowIso;
      saveJSON(INSTITUTIONS_FILE, list);
    }
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const extRes = await fetch('https://vaps-seamless-api.onrender.com/api/AuthFacade/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);

    const text = await extRes.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) { data = { raw: text }; }

    recordSignupResult({
      success: extRes.ok,
      status: extRes.status,
      response: data,
      syncedAt: nowIso
    });

    if (!extRes.ok) {
      console.warn(`[AuthFacade Signup] HTTP ${extRes.status} for "${payload.email}" (${payload.institutionCode}):`, text.slice(0, 300));
    } else {
      console.log(`[AuthFacade Signup] HTTP ${extRes.status} for "${payload.email}" (${payload.institutionCode})`);
    }
    return res.status(extRes.status).json({
      success: extRes.ok,
      status: extRes.status,
      sentPayload: {
        email: payload.email,
        fullName: payload.fullName,
        role: payload.role,
        institutionCode: payload.institutionCode
      },
      response: data
    });
  } catch (err) {
    const errMsg = (err && err.name === 'AbortError')
      ? 'AuthFacade signup API timed out after 30s.'
      : ((err && err.message) || 'Failed to reach AuthFacade signup API');
    recordSignupResult({
      success: false,
      status: 502,
      error: errMsg,
      syncedAt: nowIso
    });
    console.error('[AuthFacade Signup] Error:', err && err.message);
    return res.status(502).json({
      success: false,
      status: 502,
      error: errMsg
    });
  }
});

// ── POST /api/vms/leads — Direct VMS Lead Creation API Endpoint ──────────────
app.post('/api/vms/leads', async (req, res) => {
  const cfg = loadConfig();
  const result = await processVmsLeadCreation(req.body || {}, cfg.vmsConfig || DEFAULT_VMS_CONFIG);
  if (result.outcome === 'error') {
    return res.status(503).json({ status: 'Error', ...result });
  }
  if (result.outcome === 'duplicate') {
    return res.json({ status: 'Duplicate', ...result });
  }
  return res.json({ status: 'Success', ...result });
});

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN & SALES CRM ROUTES  (all API routes require x-admin-token header)
// ─────────────────────────────────────────────────────────────────────────────

// Admin & CRM dashboard HTML page
app.get(['/admin', '/crm'], (req, res) => {
  const p = path.join(__dirname, 'admin.html');
  fs.existsSync(p) ? res.sendFile(p) : res.status(404).send('admin.html not found.');
});

// ── POST /api/admin/login — returns base64 token ──────────────────────────────
app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  const cfg = loadConfig();
  if (password !== cfg.adminPassword)
    return res.status(401).json({ error: 'Wrong password.' });
  const token = Buffer.from(cfg.adminPassword).toString('base64');
  res.json({ success: true, token });
});

// ── GET /api/admin/config — full config (admin only) ─────────────────────────
app.get('/api/admin/config', requireAdmin, (req, res) => {
  res.json(loadConfig());
});

// ── POST /api/admin/config — save full config ─────────────────────────────────
app.post('/api/admin/config', requireAdmin, (req, res) => {
  const incoming = req.body || {};
  // Always preserve password from disk (don't allow overwriting via API body)
  const current = loadConfig();
  const normalized = normalizeConfig(incoming, current);
  normalized.adminPassword = current.adminPassword;
  normalized.vmsConfig = { ...DEFAULT_VMS_CONFIG, ...(current.vmsConfig || {}), ...(incoming.vmsConfig || {}) };
  saveJSON(CONFIG_FILE, normalized);
  console.log(`[${new Date().toISOString()}] Admin config updated (baseCurrency=${normalized.baseCurrency}).`);
  res.json({ success: true, config: normalized });
});

// ── POST /api/admin/change-password ───────────────────────────────────────────
app.post('/api/admin/change-password', requireAdmin, (req, res) => {
  const { newPassword } = req.body;
  if (!newPassword || newPassword.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  const cfg = loadConfig();
  cfg.adminPassword = newPassword;
  saveJSON(CONFIG_FILE, cfg);
  res.json({ success: true, newToken: Buffer.from(newPassword).toString('base64') });
});

// ── GET /api/journey/logs — all enriched visitor sessions ────────────────────
app.get('/api/journey/logs', requireAdmin, (req, res) => {
  const logs = loadJourneyLogs().map(enrichLead).reverse(); // newest first
  res.json(logs);
});

// ── GET /api/journey/analytics — full 20 + 15 + 8 CRM metrics & leads ────────
app.get('/api/journey/analytics', requireAdmin, (req, res) => {
  const range = String(req.query.range || 'all');
  const logs = loadJourneyLogs();
  res.json(computeCrmAnalytics(logs, range));
});

// ── PATCH /api/journey/leads/:sessionId — update CRM status, owner, notes ────
app.patch('/api/journey/leads/:sessionId', requireAdmin, (req, res) => {
  const logs = loadJourneyLogs();
  const idx = logs.findIndex(l => l.sessionId === req.params.sessionId);
  if (idx === -1) return res.status(404).json({ error: 'Lead session not found.' });

  const sess = logs[idx];
  if (!sess.crm) sess.crm = { status: 'New', owner: '', followUpDate: null, notes: [], updatedAt: null };
  const { status, owner, followUpDate, noteText, paymentCompleted } = req.body || {};
  const now = new Date().toISOString();

  if (status !== undefined) sess.crm.status = String(status);
  if (owner !== undefined) sess.crm.owner = String(owner).trim();
  if (followUpDate !== undefined) sess.crm.followUpDate = followUpDate || null;
  if (noteText && String(noteText).trim()) {
    if (!Array.isArray(sess.crm.notes)) sess.crm.notes = [];
    sess.crm.notes.unshift({ text: String(noteText).trim(), ts: now });
  }
  if (paymentCompleted === true) {
    sess.paymentCompleted = true;
    if (!sess.milestones) sess.milestones = {};
    if (!sess.milestones.paymentCompletedAt) sess.milestones.paymentCompletedAt = now;
    if (!sess.milestones.convertedAt) sess.milestones.convertedAt = now;
  } else if (paymentCompleted === false) {
    sess.paymentCompleted = false;
    if (sess.milestones) delete sess.milestones.paymentCompletedAt;
  }
  sess.crm.updatedAt = now;
  logs[idx] = sess;
  saveJSON(JOURNEY_LOGS_FILE, logs);
  res.json({ success: true, lead: enrichLead(sess) });
});

// ── DELETE /api/journey/logs/:sessionId — delete one session ─────────────────
app.delete('/api/journey/logs/:sessionId', requireAdmin, (req, res) => {
  const logs = loadJourneyLogs().filter(l => l.sessionId !== req.params.sessionId);
  saveJSON(JOURNEY_LOGS_FILE, logs);
  res.json({ success: true });
});

// ── DEMO REQUESTS & VMS PRESALES ADMIN ROUTES ────────────────────────────────
app.get('/api/admin/demo-requests', requireAdmin, (req, res) => {
  const requests = loadDemoRequests().slice().reverse();
  const vmsLeads = loadVmsLeads().slice().reverse();
  const summary = {
    total: requests.length,
    created: requests.filter(r => r.vmsStatus === 'Successfully Created').length,
    duplicate: requests.filter(r => r.vmsStatus === 'Duplicate').length,
    pendingRetry: requests.filter(r => r.vmsStatus === 'Pending Retry').length,
    manualIntervention: requests.filter(r => r.vmsStatus === 'Manual Intervention Required' && !(r.adminNotification && r.adminNotification.resolved)).length,
    trialMatched: requests.filter(r => r.trialAssociation && r.trialAssociation.found).length
  };
  res.json({ requests, vmsLeads, summary, presalesStages: VMS_PRESALES_STAGES });
});

app.post('/api/admin/demo-requests/:enquiryRef/retry', requireAdmin, async (req, res) => {
  const requests = loadDemoRequests();
  const idx = requests.findIndex(r => r.enquiryRef === req.params.enquiryRef);
  if (idx === -1) return res.status(404).json({ error: 'Demo request not found.' });

  const item = requests[idx];
  const cfg = loadConfig();
  const vmsCfg = cfg.vmsConfig || DEFAULT_VMS_CONFIG;
  const nowIso = new Date().toISOString();
  const attempt = (item.retryCount || 0) + 1;

  const vmsRes = await processVmsLeadCreation(item, vmsCfg);
  item.retryCount = attempt;
  if (!Array.isArray(item.retryHistory)) item.retryHistory = [];

  if (vmsRes.outcome === 'success') {
    item.vmsStatus = 'Successfully Created';
    item.vmsLeadId = vmsRes.leadId;
    item.presalesStage = vmsRes.presalesStage || 'Lead Verification';
    item.lastError = null;
    item.nextRetryAt = null;
    if (item.adminNotification) item.adminNotification.resolved = true;
    item.retryHistory.push({ attempt, ts: nowIso, result: 'Success (Manual Retry)', leadId: vmsRes.leadId });
    syncDemoRequestToJourneyLogs(item, item.ip, false);
  } else if (vmsRes.outcome === 'duplicate') {
    item.vmsStatus = 'Duplicate';
    item.vmsLeadId = vmsRes.existingLeadId;
    item.duplicateOf = vmsRes.existingEnquiryRef || null;
    item.lastError = null;
    item.nextRetryAt = null;
    if (item.adminNotification) item.adminNotification.resolved = true;
    item.retryHistory.push({ attempt, ts: nowIso, result: 'Duplicate (Manual Retry)', leadId: vmsRes.existingLeadId });
    syncDemoRequestToJourneyLogs(item, item.ip, true);
  } else {
    item.vmsStatus = 'Manual Intervention Required';
    item.lastError = vmsRes.message;
    item.nextRetryAt = null;
    item.adminNotification = {
      notified: true,
      notifiedAt: nowIso,
      resolved: false,
      reason: `Manual retry failed: ${vmsRes.message}`
    };
    item.retryHistory.push({ attempt, ts: nowIso, result: 'Failed (Manual Retry)', error: vmsRes.message });
  }
  item.updatedAt = nowIso;
  requests[idx] = item;
  saveJSON(DEMO_REQUESTS_FILE, requests);
  res.json({ success: true, request: item });
});

app.patch('/api/admin/demo-requests/:enquiryRef/vms', requireAdmin, (req, res) => {
  const requests = loadDemoRequests();
  const idx = requests.findIndex(r => r.enquiryRef === req.params.enquiryRef);
  if (idx === -1) return res.status(404).json({ error: 'Demo request not found.' });

  const item = requests[idx];
  const { presalesStage, vmsLeadId, vmsStatus, owner, resolveAlert, note } = req.body || {};
  const nowIso = new Date().toISOString();

  if (presalesStage) item.presalesStage = String(presalesStage);
  if (vmsLeadId !== undefined && String(vmsLeadId).trim()) {
    item.vmsLeadId = String(vmsLeadId).trim();
  }
  if (vmsStatus) {
    item.vmsStatus = String(vmsStatus);
    if (vmsStatus === 'Successfully Created' && !item.vmsLeadId) {
      const leads = loadVmsLeads();
      const newLeadId = generateUniqueRef('VMS-LD-', leads, 'leadId');
      item.vmsLeadId = newLeadId;
      leads.push({
        leadId: newLeadId,
        enquiryRef: item.enquiryRef,
        leadSource: item.leadSource || 'Website',
        contactPerson: item.contactPerson,
        email: item.email,
        mobile: item.mobile,
        institutionName: item.institutionName,
        institutionType: item.institutionType,
        location: item.location,
        studentStrength: item.studentStrength,
        modulesOfInterest: item.modulesOfInterest,
        preferredDate: item.preferredDate,
        preferredTime: item.preferredTime,
        timeZone: item.timeZone,
        comments: item.comments,
        trialAssociation: item.trialAssociation,
        presalesStage: item.presalesStage || 'Lead Verification',
        owner: owner || '',
        createdAt: nowIso,
        updatedAt: nowIso
      });
      saveJSON(VMS_LEADS_FILE, leads);
    }
  }
  if (resolveAlert) {
    if (!item.adminNotification) item.adminNotification = {};
    item.adminNotification.resolved = true;
    item.adminNotification.resolvedAt = nowIso;
    item.nextRetryAt = null;
  }
  if (owner !== undefined) item.assignedOwner = String(owner).trim();
  if (note && String(note).trim()) {
    if (!Array.isArray(item.adminNotes)) item.adminNotes = [];
    item.adminNotes.unshift({ text: String(note).trim(), ts: nowIso });
  }
  item.updatedAt = nowIso;
  requests[idx] = item;
  saveJSON(DEMO_REQUESTS_FILE, requests);

  // Also update VMS lead & CRM session
  if (item.vmsLeadId) {
    const leads = loadVmsLeads();
    const lIdx = leads.findIndex(l => l.leadId === item.vmsLeadId);
    if (lIdx !== -1) {
      if (presalesStage) leads[lIdx].presalesStage = presalesStage;
      if (owner !== undefined) leads[lIdx].owner = String(owner).trim();
      leads[lIdx].updatedAt = nowIso;
      saveJSON(VMS_LEADS_FILE, leads);
    }
  }
  syncDemoRequestToJourneyLogs(item, item.ip, item.vmsStatus === 'Duplicate');
  res.json({ success: true, request: item });
});

app.delete('/api/admin/demo-requests/:enquiryRef', requireAdmin, (req, res) => {
  const requests = loadDemoRequests().filter(r => r.enquiryRef !== req.params.enquiryRef);
  saveJSON(DEMO_REQUESTS_FILE, requests);
  const vmsLeads = loadVmsLeads().filter(l => l.enquiryRef !== req.params.enquiryRef);
  saveJSON(VMS_LEADS_FILE, vmsLeads);
  res.json({ success: true });
});

// ── GET /reports — management dashboard HTML ──────────────────────────────────
app.get('/reports', (req, res) => {
  let data = loadReports().reverse();

  function formatDate(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) +
      ' ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  }

  const rows = data.length === 0
    ? `<tr><td colspan="5" style="text-align:center;padding:40px;color:#9a8c82;">No reports submitted yet.</td></tr>`
    : data.map((r, i) => `
      <tr style="background:${i % 2 === 0 ? '#ffffff' : '#fffaf5'}">
        <td style="padding:14px 16px;border-bottom:1px solid #f3e2d2;font-size:0.8rem;color:#78716c;">${formatDate(r.submittedAt)}</td>
        <td style="padding:14px 16px;border-bottom:1px solid #f3e2d2;font-weight:700;">${r.name}</td>
        <td style="padding:14px 16px;border-bottom:1px solid #f3e2d2;">${r.department}</td>
        <td style="padding:14px 16px;border-bottom:1px solid #f3e2d2;">
          <span style="background:#fff7ed;color:#c2410c;border:1px solid #fed7aa;border-radius:20px;padding:3px 12px;font-size:0.75rem;font-weight:700;">${r.role}</span>
        </td>
        <td style="padding:14px 16px;border-bottom:1px solid #f3e2d2;font-size:0.86rem;">${r.suggestions}</td>
      </tr>`).join('');

  res.send(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>AIVRM Reports — Management Dashboard</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:linear-gradient(135deg,#fffdf9,#fff7ed,#ffedd5);min-height:100vh;color:#0f172a}
.header{background:#fff;border-bottom:2px solid #fed7aa;padding:16px 32px;display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:10;box-shadow:0 1px 3px rgba(234,88,12,.06)}
.header-brand{display:flex;align-items:center;gap:12px}
.header-brand img{height:40px;border-radius:6px}
.header-title{font-weight:800;font-size:1.1rem;color:#0f172a}
.header-sub{font-size:.72rem;color:#ea580c;font-weight:700;text-transform:uppercase;letter-spacing:.5px}
.export-btn{background:linear-gradient(135deg,#f97316,#ea580c);color:#fff;border:none;padding:8px 20px;border-radius:8px;font-weight:700;font-size:.85rem;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.admin-btn{background:#fff7ed;color:#c2410c;border:1px solid #fed7aa;padding:8px 16px;border-radius:8px;font-weight:700;font-size:.85rem;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.stats-bar{display:flex;gap:16px;padding:20px 32px;flex-wrap:wrap}
.stat-card{background:#fff;border:1px solid #f3e2d2;border-radius:12px;padding:14px 22px;min-width:130px}
.stat-num{font-size:1.8rem;font-weight:900;color:#ea580c}
.stat-label{font-size:.75rem;color:#78716c;font-weight:600;margin-top:2px}
.table-wrap{overflow-x:auto;margin:0 32px 40px;background:#fff;border-radius:14px;border:1px solid #f3e2d2;box-shadow:0 4px 10px rgba(234,88,12,.07)}
table{width:100%;border-collapse:collapse;min-width:900px}
thead{background:linear-gradient(135deg,#fff7ed,#ffedd5)}
th{padding:12px 16px;text-align:left;font-size:.74rem;font-weight:700;color:#c2410c;text-transform:uppercase;letter-spacing:.5px}
</style></head><body>
<div class="header">
  <div class="header-brand">
    <img src="https://vapstech.com/wp-content/uploads/2023/05/VAPS-Group.png" alt="VAPS">
    <div><div class="header-title">AIVRM Smart CAMPUS</div><div class="header-sub">Management Reports Dashboard</div></div>
  </div>
  <div style="display:flex;gap:10px;align-items:center;">
    <a class="admin-btn" href="/admin">⚙️ Admin Panel</a>
    <a class="export-btn" href="/api/reports" download="aivrm-reports.json">⬇ Export JSON</a>
  </div>
</div>
<div class="stats-bar">
  <div class="stat-card"><div class="stat-num">${data.length}</div><div class="stat-label">Total Reports</div></div>
  <div class="stat-card"><div class="stat-num">${new Set(data.map(r => r.department)).size}</div><div class="stat-label">Departments</div></div>
  <div class="stat-card"><div class="stat-num">${data.filter(r => new Date(r.submittedAt).toDateString() === new Date().toDateString()).length}</div><div class="stat-label">Today's Reports</div></div>
</div>
<div class="table-wrap">
  <table><thead><tr>
    <th style="width:16%">Submitted At</th><th style="width:16%">Name</th>
    <th style="width:14%">Department</th><th style="width:14%">Role</th>
    <th style="width:40%">Suggestions</th>
  </tr></thead><tbody>${rows}</tbody></table>
</div>
<script>setTimeout(()=>location.reload(),30000);</script>
</body></html>`);
});

// ── GET /health ───────────────────────────────────────────────────────────────
app.get('/health', (req, res) => res.json({ status: 'ok', uptime: process.uptime(), ts: new Date().toISOString() }));

// ── LAN IP helper ─────────────────────────────────────────────────────────────
function getLocalIPs() {
  const interfaces = os.networkInterfaces();
  const physical = [];
  const virtual = [];

  for (const name of Object.keys(interfaces)) {
    const isVirtual = /vEthernet|Virtual|WSL|VMware|Loopback/i.test(name);
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        if (isVirtual) {
          virtual.push({ name, ip: iface.address });
        } else {
          physical.push({ name, ip: iface.address });
        }
      }
    }
  }
  return [...physical, ...virtual];
}

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, '0.0.0.0', () => {
  const list = getLocalIPs();
  const primaryIP = (list[0] && list[0].ip) || 'localhost';

  console.log('');
  console.log('  ╔════════════════════════════════════════════════════════════════════╗');
  console.log('  ║   AIVRM Smart CAMPUS — Server RUNNING                              ║');
  console.log('  ╠════════════════════════════════════════════════════════════════════╣');
  console.log(`  ║   Local:    http://localhost:${PORT}                                 ║`);
  list.forEach(item => {
    const line = `  ║   LAN:      http://${item.ip}:${PORT} (${item.name})`;
    const pad = ' '.repeat(Math.max(0, 71 - line.length));
    console.log(`${line}${pad}║`);
  });
  console.log('  ║                                                                    ║');
  console.log(`  ║   CRM/Admin:http://${primaryIP}:${PORT}/admin${' '.repeat(Math.max(0, 31 - primaryIP.length))}║`);
  console.log(`  ║   CRM Alias:http://${primaryIP}:${PORT}/crm${' '.repeat(Math.max(0, 33 - primaryIP.length))}║`);
  console.log(`  ║   Reports:  http://${primaryIP}:${PORT}/reports${' '.repeat(Math.max(0, 29 - primaryIP.length))}║`);
  console.log(`  ║   Health:   http://${primaryIP}:${PORT}/health${' '.repeat(Math.max(0, 30 - primaryIP.length))}║`);
  console.log('  ╠════════════════════════════════════════════════════════════════════╣');
  console.log('  ║   Any device on your Wi-Fi/LAN can access using the LAN URL above. ║');
  console.log('  ╚════════════════════════════════════════════════════════════════════╝');
  console.log('');

  // Start background VMS automatic retry worker (checks every 5s)
  setInterval(runVmsRetrySweep, 5000);
});
