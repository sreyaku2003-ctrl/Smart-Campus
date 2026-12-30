/**
 * AIVRM Smart CAMPUS — Visitor Journey & Sales CRM Analytics Engine
 * Computes Product Journey Metrics (20), Sales CRM Metrics (15),
 * Advanced Intelligence Metrics (8), and per-lead behavioral scoring.
 */

const STEP_LABELS = {
  landing:         'Landing Website',
  demo_choice:     'Demo / Trial Choice',
  inst_type:       'Institution Type',
  inst_details:    'Institution Details',
  addons:          'Add-ons Selection',
  plan_select:     'Plan Selection',
  proposal:        'Proposal Generated',
  mou_sign:        'MOU Signing',
  invoice:         'Invoice Generated',
  account_created: 'Account Created'
};

const STEP_ORDER = Object.keys(STEP_LABELS);

const CORE_MODULE_NAMES = {
  pre_admission_admission: 'Pre-Admission & Admission',
  pre_admission:           'Pre-Admission & Admission',
  fees:                    'Fees & Payments',
  exam:                    'Exam Management',
  exam_eval:               'Exam Management',
  report_exam:             'Exam Management',
  hrms:                    'HRMS & Payroll',
  portals_dashboards:      'Portals & Dashboards'
};

const ADDON_NAMES = {
  transport:         'Transport Management',
  hostel:            'Hostel & Dormitory',
  whatsapp:          'WhatsApp Integration',
  library:           'Library Management',
  assetManagement:   'Asset Management',
  classworkHomework: 'Classwork & Homework'
};

function stepRank(stepId) {
  const normalized = (stepId === 'add_class' || stepId === 'add_subject' || stepId === 'import_data')
    ? 'account_created'
    : (stepId === 'config' ? 'addons' : (stepId === 'free_access' ? 'demo_choice' : stepId));
  const idx = STEP_ORDER.indexOf(normalized);
  return idx === -1 ? -1 : idx;
}

function pushUnique(arr, val) {
  if (!val) return arr;
  if (!arr.includes(val)) arr.push(val);
  return arr;
}

/**
 * Updates or initializes a session log entry with step transitions, micro-events,
 * milestones, source attribution, and preserved CRM fields.
 */
