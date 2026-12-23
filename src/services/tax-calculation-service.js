import {
  INVOICE_DOCUMENT_TYPES,
  SUPPLY_TYPES,
  resolveIndianStateInfo,
} from '../constants/tax-constants.js';
import { AppError } from '../utils/app-error.js';

const assertSafeNonNegInt = (val, field) => {
  if (!Number.isSafeInteger(val) || val < 0) {
    throw new AppError(
      `Invalid monetary integer paise for ${field}`,
      400,
      'PRICE_CALCULATION_INVALID',
    );
  }
  return val;
};

/**
 * Half-up integer division: round(numerator / denominator) using integer math.
 */
export const divideRoundHalfUp = (numerator, denominator) => {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new AppError('Invalid integer division inputs', 400, 'PRICE_CALCULATION_INVALID');
  }
  return Math.floor((numerator * 2 + denominator) / (2 * denominator));
};

/**
 * Deterministic largest-remainder allocation of `totalAmount` across `weights`.
 */
export const allocateProportionally = (totalAmount, weights) => {
  assertSafeNonNegInt(totalAmount, 'totalAmount');
  if (!Array.isArray(weights) || weights.length === 0) return [];
  if (totalAmount === 0) return weights.map(() => 0);

  const totalWeight = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (totalWeight <= 0) {
    const base = Math.floor(totalAmount / weights.length);
    const rem = totalAmount - base * weights.length;
    return weights.map((_, i) => base + (i < rem ? 1 : 0));
  }

  const parts = weights.map((w, index) => {
    const safeW = Math.max(0, w);
    const exactNumerator = totalAmount * safeW;
    const floorVal = Math.floor(exactNumerator / totalWeight);
    const remainder = exactNumerator % totalWeight;
    return { index, floorVal, remainder };
  });

  const allocatedSum = parts.reduce((s, p) => s + p.floorVal, 0);
  const remaining = totalAmount - allocatedSum;

  const byRemainder = [...parts].sort((a, b) =>
    b.remainder !== a.remainder ? b.remainder - a.remainder : a.index - b.index,
  );

  for (let i = 0; i < remaining; i += 1) {
    byRemainder[i].floorVal += 1;
  }

  return parts.map((p) => p.floorVal);
};

export const splitCgstSgstIgst = ({ taxAmount, supplyType }) => {
  assertSafeNonNegInt(taxAmount, 'taxAmount');
  if (supplyType === SUPPLY_TYPES.EXEMPT_NON_GST || taxAmount === 0) {
    return { cgst: 0, sgst: 0, igst: 0 };
  }
  if (supplyType === SUPPLY_TYPES.INTER_STATE) {
    return { cgst: 0, sgst: 0, igst: taxAmount };
  }
  const cgst = Math.floor(taxAmount / 2);
  const sgst = taxAmount - cgst;
  return { cgst, sgst, igst: 0 };
};

export const resolveHybridGstRate = ({ productGstPercent, unitSalePrice, taxSettings }) => {
  if (typeof productGstPercent === 'number' && Number.isFinite(productGstPercent)) {
    return { ratePercent: productGstPercent, source: 'product_override' };
  }

  const rule = taxSettings?.apparelRule;
  if (rule?.enabled) {
    const ratePercent =
      unitSalePrice <= rule.thresholdPaise
        ? rule.belowThresholdPercent
        : rule.aboveThresholdPercent;
    if (typeof ratePercent === 'number' && Number.isFinite(ratePercent)) {
      return { ratePercent, source: 'apparel_rule' };
    }
  }

  return null;
};

export const resolveSellerStateCode = (settings) => {
  const explicit = settings?.tax?.sellerStateCode;
  if (explicit) {
    const info = resolveIndianStateInfo(explicit);
    if (info) return info.stateCode;
  }
  const gstin = settings?.tax?.gstin;
  if (typeof gstin === 'string' && gstin.length >= 2) {
    const info = resolveIndianStateInfo(gstin.slice(0, 2));
    if (info) return info.stateCode;
  }
  const addrState = settings?.general?.businessAddress?.state;
  const info = resolveIndianStateInfo(addrState);
  return info ? info.stateCode : null;
};

