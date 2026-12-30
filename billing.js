/**
 * AIVRM Smart CAMPUS — INR-Native Pricing, Normalization & Billing Engine
 * Single source of truth for plan rates, overages, add-ons, GST, annual
 * discounts, and multi-currency display conversion from INR base.
 */

const DEFAULT_BASE_CURRENCY = 'INR';

// INR per 1 unit of target currency (INR is always 1)
// Mirrors the prior rates: 1 USD = 85 INR = 0.92 EUR = 0.79 GBP = 3.67 AED
const DEFAULT_EXCHANGE_RATES = {
  INR: 1,
  USD: 85,
  EUR: 92.39,
  GBP: 107.59,
  AED: 23.16
};

const CURRENCY_META = {
  INR: { code: 'INR', symbol: '₹',    label: 'INR (₹) — Indian Rupee' },
  USD: { code: 'USD', symbol: '$',    label: 'USD ($) — US Dollar' },
  EUR: { code: 'EUR', symbol: '€',    label: 'EUR (€) — Euro' },
  GBP: { code: 'GBP', symbol: '£',    label: 'GBP (£) — British Pound' },
  AED: { code: 'AED', symbol: 'AED ', label: 'AED (د.إ) — UAE Dirham' }
};

const DEFAULT_PRICING_INR = {
  trial: { inrPerStudentMonth: 0,     label: 'Free Trial', cap: 50,   durationDays: 30,   overageINR: 0 },
  basic: { inrPerStudentMonth: 102,   label: 'Basic',      cap: 500,  durationDays: null, overageINR: 34 },
  pro:   { inrPerStudentMonth: 178.5, label: 'Pro',        cap: 1500, durationDays: null, overageINR: 51 },
  royal: { inrPerStudentMonth: 297.5, label: 'Royal',      cap: null, durationDays: null, overageINR: 0 }
};

const DEFAULT_ANNUAL_DISCOUNT_PCT = 20;
const DEFAULT_TAX_PCT = 18;
const DEFAULT_ADDON_MONTHLY_INR = 500;
const DEFAULT_STUDENT_STRENGTH = 650;