function applyTelemetryEvent(existing, payload, ip, nowIso) {
  const {
    sessionId,
    visitorId,
    visitNumber,
    stepId,
    eventType,
    eventMeta,
    sourceInfo,
    journeyData
  } = payload || {};

  const isNew = !existing;
  const sess = existing ? { ...existing } : {
    sessionId,
    visitorId: visitorId || sessionId,
    visitNumber: Number(visitNumber) || 1,
    isReturning: (Number(visitNumber) || 1) > 1,
    viewCount: 0,
    startedAt: nowIso,
    lastSeen: nowIso,
    ip,
    source: sourceInfo || { channel: 'Direct', referrer: '', utmSource: '', utmMedium: '', utmCampaign: '' },
    steps: [],
    currentStep: stepId || 'landing',
    furthestStep: stepId || 'landing',
    events: [],
    demoModulesViewed: [],
    modulesExplored: [],
    modulesConfigured: [],
    addonsExplored: [],
    plansCompared: [],
    cyclesCompared: [],
    currenciesCompared: [],
    competitorSignals: { count: 0, triggers: [] },
    milestones: {},
    crm: { status: 'New', owner: '', followUpDate: null, notes: [], updatedAt: null }
  };

  sess.lastSeen = nowIso;
  if (ip && ip !== 'unknown') sess.ip = ip;
  if (visitorId) sess.visitorId = visitorId;
  if (visitNumber && Number(visitNumber) > (sess.visitNumber || 1)) {
    sess.visitNumber = Number(visitNumber);
  }
  if ((sess.visitNumber || 1) > 1) sess.isReturning = true;

  if (sourceInfo && (!sess.source || sess.source.channel === 'Direct') && sourceInfo.channel) {
    sess.source = sourceInfo;
  }

  if (!Array.isArray(sess.steps)) sess.steps = [];
  if (!Array.isArray(sess.events)) sess.events = [];
  if (!Array.isArray(sess.demoModulesViewed)) sess.demoModulesViewed = [];
  if (!Array.isArray(sess.modulesExplored)) sess.modulesExplored = [];
  if (!Array.isArray(sess.modulesConfigured)) sess.modulesConfigured = [];
  if (!Array.isArray(sess.addonsExplored)) sess.addonsExplored = [];
  if (!Array.isArray(sess.plansCompared)) sess.plansCompared = [];
  if (!Array.isArray(sess.cyclesCompared)) sess.cyclesCompared = [];
  if (!Array.isArray(sess.currenciesCompared)) sess.currenciesCompared = [];
  if (!sess.competitorSignals) sess.competitorSignals = { count: 0, triggers: [] };
  if (!sess.milestones) sess.milestones = {};
  if (!sess.crm) sess.crm = { status: 'New', owner: '', followUpDate: null, notes: [], updatedAt: null };

  // Merge safe journey fields without clobbering CRM or telemetry structures
  if (journeyData && typeof journeyData === 'object') {
    const allowedFields = [
      'institutionName', 'institutionCode', 'city', 'cityCode', 'address', 'fullName', 'institutionType', 'studentStrength',
      'contactEmail', 'contactPerson', 'contactPhone', 'academicYear',
      'demoType', 'guidedModule',
      'location', 'modulesOfInterest', 'preferredDemoDate', 'preferredDemoTime',
      'timeZone', 'demoComments', 'privacyConsent',
      'demoRequestRef', 'vmsLeadId', 'vmsSyncStatus', 'presalesStage', 'trialAssociation',
      'selectedPlan', 'billingCycle', 'currency', 'entryPath',
      'addons', 'moduleConfigs', 'proposalNumber', 'invoiceNumber', 'billingEstimate',
      'signedAt', 'accountEmail', 'accountSubdomain',
      'classesList', 'classesCount', 'subjectsList', 'subjectsCount',
      'importedStudentsCount', 'configuredModulesCount',
      'isSigned', 'isAccountCreated', 'paymentCompleted'
    ];
    for (const key of allowedFields) {
      if (journeyData[key] !== undefined) {
        sess[key] = journeyData[key];
      }
    }
    if (
      typeof journeyData.signedSignatureData === 'string' &&
      journeyData.signedSignatureData.startsWith('data:image/png;base64,') &&
      journeyData.signedSignatureData.length <= 250000
    ) {
      sess.signedSignatureData = journeyData.signedSignatureData;
    } else if (journeyData.signedSignatureData === null) {
      sess.signedSignatureData = null;
    }
    if (Array.isArray(journeyData.addons)) {
      journeyData.addons.forEach(a => pushUnique(sess.addonsExplored, a));
    }
    if (Array.isArray(journeyData.configuredModules)) {
      journeyData.configuredModules.forEach(m => {
        pushUnique(sess.modulesConfigured, m);
        pushUnique(sess.modulesExplored, m);
      });
    }
  }

  // Record step transitions
  if (stepId) {
    sess.currentStep = stepId;
    pushUnique(sess.steps, stepId);
    if (stepRank(stepId) >= stepRank(sess.furthestStep)) {
      sess.furthestStep = stepId;
    }
  }

  // Record timeline event (avoid noisy duplicate consecutive step_view unless eventType provided)
  const resolvedEvent = eventType || (isNew ? 'page_view' : 'step_view');
  const lastEv = sess.events[sess.events.length - 1];
  const isDuplicateStep = resolvedEvent === 'step_view' && lastEv && lastEv.type === 'step_view' && lastEv.stepId === stepId;

  if (!isDuplicateStep) {
    sess.events.push({
      type: resolvedEvent,
      stepId: stepId || sess.currentStep || 'landing',
      meta: eventMeta || {},
      ts: nowIso
    });
    if (sess.events.length > 120) {
      sess.events = sess.events.slice(-120);
    }
  }

  // Process milestones & behavioral signals
  const m = sess.milestones;
  if (resolvedEvent === 'page_view') {
    sess.viewCount = (sess.viewCount || 0) + 1;
    if (!m.firstViewedAt) m.firstViewedAt = nowIso;
  } else if (!sess.viewCount) {
    sess.viewCount = 1;
  }

  if (stepId === 'demo_choice' || resolvedEvent === 'demo_started') {
    if (!m.demoStartedAt) m.demoStartedAt = nowIso;
  }
  if (resolvedEvent === 'demo_request_submitted' || resolvedEvent === 'demo_request_duplicate') {
    if (!m.demoStartedAt) m.demoStartedAt = nowIso;
    if (!m.demoRequestedAt) m.demoRequestedAt = nowIso;
    if (!m.detailsCompletedAt) m.detailsCompletedAt = nowIso;
  }
  if (resolvedEvent === 'demo_module_viewed' && eventMeta && eventMeta.moduleId) {
    if (!m.demoStartedAt) m.demoStartedAt = nowIso;
    pushUnique(sess.demoModulesViewed, eventMeta.moduleId);
    pushUnique(sess.modulesExplored, eventMeta.moduleId);
  }
  if (resolvedEvent === 'demo_completed' || ((stepId === 'free_access' || stepId === 'inst_type') && sess.steps.includes('demo_choice'))) {
    if (!m.demoCompletedAt) m.demoCompletedAt = nowIso;
  }
  if (
    resolvedEvent === 'trial_started' ||
    stepId === 'free_access' ||
    (sess.entryPath === 'trial' && stepRank(stepId) >= stepRank('inst_type')) ||
    sess.selectedPlan === 'trial'
  ) {
    if (!m.trialStartedAt) m.trialStartedAt = nowIso;
  }

  if (
    resolvedEvent === 'inst_details_completed' ||
    (stepRank(stepId) > stepRank('inst_details') && (sess.institutionName || sess.contactEmail || sess.contactPhone))
  ) {
    if (!m.detailsCompletedAt) m.detailsCompletedAt = nowIso;
  }

  if (resolvedEvent === 'addon_toggled' && eventMeta && eventMeta.addonId && eventMeta.enabled) {
    pushUnique(sess.addonsExplored, eventMeta.addonId);
  }

  if (resolvedEvent === 'module_configured' && eventMeta && eventMeta.moduleId) {
    pushUnique(sess.modulesConfigured, eventMeta.moduleId);
    pushUnique(sess.modulesExplored, eventMeta.moduleId);
  }

  if (
    resolvedEvent === 'config_completed' ||
    (sess.modulesConfigured.length >= 5) ||
    (stepRank(stepId) >= stepRank('plan_select') && sess.steps.includes('config'))
  ) {
    if (!m.configCompletedAt) m.configCompletedAt = nowIso;
  }

  if (stepId === 'plan_select' || resolvedEvent === 'plan_viewed') {
    if (!m.planViewedAt) m.planViewedAt = nowIso;
  }

  if (resolvedEvent === 'plan_selected' || resolvedEvent === 'plan_compared') {
    if (!m.planViewedAt) m.planViewedAt = nowIso;
    if (eventMeta && eventMeta.planId) {
      pushUnique(sess.plansCompared, eventMeta.planId);
      if (resolvedEvent === 'plan_selected' && !m.planSelectedAt) {
        m.planSelectedAt = nowIso;
      }
    }
    if (eventMeta && eventMeta.billingCycle) pushUnique(sess.cyclesCompared, eventMeta.billingCycle);
    if (eventMeta && eventMeta.currency) pushUnique(sess.currenciesCompared, eventMeta.currency);
  }

  if (stepId === 'proposal' || resolvedEvent === 'proposal_generated') {
    if (!m.planSelectedAt) m.planSelectedAt = nowIso;
    if (!m.proposalAt) m.proposalAt = nowIso;
  }

  if (resolvedEvent === 'mou_signed' || sess.isSigned || stepRank(stepId) >= stepRank('invoice')) {
    if (!m.mouSignedAt) m.mouSignedAt = nowIso;
    if (!m.convertedAt) m.convertedAt = nowIso;
  }

  if (stepId === 'invoice' || resolvedEvent === 'invoice_generated') {
    if (!m.invoiceAt) m.invoiceAt = nowIso;
  }

  if (resolvedEvent === 'payment_completed' || sess.paymentCompleted) {
    sess.paymentCompleted = true;
    if (!m.paymentCompletedAt) m.paymentCompletedAt = nowIso;
    if (!m.convertedAt) m.convertedAt = nowIso;
  }

  if (resolvedEvent === 'account_created' || sess.isAccountCreated) {
    sess.isAccountCreated = true;
    if (!m.accountCreatedAt) m.accountCreatedAt = nowIso;
    if (!m.convertedAt) m.convertedAt = nowIso;
  }

  if (resolvedEvent === 'classes_configured' || (Number(sess.classesCount) > 0)) {
    if (!m.classesConfiguredAt) m.classesConfiguredAt = nowIso;
  }

  if (resolvedEvent === 'data_import_completed' || (Number(sess.importedStudentsCount) > 0)) {
    if (!m.dataImportCompletedAt) m.dataImportCompletedAt = nowIso;
  }

  // Competitor comparison & ROI signals
  if (resolvedEvent === 'competitor_interest' && eventMeta && eventMeta.trigger) {
    sess.competitorSignals.count = (sess.competitorSignals.count || 0) + 1;
    pushUnique(sess.competitorSignals.triggers, eventMeta.trigger);
  }
  if (sess.plansCompared.length >= 2) {
    pushUnique(sess.competitorSignals.triggers, 'Multi-Plan Comparison');
  }
  if (sess.cyclesCompared.length >= 2 || sess.currenciesCompared.length >= 2) {
    pushUnique(sess.competitorSignals.triggers, 'TCO / Currency Evaluation');
  }

  return sess;
}

