const BD_MOBILE_REGEX = /^01[3-9]\d{8}$/;

/**
 * Normalizes a Bangladeshi mobile number input to canonical 11-digit `01XXXXXXXXX` format.
 * Handles spaces, hyphens, parentheses, `+880`, `880`, and `00880` country prefixes.
 * Returns `null` if the input does not represent a valid 11-digit Bangladeshi mobile number.
 */
export function normalizeBdMobile(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return null;

  if (digits.startsWith('00880') && digits.length === 15) {
    digits = `0${digits.slice(5)}`;
  } else if (digits.startsWith('880') && digits.length === 13) {
    digits = `0${digits.slice(3)}`;
  }

  return BD_MOBILE_REGEX.test(digits) ? digits : null;
}

export function isValidBdMobile(raw: unknown): boolean {
  return normalizeBdMobile(raw) !== null;
}

/**
 * Parses single or bulk (comma/newline/semicolon/whitespace separated) Bangladeshi mobile inputs.
 * Note: preserves spaces/dashes within a single token if separated by commas/newlines, and falls
 * back to splitting tokens separated by whitespace when commas/newlines are absent.
 */
export function parseMultipleBdMobiles(raw: string): {
  valid: string[];
  invalid: string[];
} {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: [], invalid: [] };

  const hasExplicitDelimiter = /[,\n;]/.test(trimmed);
  const rawTokens = hasExplicitDelimiter
    ? trimmed.split(/[,\n;]+/)
    : trimmed.split(/\s+/);

  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const token of rawTokens) {
    const cleanToken = token.trim();
    if (!cleanToken) continue;
    const normalized = normalizeBdMobile(cleanToken);
    if (normalized) {
      if (!seen.has(normalized)) {
        seen.add(normalized);
        valid.push(normalized);
      }
    } else {
      invalid.push(cleanToken);
    }
  }

  return { valid, invalid };
}