function round2(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function toNonNegNumber(value, fallback) {
  if (value === '' || value === null || value === undefined) return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

function toClampedPct(value, fallback) {
  if (value === '' || value === null || value === undefined) return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(99, round2(num)));
}

function normalizeExchangeRates(rawRates) {
  const src = rawRates && typeof rawRates === 'object' ? rawRates : {};
  const rates = { INR: 1 };
  Object.keys(DEFAULT_EXCHANGE_RATES).forEach(code => {
    if (code === 'INR') {
      rates.INR = 1;
      return;
    }
    const candidate = Number(src[code]);
    rates[code] = (Number.isFinite(candidate) && candidate > 0)
      ? round2(candidate)
      : DEFAULT_EXCHANGE_RATES[code];
  });
  return rates;
}

/**
 * Normalizes config.json and automatically migrates legacy USD pricing keys
 * (usdPerStudentMonth / overageUSD) into INR-native keys (inrPerStudentMonth / overageINR).
 * Properly preserves legitimate 0 values for prices, discounts, tax, and add-ons.
 */
function normalizeConfig(rawCfg, fallbackCfg) {
  const base = rawCfg && typeof rawCfg === 'object' ? { ...rawCfg } : {};
  const fb = fallbackCfg && typeof fallbackCfg === 'object' ? fallbackCfg : {};

  const exchangeRates = normalizeExchangeRates(base.exchangeRates || fb.exchangeRates);
  const usdToInrRate = exchangeRates.USD || DEFAULT_EXCHANGE_RATES.USD;

  base.baseCurrency = DEFAULT_BASE_CURRENCY;
  base.exchangeRates = exchangeRates;
  base.annualDiscountPct = toClampedPct(
    base.annualDiscountPct,
    toClampedPct(fb.annualDiscountPct, DEFAULT_ANNUAL_DISCOUNT_PCT)
  );
  base.taxPct = toClampedPct(
    base.taxPct,
    toClampedPct(fb.taxPct, DEFAULT_TAX_PCT)
  );
  base.addonMonthlyINR = round2(toNonNegNumber(
    base.addonMonthlyINR,
    toNonNegNumber(fb.addonMonthlyINR, DEFAULT_ADDON_MONTHLY_INR)
  ));

  const srcPricing = base.pricing && typeof base.pricing === 'object' ? base.pricing : {};
  const normalizedPricing = {};
  ['trial', 'basic', 'pro', 'royal'].forEach(planId => {
    const defPlan = DEFAULT_PRICING_INR[planId];
    const inPlan = srcPricing[planId] && typeof srcPricing[planId] === 'object' ? srcPricing[planId] : {};

    let inrRate;
    if (inPlan.inrPerStudentMonth !== undefined && inPlan.inrPerStudentMonth !== null && inPlan.inrPerStudentMonth !== '') {
      inrRate = round2(toNonNegNumber(inPlan.inrPerStudentMonth, defPlan.inrPerStudentMonth));
    } else if (inPlan.usdPerStudentMonth !== undefined && inPlan.usdPerStudentMonth !== null && inPlan.usdPerStudentMonth !== '') {
      inrRate = round2(toNonNegNumber(inPlan.usdPerStudentMonth, 0) * usdToInrRate);
    } else {
      inrRate = defPlan.inrPerStudentMonth;
    }

    let overageINR;
    if (inPlan.overageINR !== undefined && inPlan.overageINR !== null && inPlan.overageINR !== '') {
      overageINR = round2(toNonNegNumber(inPlan.overageINR, defPlan.overageINR));
    } else if (inPlan.overageUSD !== undefined && inPlan.overageUSD !== null && inPlan.overageUSD !== '') {
      overageINR = round2(toNonNegNumber(inPlan.overageUSD, 0) * usdToInrRate);
    } else {
      overageINR = defPlan.overageINR;
    }

    let cap = defPlan.cap;
    if (inPlan.cap === null || inPlan.cap === '') {
      cap = null;
    } else if (inPlan.cap !== undefined) {
      const parsedCap = parseInt(inPlan.cap, 10);
      cap = (Number.isFinite(parsedCap) && parsedCap > 0) ? parsedCap : null;
    }

    let durationDays = defPlan.durationDays;
    if (inPlan.durationDays === null || inPlan.durationDays === '') {
      durationDays = null;
    } else if (inPlan.durationDays !== undefined) {
      const parsedDays = parseInt(inPlan.durationDays, 10);
      durationDays = (Number.isFinite(parsedDays) && parsedDays > 0) ? parsedDays : null;
    }

    normalizedPricing[planId] = {
      inrPerStudentMonth: planId === 'trial' ? 0 : inrRate,
      label: String(inPlan.label || defPlan.label).trim() || defPlan.label,
      cap,
      durationDays,
      overageINR: planId === 'trial' ? 0 : overageINR
    };
  });
  base.pricing = normalizedPricing;

  if (Array.isArray(base.addons)) {
    base.addons = base.addons.map(a => {
      if (!a || typeof a !== 'object') return a;
      return {
        ...a,
        priceINR: round2(toNonNegNumber(a.priceINR, base.addonMonthlyINR)),
        enabled: a.enabled !== false
      };
    });
  } else if (Array.isArray(fb.addons)) {
    base.addons = fb.addons.map(a => ({
      ...a,
      priceINR: round2(toNonNegNumber(a.priceINR, base.addonMonthlyINR)),
      enabled: a.enabled !== false
    }));
  } else {
    base.addons = [];
  }

  if (!Array.isArray(base.modules)) {
    base.modules = Array.isArray(fb.modules) ? fb.modules : [];
  }

  return base;
}

function getEffectiveStudentStrength(rawStrength) {
  const parsed = parseInt(rawStrength, 10);
  return (Number.isFinite(parsed) && parsed > 0) ? parsed : DEFAULT_STUDENT_STRENGTH;
}

function convertFromINR(amountINR, currCode, exchangeRates) {
  const rates = normalizeExchangeRates(exchangeRates);
  const code = CURRENCY_META[currCode] ? currCode : DEFAULT_BASE_CURRENCY;
  if (code === 'INR') return round2(amountINR);
  return round2(Number(amountINR || 0) / (rates[code] || 1));
}

function formatCurrency(amount, currCode = 'INR') {
  const code = CURRENCY_META[currCode] ? currCode : DEFAULT_BASE_CURRENCY;
  const meta = CURRENCY_META[code];
  const val = round2(amount);
  const hasDecimals = Math.abs(val - Math.round(val)) > 0.001;
  if (code === 'INR') {
    const formatted = hasDecimals
      ? val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : Math.round(val).toLocaleString('en-IN');
    return `${meta.symbol}${formatted}`;
  }
  const formatted = val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${meta.symbol}${formatted}`;
}

/**
 * Computes exact, line-item-consistent billing in both INR (base) and target currency.
 */
function calculateBilling(rawCfg, params = {}) {
  const cfg = normalizeConfig(rawCfg);
  const planId = ['trial', 'basic', 'pro', 'royal'].includes(params.plan) ? params.plan : 'pro';
  const currCode = CURRENCY_META[params.currency] ? params.currency : DEFAULT_BASE_CURRENCY;
  const currMeta = CURRENCY_META[currCode];
  const exchangeRateINRPerUnit = cfg.exchangeRates[currCode] || 1;

  const isAnnual = params.billingCycle !== 'monthly';
  const billingCycle = isAnnual ? 'annual' : 'monthly';
  const billingMonths = isAnnual ? 12 : 1;
  const discountPct = cfg.annualDiscountPct;
  const discountFactor = isAnnual ? (1 - (discountPct / 100)) : 1;
  const taxPct = cfg.taxPct;
  const taxRate = taxPct / 100;

  const usedDefaultStrength = !(Number.isFinite(parseInt(params.studentStrength, 10)) && parseInt(params.studentStrength, 10) > 0);
  const totalStrength = getEffectiveStudentStrength(params.studentStrength);

  const planCfg = cfg.pricing[planId] || DEFAULT_PRICING_INR.pro;
  const cap = planCfg.cap;

  let effectiveSeats = totalStrength;
  let baseSeats = totalStrength;
  let overageSeats = 0;
  let capLimitLabel = 'Unlimited / Flexible';

  if (planId === 'trial') {
    const trialCap = cap || 50;
    effectiveSeats = Math.min(totalStrength, trialCap);
    baseSeats = effectiveSeats;
    capLimitLabel = `${trialCap.toLocaleString('en-IN')} Students Sandbox Limit`;
  } else if (cap !== null && cap > 0) {
    capLimitLabel = `Up to ${cap.toLocaleString('en-IN')} Students`;
    if (totalStrength > cap) {
      baseSeats = cap;
      overageSeats = totalStrength - cap;
    }
  }

  const baseMonthlyINR = planId === 'trial' ? 0 : round2(planCfg.inrPerStudentMonth * discountFactor);
  const overageMonthlyINR = (planId === 'trial' || overageSeats <= 0) ? 0 : round2(planCfg.overageINR * discountFactor);

  const rateInCurr = convertFromINR(baseMonthlyINR, currCode, cfg.exchangeRates);
  const overageRateInCurr = convertFromINR(overageMonthlyINR, currCode, cfg.exchangeRates);

  const basePeriodTotalINR = round2(baseSeats * baseMonthlyINR * billingMonths);
  const overagePeriodTotalINR = round2(overageSeats * overageMonthlyINR * billingMonths);

  const basePeriodTotal = round2(baseSeats * rateInCurr * billingMonths);
  const overagePeriodTotal = round2(overageSeats * overageRateInCurr * billingMonths);

  const selectedAddonIds = Array.isArray(params.addonIds)
    ? new Set(params.addonIds.map(String))
    : new Set();

  const availableAddons = Array.isArray(cfg.addons) ? cfg.addons.filter(a => a && a.enabled !== false) : [];
  const activeAddonsList = availableAddons
    .filter(a => selectedAddonIds.has(String(a.id)))
    .map(a => {
      const priceINR = round2(toNonNegNumber(a.priceINR, cfg.addonMonthlyINR));
      const monthlyInCurr = planId === 'trial' ? 0 : convertFromINR(priceINR, currCode, cfg.exchangeRates);
      const periodTotalINR = planId === 'trial' ? 0 : round2(priceINR * billingMonths);
      const periodTotal = planId === 'trial' ? 0 : round2(monthlyInCurr * billingMonths);
      return {
        id: a.id,
        name: a.name,
        priceINR,
        monthlyInCurr,
        periodTotalINR,
        periodTotal
      };
    });

  const addonsMonthlyINR = planId === 'trial' ? 0 : round2(activeAddonsList.reduce((sum, a) => sum + a.priceINR, 0));
  const addonsMonthlyInCurr = planId === 'trial' ? 0 : round2(activeAddonsList.reduce((sum, a) => sum + a.monthlyInCurr, 0));
  const addonsPeriodTotalINR = planId === 'trial' ? 0 : round2(activeAddonsList.reduce((sum, a) => sum + a.periodTotalINR, 0));
  const addonsPeriodTotal = planId === 'trial' ? 0 : round2(activeAddonsList.reduce((sum, a) => sum + a.periodTotal, 0));

  const periodSubtotalINR = round2(basePeriodTotalINR + overagePeriodTotalINR + addonsPeriodTotalINR);
  const taxINR = planId === 'trial' ? 0 : round2(periodSubtotalINR * taxRate);
  const grandTotalINR = round2(periodSubtotalINR + taxINR);

  const periodSubtotal = round2(basePeriodTotal + overagePeriodTotal + addonsPeriodTotal);
  const tax = planId === 'trial' ? 0 : round2(periodSubtotal * taxRate);
  const grandTotal = round2(periodSubtotal + tax);

  return {
    baseCurrency: DEFAULT_BASE_CURRENCY,
    currencyCode: currCode,
    currencySymbol: currMeta.symbol,
    exchangeRateINRPerUnit,
    plan: planId,
    planLabel: planCfg.label,
    billingCycle,
    isAnnual,
    billingMonths,
    discountPct,
    taxPct,
    totalStrength,
    usedDefaultStrength,
    effectiveSeats,
    cap,
    capLimitLabel,
    baseSeats,
    overageSeats,
    baseMonthlyINR,
    overageMonthlyINR,
    rateInCurr,
    annualRateInCurr: round2(rateInCurr * 12),
    overageRateInCurr,
    basePeriodTotal,
    overagePeriodTotal,
    activeAddonsList,
    activeAddonsCount: activeAddonsList.length,
    addonsMonthlyINR,
    addonsMonthlyInCurr,
    addonsPeriodTotal,
    periodSubtotal,
    tax,
    grandTotal,
    // Always preserve exact INR-base totals for CRM reporting & auditing
    basePeriodTotalINR,
    overagePeriodTotalINR,
    addonsPeriodTotalINR,
    periodSubtotalINR,
    taxINR,
    grandTotalINR,
    formatted: {
      monthlyRate: formatCurrency(rateInCurr, currCode),
      annualRate: formatCurrency(round2(rateInCurr * 12), currCode),
      overageRate: formatCurrency(overageRateInCurr, currCode),
      basePeriodTotal: formatCurrency(basePeriodTotal, currCode),
      overagePeriodTotal: formatCurrency(overagePeriodTotal, currCode),
      addonsPeriodTotal: formatCurrency(addonsPeriodTotal, currCode),
      periodSubtotal: formatCurrency(periodSubtotal, currCode),
      tax: formatCurrency(tax, currCode),
      grandTotal: formatCurrency(grandTotal, currCode),
      grandTotalINR: formatCurrency(grandTotalINR, 'INR')
    }
  };
}

module.exports = {
  DEFAULT_BASE_CURRENCY,
  DEFAULT_EXCHANGE_RATES,
  CURRENCY_META,
  DEFAULT_PRICING_INR,
  DEFAULT_ANNUAL_DISCOUNT_PCT,
  DEFAULT_TAX_PCT,
  DEFAULT_ADDON_MONTHLY_INR,
  DEFAULT_STUDENT_STRENGTH,
  round2,
  toNonNegNumber,
  toClampedPct,
  normalizeExchangeRates,
  normalizeConfig,
  getEffectiveStudentStrength,
  convertFromINR,
  formatCurrency,
  calculateBilling
};
