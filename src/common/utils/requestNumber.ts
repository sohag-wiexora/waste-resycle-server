import { randomBytes } from 'node:crypto';
import { todayInTimeZone } from './dates.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Generates a human-friendly unique request number: `<PREFIX>-<YYYYMMDD>-<6 random chars>`. */
export function generateRequestNumber(prefix: string, timeZone: string): string {
  const datePart = todayInTimeZone(timeZone).replace(/-/g, '');
  const bytes = randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += ALPHABET[bytes[i]! % ALPHABET.length];
  }
  return `${prefix.toUpperCase()}-${datePart}-${suffix}`;
}