/**
 * Normalizes a legacy or enriched session record and computes scores & CRM flags.
 */
function enrichLead(raw) {
  const s = { ...raw };
  const steps = Array.isArray(s.steps) ? s.steps : ['landing'];
  const furthest = s.furthestStep || steps[steps.length - 1] || 'landing';
  const furthestRank = stepRank(furthest);
  const m = s.milestones || {};
  const crm = s.crm || { status: 'New', owner: '', followUpDate: null, notes: [] };
  const addons = Array.isArray(s.addons) ? s.addons : [];
  const demoMods = Array.isArray(s.demoModulesViewed) ? s.demoModulesViewed : [];
  const plansCompared = Array.isArray(s.plansCompared) ? s.plansCompared : (s.selectedPlan ? [s.selectedPlan] : []);
  const cyclesCompared = Array.isArray(s.cyclesCompared) ? s.cyclesCompared : [];
  const currenciesCompared = Array.isArray(s.currenciesCompared) ? s.currenciesCompared : [];
  const compTriggers = (s.competitorSignals && Array.isArray(s.competitorSignals.triggers)) ? [...s.competitorSignals.triggers] : [];

  const hasContactInfo = Boolean(s.contactEmail || s.contactPhone || s.contactPerson);
  const hasInstName = Boolean(s.institutionName && String(s.institutionName).trim());
  const hasStrength = Boolean(s.studentStrength && Number(s.studentStrength) > 0);

  // Backward-compatible milestone derivation
  const demoStarted = Boolean(m.demoStartedAt || steps.includes('demo_choice') || demoMods.length > 0 || s.demoRequestRef);
  const demoRequested = Boolean(m.demoRequestedAt || s.demoRequestRef);
  const demoCompleted = Boolean(m.demoCompletedAt || demoRequested || (steps.includes('demo_choice') && (steps.includes('free_access') || furthestRank >= stepRank('inst_type'))));
  const freeTrialStarted = Boolean(m.trialStartedAt || steps.includes('free_access') || (s.entryPath === 'trial' && steps.length > 1) || s.selectedPlan === 'trial');
  const detailsCompleted = Boolean(m.detailsCompletedAt || (hasInstName && (hasContactInfo || hasStrength)));
  const modulesConfiguredCount = Math.max(
    Array.isArray(s.modulesConfigured) ? s.modulesConfigured.length : 0,
    Number(s.configuredModulesCount) || 0,
    furthestRank >= stepRank('plan_select') && steps.includes('config') ? 5 : 0
  );
  const modulesSelected = Boolean(modulesConfiguredCount > 0 || demoMods.length > 0 || steps.includes('config'));
  const addonsSelected = Boolean(addons.length > 0 || (Array.isArray(s.addonsExplored) && s.addonsExplored.length > 0));
  const configCompleted = Boolean(m.configCompletedAt || modulesConfiguredCount >= 5 || (furthestRank >= stepRank('plan_select') && steps.includes('config')));
  const planViewed = Boolean(m.planViewedAt || steps.includes('plan_select') || steps.includes('free_trial') || furthestRank >= stepRank('plan_select'));
  const planSelected = Boolean(m.planSelectedAt || (s.selectedPlan && s.selectedPlan !== 'null') || furthestRank >= stepRank('proposal'));
  const proposalGenerated = Boolean(m.proposalAt || steps.includes('proposal') || furthestRank >= stepRank('proposal'));
  const mouSigned = Boolean(m.mouSignedAt || s.isSigned || steps.includes('invoice') || furthestRank >= stepRank('invoice'));
  const invoiceGenerated = Boolean(m.invoiceAt || steps.includes('invoice') || furthestRank >= stepRank('invoice'));
  const paymentCompleted = Boolean(m.paymentCompletedAt || s.paymentCompleted);
  const accountCreated = Boolean(m.accountCreatedAt || s.isAccountCreated || steps.includes('add_class') || steps.includes('add_subject') || steps.includes('import_data'));
  const classSetupCompleted = Boolean(m.classesConfiguredAt || (Number(s.classesCount) > 0));
  const dataImportCompleted = Boolean(m.dataImportCompletedAt || (Number(s.importedStudentsCount) > 0));
  const trialCompleted = Boolean(freeTrialStarted && (accountCreated || dataImportCompleted));
  const pricingViewed = Boolean(planViewed || proposalGenerated || invoiceGenerated);
  const isPlanComparison = Boolean(plansCompared.length >= 2 || cyclesCompared.length >= 2 || currenciesCompared.length >= 2);
  const isReturning = Boolean(s.isReturning || (Number(s.visitNumber) || 1) > 1);

  const hasConverted = Boolean(mouSigned || paymentCompleted || accountCreated || dataImportCompleted);
  const convertedTimestamp = m.convertedAt || m.mouSignedAt || m.paymentCompletedAt || m.accountCreatedAt || (hasConverted ? s.lastSeen : null);
  let timeToConversionMs = null;
  if (hasConverted && convertedTimestamp && s.startedAt) {
    const diff = new Date(convertedTimestamp).getTime() - new Date(s.startedAt).getTime();
    if (!isNaN(diff) && diff >= 0) timeToConversionMs = diff;
  }

  // Engagement Score (0 - 100)
  let engagementScore = 0;
  engagementScore += Math.min(35, Math.round((steps.length / STEP_ORDER.length) * 35));
  if (hasInstName) engagementScore += 10;
  if (hasContactInfo) engagementScore += 10;
  if (demoStarted) engagementScore += 8;
  if (demoRequested) engagementScore += 10;
  if (demoMods.length > 0) engagementScore += Math.min(7, demoMods.length * 3);
  if (addons.length > 0) engagementScore += Math.min(8, addons.length * 3);
  if (configCompleted) engagementScore += 7;
  if (planViewed) engagementScore += 5;
  if (isPlanComparison) engagementScore += 5;
  if (proposalGenerated || mouSigned || accountCreated) engagementScore += 5;
  engagementScore = Math.min(100, engagementScore);

  // Purchase Intent (High / Medium / Low)
  let intentLevel = 'Low';
  if (hasConverted || proposalGenerated || demoRequested || engagementScore >= 60 || (planViewed && hasContactInfo && (s.selectedPlan && s.selectedPlan !== 'trial'))) {
    intentLevel = 'High';
  } else if (engagementScore >= 30 || detailsCompleted || configCompleted || planViewed || demoCompleted) {
    intentLevel = 'Medium';
  }

  // Sales Readiness Score (0 - 100)
  let salesReadinessScore = 0;
  if (s.contactEmail) salesReadinessScore += 20;
  if (s.contactPhone) salesReadinessScore += 20;
  if (hasInstName) salesReadinessScore += 15;
  if (hasStrength) salesReadinessScore += 10;
  if (pricingViewed) salesReadinessScore += 15;
  if (addons.length > 0 || modulesConfiguredCount > 0) salesReadinessScore += 10;
  if (intentLevel === 'High') salesReadinessScore += 10;
  else if (intentLevel === 'Medium') salesReadinessScore += 5;
  salesReadinessScore = Math.min(100, salesReadinessScore);

  // Follow-up Required
  const statusVal = crm.status || 'New';
  const isClosed = statusVal === 'Won' || statusVal === 'Lost';
  const followUpRequired = !isClosed && (
    statusVal === 'Follow-up Required' ||
    ((hasContactInfo || hasInstName || intentLevel !== 'Low') && !accountCreated && !dataImportCompleted)
  );

  // Competitor comparison signals
  const hasCompetitorInterest = compTriggers.length > 0 || (s.competitorSignals && s.competitorSignals.count > 0) || isPlanComparison;

  const sourceChannel = (s.source && s.source.channel) ? s.source.channel : (s.entryPath === 'demo' ? 'Demo CTA' : 'Direct');

  return {
    ...s,
    furthestStep: furthest,
    furthestStepLabel: STEP_LABELS[furthest] || furthest,
    viewCount: Math.max(1, Number(s.viewCount) || 1),
    visitorKey: s.visitorId || (s.contactEmail ? 'email:' + String(s.contactEmail).toLowerCase() : s.sessionId),
    sourceChannel,
    hasContactInfo,
    hasInstName,
    hasStrength,
    isReturning,
    isPlanComparison,
    hasCompetitorInterest,
    competitorTriggers: compTriggers,
    hasConverted,
    timeToConversionMs,
    engagementScore,
    intentLevel,
    salesReadinessScore,
    followUpRequired,
    dropOffStage: (accountCreated || dataImportCompleted) ? null : furthest,
    crm: {
      status: statusVal,
      owner: crm.owner || '',
      followUpDate: crm.followUpDate || null,
      notes: Array.isArray(crm.notes) ? crm.notes : [],
      updatedAt: crm.updatedAt || null
    },
    flags: {
      demoStarted,
      demoRequested,
      demoCompleted,
      freeTrialStarted,
      detailsCompleted,
      modulesSelected,
      addonsSelected,
      configCompleted,
      planViewed,
      planSelected,
      proposalGenerated,
      mouSigned,
      invoiceGenerated,
      paymentCompleted,
      accountCreated,
      classSetupCompleted,
      dataImportCompleted,
      trialCompleted,
      pricingViewed
    }
  };
}

