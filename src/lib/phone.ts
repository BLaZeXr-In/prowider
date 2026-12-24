/**
 * Normalizes a phone number string to bare digits, stripping an Indian +91/91
 * country code (12 digits) or leading trunk 0 (11 digits) when present.
 *
 * Kept dependency-free so client components can import it without pulling
 * `zod` or `@prisma/client` into the browser bundle.
 */
export function normalizeMobileNumber(raw: string): string {
  const digits = raw.replace(/\D+/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return digits.slice(1);
  }
  return digits;
}
