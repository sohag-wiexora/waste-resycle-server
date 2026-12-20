/** Normalizes names for duplicate detection: trim, collapse whitespace, lowercase. */
export function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}
