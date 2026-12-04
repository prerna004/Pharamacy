export type SellingUnit = 'BOX' | 'STRIP' | 'LOOSE';

export interface PackConfig {
  stripsPerBox: number;
  unitsPerStrip: number;
  allowLooseSale: boolean;
  baseUnitName: string;
}

export interface FractionResult {
  baseUnits: number;
  boxesEquivalent: number;
  stripsEquivalent: number;
}

/**
 * Converts a selling unit + integer quantity into exact integer base units
 * (tablets, capsules, vials, bottles). Throws on invalid pack or forbidden loose sales.
 */
export function toBaseUnits(
  pack: PackConfig,
  sellingUnit: SellingUnit,
  quantity: number
): number {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new Error('Quantity must be a positive whole number.');
  }
  if (!Number.isInteger(pack.stripsPerBox) || pack.stripsPerBox <= 0) {
    throw new Error('Invalid pack configuration: stripsPerBox must be positive.');
  }
  if (!Number.isInteger(pack.unitsPerStrip) || pack.unitsPerStrip <= 0) {
    throw new Error('Invalid pack configuration: unitsPerStrip must be positive.');
  }

  if (sellingUnit === 'LOOSE') {
    if (!pack.allowLooseSale) {
      throw new Error(
        `Loose unit sales are not permitted for this product (${pack.baseUnitName} must be sold in full packs).`
      );
    }
    return quantity;
  }

  if (sellingUnit === 'STRIP') {
    return quantity * pack.unitsPerStrip;
  }

  // BOX
  return quantity * pack.stripsPerBox * pack.unitsPerStrip;
}

/**
 * Formats integer base units into human-readable Box / Strip / Loose breakdown.
 */
export function formatBaseUnits(pack: PackConfig, totalBaseUnits: number): string {
  if (!Number.isInteger(totalBaseUnits) || totalBaseUnits < 0) {
    return `0 ${pack.baseUnitName}`;
  }
  const unitsPerBox = pack.stripsPerBox * pack.unitsPerStrip;
  const boxes = Math.floor(totalBaseUnits / unitsPerBox);
  const remAfterBoxes = totalBaseUnits % unitsPerBox;
  const strips = Math.floor(remAfterBoxes / pack.unitsPerStrip);
  const loose = remAfterBoxes % pack.unitsPerStrip;

  const parts: string[] = [];
  if (boxes > 0) parts.push(`${boxes} Box`);
  if (strips > 0) parts.push(`${strips} Strip`);
  if (loose > 0 || parts.length === 0) parts.push(`${loose} ${pack.baseUnitName}`);
  return parts.join(' + ');
}

/**
 * Computes exact proportional price in integer paise for a selling unit from strip/box MRP.
 * In Indian retail pharma, MRP is defined per strip/pack (`unitsPerStrip` base units).
 */
export function computeUnitMrpPaise(
  stripMrpPaise: number,
  pack: PackConfig,
  sellingUnit: SellingUnit
): number {
  if (!Number.isInteger(stripMrpPaise) || stripMrpPaise < 0) {
    throw new Error('MRP must be a non-negative integer in paise.');
  }
  if (sellingUnit === 'STRIP') {
    return stripMrpPaise;
  }
  if (sellingUnit === 'BOX') {
    return stripMrpPaise * pack.stripsPerBox;
  }
  if (!pack.allowLooseSale) {
    throw new Error('Loose unit pricing requested for non-divisible product.');
  }
  // Exact half-up division: stripMrpPaise / unitsPerStrip
  return Math.floor((stripMrpPaise * 2 + pack.unitsPerStrip) / (2 * pack.unitsPerStrip));
}
