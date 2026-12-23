/**
 * Shared URL and header sanitization helpers safe for both client components
 * and Node.js server routes. Prevents javascript:, data:, vbscript:, blob:,
 * and newline/control-character injection attacks.
 */

const CONTROL_AND_BIDI_REGEX = /[\u0000-\u001F\u007F]/g;

/**
 * Strips CR, LF, NUL, and control characters from header/text inputs to prevent
 * HTTP response splitting and RFC 2822 email header injection.
 */
export function stripCrlf(value: unknown, maxLength = 500): string {
  return String(value ?? '')
    .replace(CONTROL_AND_BIDI_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Normalizes and validates an external HTTP(S) profile/reference URL.
 * Returns undefined for empty or unsafe schemes (javascript:, data:, vbscript:, etc.).
 */
export function normalizeSafeHttpUrl(raw: unknown): string | undefined {
  const cleaned = String(raw ?? '')
    .replace(CONTROL_AND_BIDI_REGEX, '')
    .trim();
  if (!cleaned) return undefined;

  // Reject protocol-relative URLs (//evil.com) or explicit non-http(s) schemes
  if (cleaned.startsWith('//')) return undefined;

  const schemeMatch = cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return undefined;
    }
  }

  const candidate = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    if (!parsed.hostname || parsed.username || parsed.password) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export interface ToSafeHrefOptions {
  allowRelative?: boolean;
  allowMailtoTel?: boolean;
}

/**
 * Validates any href bound into an anchor (`<a href={...}>`) in React UI.
 * Allows http:, https:, and optionally relative paths (`/api/uploads/...`, `/verify/...`)
 * or mailto:/tel: links. Blocks javascript:, data:, vbscript:, file:, etc.
 */
export function toSafeHref(
  raw: unknown,
  options: ToSafeHrefOptions = { allowRelative: true, allowMailtoTel: false }
): string | undefined {
  const cleaned = String(raw ?? '')
    .replace(CONTROL_AND_BIDI_REGEX, '')
    .trim();
  if (!cleaned) return undefined;

  const allowRelative = options.allowRelative !== false;
  if (allowRelative && cleaned.startsWith('/') && !cleaned.startsWith('//')) {
    return cleaned;
  }

  if (options.allowMailtoTel) {
    const lower = cleaned.toLowerCase();
    if (lower.startsWith('mailto:')) {
      const addr = cleaned.slice('mailto:'.length).trim();
      if (addr && !/[<>\s]/.test(addr) && addr.includes('@')) {
        return `mailto:${addr}`;
      }
      return undefined;
    }
    if (lower.startsWith('tel:')) {
      const num = cleaned.slice('tel:'.length).trim();
      if (/^[+\d().\-\s]{4,24}$/.test(num)) {
        return `tel:${num.replace(/\s+/g, '')}`;
      }
      return undefined;
    }
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}
