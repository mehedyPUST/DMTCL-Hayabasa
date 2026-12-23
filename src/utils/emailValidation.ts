import { containsBanglaScript } from './inputLanguage.ts';

export const PRIMARY_GMAIL_DOMAIN = 'gmail.com';
export const PRIMARY_GMAIL_SUFFIX = `@${PRIMARY_GMAIL_DOMAIN}`;

export function normalizeEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

export function isValidEmailSyntax(value: unknown): boolean {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 254 || containsBanglaScript(raw) || /\s/.test(raw)) {
    return false;
  }
  const atIndex = raw.indexOf('@');
  if (atIndex <= 0 || atIndex !== raw.lastIndexOf('@')) {
    return false;
  }
  const local = raw.slice(0, atIndex);
  const domain = raw.slice(atIndex + 1);

  if (!local || local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return false;
  }
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)) {
    return false;
  }

  if (!domain || domain.length > 253 || domain.includes('..') || !domain.includes('.')) {
    return false;
  }
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,24}$/i.test(tld)) return false;

  return labels.every(
    (label) =>
      label.length >= 1 &&
      label.length <= 63 &&
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
  );
}

/**
 * Validates that an email address strictly uses the @gmail.com domain
 * and has a valid Gmail local-part (prevents lookalikes like @gmail.com.evil.com,
 * @googlemail.com, @yahoo.com, etc.).
 */
export function isStrictGmailAddress(value: unknown): boolean {
  const normalized = normalizeEmail(value);
  if (!isValidEmailSyntax(normalized)) return false;
  const atIndex = normalized.indexOf('@');
  const local = normalized.slice(0, atIndex);
  const domain = normalized.slice(atIndex + 1);
  if (domain !== PRIMARY_GMAIL_DOMAIN) {
    return false;
  }
  return (
    local.length >= 1 &&
    local.length <= 64 &&
    !local.startsWith('.') &&
    !local.endsWith('.') &&
    !local.includes('..') &&
    /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/i.test(local)
  );
}

export function extractGmailLocalPart(value: unknown): string {
  const normalized = normalizeEmail(value);
  if (!normalized) return '';
  if (normalized.endsWith(PRIMARY_GMAIL_SUFFIX)) {
    return normalized.slice(0, -PRIMARY_GMAIL_SUFFIX.length);
  }
  const atIndex = normalized.indexOf('@');
  return atIndex >= 0 ? normalized.slice(0, atIndex) : normalized;
}

export interface ParsedPrimaryGmailInput {
  localPart: string;
  rejectedDomain: string | null;
  typedAtSymbolOnly: boolean;
  hasBangla: boolean;
}

/**
 * Normalizes user input inside the local-part box of a fixed `@gmail.com` suffix input:
 * - Allows pasting a full `username@gmail.com` by cleanly extracting `username`
 * - Rejects non-Gmail providers (e.g., `@yahoo.com`, `@outlook.com`, `@gmail.com.bd`)
 * - Flags bare `@` presses so users know `@gmail.com` is already attached
 */
export function parsePrimaryGmailInput(raw: string): ParsedPrimaryGmailInput {
  const hasBangla = containsBanglaScript(raw);
  const cleaned = raw.replace(/\s+/g, '').toLowerCase();
  const atIndex = cleaned.indexOf('@');

  if (atIndex === -1) {
    return {
      localPart: cleaned,
      rejectedDomain: null,
      typedAtSymbolOnly: false,
      hasBangla,
    };
  }

  const beforeAt = cleaned.slice(0, atIndex);
  const afterAt = cleaned.slice(atIndex + 1);

  if (afterAt === PRIMARY_GMAIL_DOMAIN) {
    return {
      localPart: beforeAt,
      rejectedDomain: null,
      typedAtSymbolOnly: false,
      hasBangla,
    };
  }

  if (afterAt.length === 0) {
    return {
      localPart: beforeAt,
      rejectedDomain: null,
      typedAtSymbolOnly: true,
      hasBangla,
    };
  }

  return {
    localPart: beforeAt,
    rejectedDomain: `@${afterAt}`,
    typedAtSymbolOnly: false,
    hasBangla,
  };
}

export interface SecondaryEmailValidationResult {
  valid: boolean;
  normalized: string | undefined;
  reason?: 'bangla' | 'invalid' | 'same_as_primary';
}

export function validateOptionalSecondaryEmail(
  raw: unknown,
  primaryEmail: unknown
): SecondaryEmailValidationResult {
  const rawStr = String(raw ?? '').trim();
  if (!rawStr) {
    return { valid: true, normalized: undefined };
  }
  if (containsBanglaScript(rawStr)) {
    return { valid: false, normalized: undefined, reason: 'bangla' };
  }
  const normalized = normalizeEmail(rawStr);
  if (!isValidEmailSyntax(normalized)) {
    return { valid: false, normalized: undefined, reason: 'invalid' };
  }
  const normPrimary = normalizeEmail(primaryEmail);
  if (normPrimary && normalized === normPrimary) {
    return { valid: false, normalized: undefined, reason: 'same_as_primary' };
  }
  return { valid: true, normalized };
}
