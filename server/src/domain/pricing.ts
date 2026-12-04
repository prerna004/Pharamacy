import { computeUnitMrpPaise, PackConfig, SellingUnit, toBaseUnits } from './fractionMath.js';

export interface LinePricingInput {
  pack: PackConfig;
  sellingUnit: SellingUnit;
  quantity: number;
  stripMrpPaise: number;
  gstBps: number; // e.g., 1200 = 12.00%
  discountBps: number; // e.g., 500 = 5.00%
  nppaCeilingStripPaise?: number | null;
}

export interface LinePricingOutput {
  baseUnits: number;
  unitPricePaise: number;
  grossPaise: number;
  discountPaise: number;
  lineTotalPaise: number; // MRP-inclusive retail price after discount
  taxablePaise: number;
  gstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  dpcoCeilingExceeded: boolean;
}

/**
 * Deterministic half-up integer multiplication/division: round((numerator) / denominator)
 */
export function roundDivHalfUp(numerator: number, denominator: number): number {
  if (denominator <= 0) throw new Error('Denominator must be positive');
  if (numerator >= 0) {
    return Math.floor((numerator * 2 + denominator) / (2 * denominator));
  }
  return -Math.floor((-numerator * 2 + denominator) / (2 * denominator));
}

/**
 * Calculates GST-inclusive Indian retail pharmacy billing line in integer paise.
 * Zero floating-point operations are used.
 */
export function calculateRetailLinePricing(input: LinePricingInput): LinePricingOutput {
  if (!Number.isInteger(input.gstBps) || input.gstBps < 0 || input.gstBps > 2800) {
    throw new Error('GST rate must be between 0 and 2800 bps (28%).');
  }
  if (!Number.isInteger(input.discountBps) || input.discountBps < 0 || input.discountBps > 10000) {
    throw new Error('Discount must be between 0 and 10000 bps (100%).');
  }

  const baseUnits = toBaseUnits(input.pack, input.sellingUnit, input.quantity);
  const unitPricePaise = computeUnitMrpPaise(input.stripMrpPaise, input.pack, input.sellingUnit);
  const grossPaise = unitPricePaise * input.quantity;
  const discountPaise = roundDivHalfUp(grossPaise * input.discountBps, 10000);
  const lineTotalPaise = grossPaise - discountPaise;

  // Back-calculate taxable value and GST from MRP-inclusive retail total:
  // taxable = round(lineTotal * 10000 / (10000 + gstBps))
  const taxablePaise = roundDivHalfUp(lineTotalPaise * 10000, 10000 + input.gstBps);
  const gstPaise = lineTotalPaise - taxablePaise;
  const cgstPaise = Math.floor(gstPaise / 2);
  const sgstPaise = gstPaise - cgstPaise;

  const dpcoCeilingExceeded =
    typeof input.nppaCeilingStripPaise === 'number' &&
    input.nppaCeilingStripPaise > 0 &&
    input.stripMrpPaise > input.nppaCeilingStripPaise;

  return {
    baseUnits,
    unitPricePaise,
    grossPaise,
    discountPaise,
    lineTotalPaise,
    taxablePaise,
    gstPaise,
    cgstPaise,
    sgstPaise,
    dpcoCeilingExceeded,
  };
}

export interface InvoiceTotals {
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  gstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
}

export function aggregateInvoiceTotals(lines: LinePricingOutput[]): InvoiceTotals {
  let subtotalPaise = 0;
  let discountPaise = 0;
  let taxablePaise = 0;
  let gstPaise = 0;
  let cgstPaise = 0;
  let sgstPaise = 0;
  let rawTotal = 0;

  for (const line of lines) {
    subtotalPaise += line.grossPaise;
    discountPaise += line.discountPaise;
    taxablePaise += line.taxablePaise;
    gstPaise += line.gstPaise;
    cgstPaise += line.cgstPaise;
    sgstPaise += line.sgstPaise;
    rawTotal += line.lineTotalPaise;
  }

  // Round payable to nearest Rupee (100 paise) per standard Indian GST invoice practice
  const roundedTotal = roundDivHalfUp(rawTotal, 100) * 100;
  const roundOffPaise = roundedTotal - rawTotal;

  return {
    subtotalPaise,
    discountPaise,
    taxablePaise,
    gstPaise,
    cgstPaise,
    sgstPaise,
    roundOffPaise,
    totalPaise: roundedTotal,
  };
}

/**
 * Computes effective net landed cost per paid unit for distributor scheme comparison (e.g. "10+1" + 2% CD).
 */
export function computeSchemeNetCostPaise(
  ptsPaise: number,
  schemeText: string,
  cashDiscountBps: number
): { paidQty: number; freeQty: number; effectiveUnitCostPaise: number } {
  const match = /^\s*(\d+)\s*\+\s*(\d+)\s*$/.exec(schemeText || '0+0');
  const paidQty = match ? Number(match[1]) : 10;
  const freeQty = match ? Number(match[2]) : 0;
  const totalReceived = Math.max(1, paidQty + freeQty);
  const grossPaid = ptsPaise * Math.max(1, paidQty);
  const afterCd = grossPaid - roundDivHalfUp(grossPaid * Math.max(0, cashDiscountBps), 10000);
  const effectiveUnitCostPaise = roundDivHalfUp(afterCd, totalReceived);
  return { paidQty, freeQty, effectiveUnitCostPaise };
}