function filterByRange(leads, range) {
  if (!range || range === 'all') return leads;
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  return leads.filter(l => {
    const t = new Date(l.lastSeen || l.startedAt).getTime();
    if (isNaN(t)) return true;
    if (range === 'today') return t >= startOfToday.getTime();
    if (range === '7d') return t >= now - 7 * 86400000;
    if (range === '30d') return t >= now - 30 * 86400000;
    return true;
  });
}

function computeCrmAnalytics(rawLogs, range = 'all') {
  const allEnriched = (Array.isArray(rawLogs) ? rawLogs : []).map(enrichLead);
  const leads = filterByRange(allEnriched, range).sort(
    (a, b) => new Date(b.lastSeen || b.startedAt) - new Date(a.lastSeen || a.startedAt)
  );

  const totalSessions = leads.length;
  const uniqueVisitorKeys = new Set(leads.map(l => l.visitorKey));
  const totalProductViews = leads.reduce((sum, l) => sum + (l.viewCount || 1), 0);
  const uniqueProductVisitors = uniqueVisitorKeys.size;

  const countFlag = (key) => leads.filter(l => l.flags[key]).length;

  const dataImportCompleted = countFlag('dataImportCompleted');
  const accountCreatedCount = countFlag('accountCreated');
  const setupCompletionRate = totalSessions > 0
    ? Number(((accountCreatedCount / totalSessions) * 100).toFixed(1))
    : 0;

  const productMetrics = {
    totalProductViews,
    uniqueProductVisitors,
    demoStarted: countFlag('demoStarted'),
    demoCompleted: countFlag('demoCompleted'),
    freeTrialStarted: countFlag('freeTrialStarted'),
    institutionDetailsCompleted: countFlag('detailsCompleted'),
    modulesSelected: countFlag('modulesSelected'),
    addonsSelected: countFlag('addonsSelected'),
    configurationCompleted: countFlag('configCompleted'),
    planViewed: countFlag('planViewed'),
    planSelected: countFlag('planSelected'),
    proposalGenerated: countFlag('proposalGenerated'),
    mouSigned: countFlag('mouSigned'),
    invoiceGenerated: countFlag('invoiceGenerated'),
    paymentCompleted: countFlag('paymentCompleted'),
    accountCreated: countFlag('accountCreated'),
    classSetupCompleted: countFlag('classSetupCompleted'),
    dataImportCompleted,
    setupCompletionRate
  };

  // CRM Metrics (15)
  const nowMs = Date.now();
  const activeCutoff = nowMs - 24 * 3600 * 1000;
  const activeLeads = leads.filter(l => {
    const t = new Date(l.lastSeen || l.startedAt).getTime();
    return t >= activeCutoff && l.crm.status !== 'Won' && l.crm.status !== 'Lost';
  }).length;

  const identifiedLeads = leads.filter(l => l.hasInstName || l.hasContactInfo).length;
  const returningVisitors = leads.filter(l => l.isReturning).length;
  const avgEngagementScore = totalSessions > 0
    ? Math.round(leads.reduce((s, l) => s + l.engagementScore, 0) / totalSessions)
    : 0;

  const intentHigh = leads.filter(l => l.intentLevel === 'High').length;
  const intentMed = leads.filter(l => l.intentLevel === 'Medium').length;
  const intentLow = leads.filter(l => l.intentLevel === 'Low').length;

  // Drop-off Stage aggregation
  const dropOffCounts = {};
  leads.forEach(l => {
    if (l.dropOffStage) {
      dropOffCounts[l.dropOffStage] = (dropOffCounts[l.dropOffStage] || 0) + 1;
    }
  });
  let topDropOffStage = { stepId: 'none', label: 'None', count: 0 };
  Object.entries(dropOffCounts).forEach(([stepId, count]) => {
    if (count > topDropOffStage.count) {
      topDropOffStage = { stepId, label: STEP_LABELS[stepId] || stepId, count };
    }
  });

  const convertedLeads = leads.filter(l => l.hasConverted);
  const conversionRate = totalSessions > 0
    ? Number(((convertedLeads.length / totalSessions) * 100).toFixed(1))
    : 0;

  const followUpRequired = leads.filter(l => l.followUpRequired).length;

  const convTimes = convertedLeads.map(l => l.timeToConversionMs).filter(v => v !== null && v >= 0);
  const avgConvMs = convTimes.length > 0 ? convTimes.reduce((a, b) => a + b, 0) / convTimes.length : 0;
  const avgTimeToConversionHours = Number((avgConvMs / 3600000).toFixed(1));
  const avgTimeToConversionDays = Number((avgConvMs / 86400000).toFixed(2));

  // Feature Interest Heatmap (Core Modules + Add-ons)
  const featureMap = {};
  const initFeature = (id, name, category) => {
    if (!featureMap[id]) {
      featureMap[id] = {
        id,
        name,
        category,
        School: 0,
        Institute: 0,
        College: 0,
        demoViews: 0,
        selections: 0,
        configs: 0,
        totalInterest: 0
      };
    }
    return featureMap[id];
  };

  ['pre_admission_admission', 'fees', 'exam', 'hrms', 'portals_dashboards'].forEach(id => {
    initFeature(id, CORE_MODULE_NAMES[id], 'Core Module');
  });
  Object.keys(ADDON_NAMES).forEach(id => {
    initFeature(id, ADDON_NAMES[id], 'Add-on');
  });

  leads.forEach(l => {
    const instType = ['School', 'Institute', 'College'].includes(l.institutionType) ? l.institutionType : 'School';
    const touched = new Set();

    (l.demoModulesViewed || []).forEach(rawMod => {
      const normId = rawMod === 'pre_admission' ? 'pre_admission_admission'
        : (rawMod === 'exam_eval' || rawMod === 'report_exam') ? 'exam' : rawMod;
      const f = initFeature(normId, CORE_MODULE_NAMES[normId] || normId, 'Core Module');
      f.demoViews += 1;
      touched.add(normId);
    });

    (l.modulesConfigured || []).forEach(modId => {
      const f = initFeature(modId, CORE_MODULE_NAMES[modId] || modId, 'Core Module');
      f.configs += 1;
      touched.add(modId);
    });

    if (l.flags.configCompleted && (!l.modulesConfigured || l.modulesConfigured.length === 0)) {
      ['pre_admission_admission', 'fees', 'exam', 'hrms', 'portals_dashboards'].forEach(modId => {
        const f = initFeature(modId, CORE_MODULE_NAMES[modId], 'Core Module');
        f.configs += 1;
        touched.add(modId);
      });
    }

    (l.addons || []).forEach(addonId => {
      const f = initFeature(addonId, ADDON_NAMES[addonId] || addonId, 'Add-on');
      f.selections += 1;
      touched.add(addonId);
    });

    touched.forEach(fid => {
      featureMap[fid][instType] += 1;
      featureMap[fid].totalInterest += 1;
    });
  });

  const featureInterestHeatmap = Object.values(featureMap).sort((a, b) => b.totalInterest - a.totalInterest);
  const topFeatureInterest = featureInterestHeatmap[0] && featureInterestHeatmap[0].totalInterest > 0
    ? { name: featureInterestHeatmap[0].name, count: featureInterestHeatmap[0].totalInterest }
    : { name: '—', count: 0 };

  const crmMetrics = {
    totalLeads: totalSessions,
    identifiedLeads,
    activeLeads,
    returningVisitors,
    demoViewed: countFlag('demoStarted'),
    demoRequested: countFlag('demoRequested'),
    featureInterest: topFeatureInterest,
    pricingViewed: countFlag('pricingViewed'),
    planComparison: leads.filter(l => l.isPlanComparison).length,
    trialStarted: countFlag('freeTrialStarted'),
    trialCompleted: countFlag('trialCompleted'),
    avgEngagementScore,
    purchaseIntent: { high: intentHigh, medium: intentMed, low: intentLow },
    topDropOffStage,
    conversionRate,
    convertedCount: convertedLeads.length,
    followUpRequired,
    avgTimeToConversionHours,
    avgTimeToConversionDays
  };

  // Advanced 3: Engagement Timeline (Daily Buckets)
  const dailyMap = {};
  leads.forEach(l => {
    const day = (l.startedAt || new Date().toISOString()).slice(0, 10);
    if (!dailyMap[day]) {
      dailyMap[day] = { date: day, views: 0, leads: 0, demos: 0, trials: 0, conversions: 0 };
    }
    dailyMap[day].views += (l.viewCount || 1);
    dailyMap[day].leads += 1;
    if (l.flags.demoStarted) dailyMap[day].demos += 1;
    if (l.flags.freeTrialStarted) dailyMap[day].trials += 1;
    if (l.hasConverted) dailyMap[day].conversions += 1;
  });
  const engagementTimeline = Object.values(dailyMap).sort((a, b) => a.date.localeCompare(b.date)).slice(-14);

  // Advanced 4: Lead Journey Funnel
  const funnelCounts = {};
  STEP_ORDER.forEach(s => { funnelCounts[s] = 0; });
  leads.forEach(l => {
    const visitedSet = new Set(l.steps || []);
    const fRank = stepRank(l.furthestStep);
    STEP_ORDER.forEach((stepId, idx) => {
      if (visitedSet.has(stepId) || (fRank >= idx && idx >= 2 && stepId !== 'demo_choice')) {
        funnelCounts[stepId] += 1;
      }
    });
  });
  const leadJourneyFunnel = STEP_ORDER.map((stepId, idx) => {
    const count = funnelCounts[stepId];
    const prevCount = idx > 0 ? Math.max(1, funnelCounts[STEP_ORDER[idx - 1]]) : Math.max(1, totalSessions);
    return {
      stepId,
      label: STEP_LABELS[stepId],
      count,
      pctOfTotal: totalSessions > 0 ? Math.round((count / totalSessions) * 100) : 0,
      stepRetentionPct: Math.min(100, Math.round((count / prevCount) * 100)),
      dropOffCount: dropOffCounts[stepId] || 0
    };
  });

  // Advanced 5: Competitor Comparison Interest
  const compLeads = leads.filter(l => l.hasCompetitorInterest);
  const competitorComparisonInterest = {
    totalLeadsWithInterest: compLeads.length,
    totalSignals: compLeads.reduce((s, l) => s + Math.max(1, (l.competitorTriggers || []).length), 0),
    breakdown: {
      multiPlan: leads.filter(l => (l.plansCompared || []).length >= 2).length,
      multiCycleOrCurrency: leads.filter(l => (l.cyclesCompared || []).length >= 2 || (l.currenciesCompared || []).length >= 2).length,
      competitorQueries: leads.filter(l => (l.competitorSignals && l.competitorSignals.count > 0)).length
    },
    topLeads: compLeads.slice(0, 6).map(l => ({
      sessionId: l.sessionId,
      institutionName: l.institutionName || 'Anonymous Visitor',
      triggers: l.competitorTriggers,
      engagementScore: l.engagementScore,
      intentLevel: l.intentLevel
    }))
  };

  // Advanced 6: Sales Readiness Score
  const salesReadinessLeaderboard = [...leads]
    .filter(l => l.salesReadinessScore > 0)
    .sort((a, b) => b.salesReadinessScore - a.salesReadinessScore)
    .slice(0, 10)
    .map(l => ({
      sessionId: l.sessionId,
      institutionName: l.institutionName || 'Unnamed Lead',
      contactPerson: l.contactPerson || '—',
      contactPhone: l.contactPhone || '',
      contactEmail: l.contactEmail || '',
      salesReadinessScore: l.salesReadinessScore,
      intentLevel: l.intentLevel,
      furthestStepLabel: l.furthestStepLabel,
      crmStatus: l.crm.status
    }));
  const salesReadinessDistribution = {
    readyNow: leads.filter(l => l.salesReadinessScore >= 70).length,
    warm: leads.filter(l => l.salesReadinessScore >= 40 && l.salesReadinessScore < 70).length,
    early: leads.filter(l => l.salesReadinessScore < 40).length
  };

  // Advanced 7: Lead Source Performance
  const sourceMap = {};
  leads.forEach(l => {
    const ch = l.sourceChannel || 'Direct';
    if (!sourceMap[ch]) {
      sourceMap[ch] = { channel: ch, leads: 0, identified: 0, converted: 0, totalEng: 0 };
    }
    sourceMap[ch].leads += 1;
    if (l.hasInstName || l.hasContactInfo) sourceMap[ch].identified += 1;
    if (l.hasConverted) sourceMap[ch].converted += 1;
    sourceMap[ch].totalEng += l.engagementScore;
  });
  const leadSourcePerformance = Object.values(sourceMap).map(s => ({
    channel: s.channel,
    leads: s.leads,
    identified: s.identified,
    converted: s.converted,
    conversionRate: s.leads > 0 ? Number(((s.converted / s.leads) * 100).toFixed(1)) : 0,
    avgEngagementScore: s.leads > 0 ? Math.round(s.totalEng / s.leads) : 0
  })).sort((a, b) => b.leads - a.leads);

  // Advanced 8: Institution-wise Engagement
  const instMap = {};
  leads.forEach(l => {
    const key = l.hasInstName
      ? 'inst:' + String(l.institutionName).trim().toLowerCase()
      : (l.contactEmail ? 'email:' + String(l.contactEmail).trim().toLowerCase() : 'anon:' + l.visitorKey);

    if (!instMap[key]) {
      instMap[key] = {
        institutionKey: key,
        institutionName: l.institutionName || (l.contactEmail ? l.contactEmail : 'Anonymous Visitor (' + l.sessionId.slice(-6) + ')'),
        isNamed: l.hasInstName,
        institutionType: l.institutionType || 'School',
        contactPerson: l.contactPerson || '',
        contactEmail: l.contactEmail || '',
        contactPhone: l.contactPhone || '',
        studentStrength: l.studentStrength || null,
        sessionsCount: 0,
        totalViews: 0,
        furthestRank: -1,
        furthestStep: 'landing',
        furthestStepLabel: 'Landing Website',
        maxEngagement: 0,
        maxReadiness: 0,
        intentLevel: 'Low',
        addons: new Set(),
        crmStatus: l.crm.status,
        lastSeen: l.lastSeen || l.startedAt,
        latestSessionId: l.sessionId
      };
    }
    const g = instMap[key];
    g.sessionsCount += 1;
    g.totalViews += (l.viewCount || 1);
    if (!g.contactPerson && l.contactPerson) g.contactPerson = l.contactPerson;
    if (!g.contactEmail && l.contactEmail) g.contactEmail = l.contactEmail;
    if (!g.contactPhone && l.contactPhone) g.contactPhone = l.contactPhone;
    if (!g.studentStrength && l.studentStrength) g.studentStrength = l.studentStrength;
    const r = stepRank(l.furthestStep);
    if (r > g.furthestRank) {
      g.furthestRank = r;
      g.furthestStep = l.furthestStep;
      g.furthestStepLabel = l.furthestStepLabel;
    }
    if (l.engagementScore > g.maxEngagement) g.maxEngagement = l.engagementScore;
    if (l.salesReadinessScore > g.maxReadiness) g.maxReadiness = l.salesReadinessScore;
    if (l.intentLevel === 'High' || (l.intentLevel === 'Medium' && g.intentLevel === 'Low')) {
      g.intentLevel = l.intentLevel;
    }
    (l.addons || []).forEach(a => g.addons.add(ADDON_NAMES[a] || a));
    if (new Date(l.lastSeen || l.startedAt) >= new Date(g.lastSeen)) {
      g.lastSeen = l.lastSeen || l.startedAt;
      g.crmStatus = l.crm.status;
      g.latestSessionId = l.sessionId;
    }
  });

  const institutionEngagement = Object.values(instMap)
    .map(g => ({ ...g, addons: Array.from(g.addons) }))
    .sort((a, b) => (b.isNamed - a.isNamed) || (b.maxEngagement - a.maxEngagement) || (new Date(b.lastSeen) - new Date(a.lastSeen)));

  return {
    productMetrics,
    crmMetrics,
    advancedMetrics: {
      featureInterestHeatmap,
      leadIntentDistribution: { high: intentHigh, medium: intentMed, low: intentLow, total: totalSessions, avgScore: avgEngagementScore },
      engagementTimeline,
      leadJourneyFunnel,
      competitorComparisonInterest,
      salesReadinessLeaderboard,
      salesReadinessDistribution,
      leadSourcePerformance,
      institutionEngagement
    },
    leads
  };
}

module.exports = {
  STEP_LABELS,
  STEP_ORDER,
  applyTelemetryEvent,
  enrichLead,
  computeCrmAnalytics
};