export const resolvePlaceOfSupply = ({ billingAddress, shippingAddress }) => {
  const sourceAddress = billingAddress || shippingAddress;
  if (!sourceAddress) return null;
  const info = resolveIndianStateInfo(sourceAddress.state);
  if (!info) return null;
  return {
    stateCode: info.stateCode,
    stateName: info.stateName,
    source: billingAddress ? 'billing_address' : 'shipping_address',
  };
};

const computeComponentTax = ({ amount, ratePercent, mode }) => {
  assertSafeNonNegInt(amount, 'taxableComponentAmount');
  if (amount === 0 || ratePercent === 0) {
    return { taxableValue: amount, taxAmount: 0, totalAmount: amount };
  }

  if (mode === 'inclusive') {
    const taxableValue = divideRoundHalfUp(amount * 100, 100 + ratePercent);
    const taxAmount = amount - taxableValue;
    return { taxableValue, taxAmount, totalAmount: amount };
  }

  const taxAmount = divideRoundHalfUp(amount * ratePercent, 100);
  return { taxableValue: amount, taxAmount, totalAmount: amount + taxAmount };
};

/**
 * Computes deterministic, integer-paise tax breakdown for items, shipping, and COD charges.
 * Never invents statutory defaults: fails closed (`ready: false`) when GST config is incomplete.
 */
