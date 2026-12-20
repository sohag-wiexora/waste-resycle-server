/**
 * Money & weight math.
 *
 * - Weights are stored as INTEGER GRAMS (`estimatedWeight`, `actualWeight`, ...).
 * - Money values are stored as INTEGER MINOR UNITS (poisha/cents; 1 BDT = 100 poisha).
 * - Line fee = ceil(weightGrams * pricePerKgMinor / 1000), so any positive line costs at
 *   least 1 minor unit and every intermediate value stays a safe integer.
 * - Totals are sums of already-rounded line fees.
 */

export function calculateLineFee(weightGrams: number, pricePerKgMinor: number): number {
  if (!Number.isSafeInteger(weightGrams) || !Number.isSafeInteger(pricePerKgMinor)) {
    throw new Error('Line fee calculation requires safe integers');
  }
  if (weightGrams <= 0 || pricePerKgMinor <= 0) return 0;
  // Exact integer ceiling of (weightGrams * pricePerKgMinor) / 1000
  return Math.floor((weightGrams * pricePerKgMinor + 999) / 1000);
}

export function sumLineFees(lines: Array<{ weightGrams: number; pricePerKgMinor: number }>): number {
  let total = 0;
  for (const line of lines) {
    total += calculateLineFee(line.weightGrams, line.pricePerKgMinor);
  }
  if (!Number.isSafeInteger(total)) throw new Error('Fee total exceeds safe integer range');
  return total;
}

/** Converts integer minor units to a 2-decimal string for gateway submission (e.g. 1250 -> "12.50"). */
export function minorUnitsToDecimalString(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new Error('Amount must be a non-negative integer in minor units');
  }
  const whole = Math.floor(amountMinor / 100);
  const fraction = String(amountMinor % 100).padStart(2, '0');
  return `${whole}.${fraction}`;
}

/** Parses a decimal amount string/number from the gateway into integer minor units. Returns null if invalid. */
export function decimalStringToMinorUnits(value: string | number): number | null {
  const str = String(value).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(str)) return null;
  const [wholePart, fractionPart = ''] = str.split('.');
  const whole = Number(wholePart);
  const fraction = Number(fractionPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(fraction)) return null;
  const minor = whole * 100 + fraction;
  return Number.isSafeInteger(minor) ? minor : null;
}