export const calculateOrderTaxBreakdown = ({
  lines,
  shippingCharge = 0,
  codCharge = 0,
  settings,
  billingAddress = null,
  shippingAddress = null,
  requireApprovedPolicy = false,
}) => {
  assertSafeNonNegInt(shippingCharge, 'shippingCharge');
  assertSafeNonNegInt(codCharge, 'codCharge');

  const taxSettings = settings?.tax || {};
  const gstRegistered = Boolean(taxSettings.gstRegistered);
  const taxMode = taxSettings.taxPricingMode || 'inclusive';
  const taxPolicyApproved = Boolean(taxSettings.taxPolicyApproved);

  if (requireApprovedPolicy && !taxPolicyApproved) {
    return {
      ready: false,
      readinessErrors: ['TAX_POLICY_NOT_APPROVED'],
      documentType: gstRegistered
        ? INVOICE_DOCUMENT_TYPES.TAX_INVOICE
        : INVOICE_DOCUMENT_TYPES.COMMERCIAL_INVOICE,
      additionalTax: null,
      taxSnapshot: null,
      lineBreakdowns: [],
    };
  }

  if (!gstRegistered) {
    if (taxMode === 'exclusive') {
      return {
        ready: false,
        readinessErrors: ['TAX_CONFIGURATION_INCOMPLETE'],
        documentType: INVOICE_DOCUMENT_TYPES.TAX_INVOICE,
        additionalTax: null,
        taxSnapshot: null,
        lineBreakdowns: [],
      };
    }

    const lineBreakdowns = lines.map((line) => ({
      productId: line.productId,
      variantSku: line.variantSku,
      gstPercent: 0,
      hsnCode: line.hsnCode ?? null,
      taxableValue: line.lineNetSubtotal,
      taxAmount: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      totalLineAmount: line.lineNetSubtotal,
    }));

    const totalTaxable =
      lineBreakdowns.reduce((s, l) => s + l.taxableValue, 0) + shippingCharge + codCharge;

    return {
      ready: true,
      readinessErrors: [],
      documentType: INVOICE_DOCUMENT_TYPES.COMMERCIAL_INVOICE,
      supplyType: SUPPLY_TYPES.EXEMPT_NON_GST,
      additionalTax: 0,
      lineBreakdowns,
      taxSnapshot: {
        documentType: INVOICE_DOCUMENT_TYPES.COMMERCIAL_INVOICE,
        gstRegistered: false,
        taxMode,
        supplyType: SUPPLY_TYPES.EXEMPT_NON_GST,
        sellerStateCode: resolveSellerStateCode(settings),
        placeOfSupplyStateCode:
          resolvePlaceOfSupply({ billingAddress, shippingAddress })?.stateCode || null,
        placeOfSupplyStateName:
          resolvePlaceOfSupply({ billingAddress, shippingAddress })?.stateName || null,
        taxableAmount: totalTaxable,
        cgstTotal: 0,
        sgstTotal: 0,
        igstTotal: 0,
        totalTax: 0,
        shippingTaxableAmount: shippingCharge,
        shippingTaxAmount: 0,
        codTaxableAmount: codCharge,
        codTaxAmount: 0,
        rateGroups: [],
      },
    };
  }

  // GST-registered path: validate seller GSTIN, legal name, state code, and place of supply
  const sellerStateCode = resolveSellerStateCode(settings);
  const placeOfSupply = resolvePlaceOfSupply({ billingAddress, shippingAddress });

  if (!taxSettings.gstin || !sellerStateCode || !placeOfSupply) {
    return {
      ready: false,
      readinessErrors: ['TAX_CONFIGURATION_INCOMPLETE'],
      documentType: INVOICE_DOCUMENT_TYPES.TAX_INVOICE,
      additionalTax: null,
      taxSnapshot: null,
      lineBreakdowns: [],
    };
  }

  const supplyType =
    sellerStateCode === placeOfSupply.stateCode
      ? SUPPLY_TYPES.INTRA_STATE
      : SUPPLY_TYPES.INTER_STATE;

  // Resolve rate for every line
  const resolvedLines = [];
  for (const line of lines) {
    const resolved = resolveHybridGstRate({
      productGstPercent: line.gstPercent,
      unitSalePrice: line.unitSalePrice,
      taxSettings,
    });
    if (!resolved) {
      return {
        ready: false,
        readinessErrors: ['TAX_CONFIGURATION_INCOMPLETE'],
        documentType: INVOICE_DOCUMENT_TYPES.TAX_INVOICE,
        additionalTax: null,
        taxSnapshot: null,
        lineBreakdowns: [],
      };
    }
    resolvedLines.push({ ...line, gstPercent: resolved.ratePercent });
  }

  const lineBreakdowns = resolvedLines.map((line) => {
    const comp = computeComponentTax({
      amount: line.lineNetSubtotal,
      ratePercent: line.gstPercent,
      mode: taxMode,
    });
    const split = splitCgstSgstIgst({ taxAmount: comp.taxAmount, supplyType });
    return {
      productId: line.productId,
      variantSku: line.variantSku,
      gstPercent: line.gstPercent,
      hsnCode: line.hsnCode ?? null,
      taxableValue: comp.taxableValue,
      taxAmount: comp.taxAmount,
      cgstAmount: split.cgst,
      sgstAmount: split.sgst,
      igstAmount: split.igst,
      totalLineAmount: comp.totalAmount,
    };
  });

  const computeExtraChargeTax = (chargeAmount, modeType, separateRate, sacCode) => {
    if (chargeAmount === 0 || modeType === 'exempt') {
      return {
        taxableAmount: chargeAmount,
        taxAmount: 0,
        ratePercent: 0,
        sacCode: sacCode || null,
      };
    }
    if (modeType === 'separate') {
      if (typeof separateRate !== 'number' || !Number.isFinite(separateRate)) {
        return null;
      }
      const comp = computeComponentTax({
        amount: chargeAmount,
        ratePercent: separateRate,
        mode: taxMode,
      });
      return {
        taxableAmount: comp.taxableValue,
        taxAmount: comp.taxAmount,
        ratePercent: separateRate,
        sacCode: sacCode || null,
      };
    }
    // composite: allocate charge proportionally across line net subtotals and tax at each line's rate
    const weights = resolvedLines.map((l) => l.lineNetSubtotal);
    const allocatedCharges = allocateProportionally(chargeAmount, weights);
    let totalTaxable = 0;
    let totalTax = 0;
    for (let i = 0; i < allocatedCharges.length; i += 1) {
      const comp = computeComponentTax({
        amount: allocatedCharges[i],
        ratePercent: resolvedLines[i].gstPercent,
        mode: taxMode,
      });
      totalTaxable += comp.taxableValue;
      totalTax += comp.taxAmount;
    }
    return { taxableAmount: totalTaxable, taxAmount: totalTax, ratePercent: null, sacCode: null };
  };

  if (taxMode === 'exclusive' && (shippingCharge > 0 || codCharge > 0) && !taxPolicyApproved) {
    return {
      ready: false,
      readinessErrors: ['TAX_CONFIGURATION_INCOMPLETE'],
      documentType: INVOICE_DOCUMENT_TYPES.TAX_INVOICE,
      additionalTax: null,
      taxSnapshot: null,
      lineBreakdowns: [],
    };
  }

  const shippingTax = computeExtraChargeTax(
    shippingCharge,
    taxSettings.shippingTaxMode || 'exempt',
    taxSettings.shippingTaxRatePercent,
    taxSettings.shippingSacCode,
  );
  const codTax = computeExtraChargeTax(
    codCharge,
    taxSettings.codTaxMode || 'exempt',
    taxSettings.codTaxRatePercent,
    taxSettings.codSacCode,
  );

  if (!shippingTax || !codTax) {
    return {
      ready: false,
      readinessErrors: ['TAX_CONFIGURATION_INCOMPLETE'],
      documentType: INVOICE_DOCUMENT_TYPES.TAX_INVOICE,
      additionalTax: null,
      taxSnapshot: null,
      lineBreakdowns: [],
    };
  }

  // Group by rate for summary reconciliation
  const groupMap = new Map();
  for (const lb of lineBreakdowns) {
    const existing = groupMap.get(lb.gstPercent) || {
      ratePercent: lb.gstPercent,
      taxableAmount: 0,
      taxAmount: 0,
    };
    existing.taxableAmount += lb.taxableValue;
    existing.taxAmount += lb.taxAmount;
    groupMap.set(lb.gstPercent, existing);
  }

  const rateGroups = [...groupMap.values()]
    .sort((a, b) => a.ratePercent - b.ratePercent)
    .map((g) => {
      const split = splitCgstSgstIgst({ taxAmount: g.taxAmount, supplyType });
      return {
        ratePercent: g.ratePercent,
        taxableAmount: g.taxableAmount,
        cgstAmount: split.cgst,
        sgstAmount: split.sgst,
        igstAmount: split.igst,
        totalTax: g.taxAmount,
      };
    });

  const itemTaxTotal = lineBreakdowns.reduce((s, l) => s + l.taxAmount, 0);
  const itemTaxableTotal = lineBreakdowns.reduce((s, l) => s + l.taxableValue, 0);
  const totalTax = itemTaxTotal + shippingTax.taxAmount + codTax.taxAmount;
  const totalTaxable = itemTaxableTotal + shippingTax.taxableAmount + codTax.taxableAmount;
  const totalSplit = splitCgstSgstIgst({ taxAmount: totalTax, supplyType });

  const allZeroRated = resolvedLines.every((l) => l.gstPercent === 0) && totalTax === 0;
  const documentType = allZeroRated
    ? INVOICE_DOCUMENT_TYPES.BILL_OF_SUPPLY
    : INVOICE_DOCUMENT_TYPES.TAX_INVOICE;

  return {
    ready: true,
    readinessErrors: [],
    documentType,
    supplyType,
    additionalTax: taxMode === 'exclusive' ? totalTax : 0,
    lineBreakdowns,
    taxSnapshot: {
      documentType,
      gstRegistered: true,
      taxMode,
      supplyType,
      sellerStateCode,
      placeOfSupplyStateCode: placeOfSupply.stateCode,
      placeOfSupplyStateName: placeOfSupply.stateName,
      taxableAmount: totalTaxable,
      cgstTotal: totalSplit.cgst,
      sgstTotal: totalSplit.sgst,
      igstTotal: totalSplit.igst,
      totalTax,
      shippingTaxableAmount: shippingTax.taxableAmount,
      shippingTaxAmount: shippingTax.taxAmount,
      codTaxableAmount: codTax.taxableAmount,
      codTaxAmount: codTax.taxAmount,
      rateGroups,
    },
  };
};

export default {
  divideRoundHalfUp,
  allocateProportionally,
  splitCgstSgstIgst,
  resolveHybridGstRate,
  resolveSellerStateCode,
  resolvePlaceOfSupply,
  calculateOrderTaxBreakdown,
};
