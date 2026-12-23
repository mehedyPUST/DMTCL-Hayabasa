import type { CentralAccountConfig } from '../types/cooperative.ts';

const MAX_FIELD_LEN = 120;
const MAX_INSTRUCTIONS_LEN = 500;

function cleanText(value: unknown, maxLen = MAX_FIELD_LEN): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

/**
 * Normalizes and validates Central Account payment details submitted by Admin.
 * Returns `null` if explicitly cleared/empty, or a clean config object.
 */
export function sanitizeCentralAccountConfig(
  input: CentralAccountConfig | null | undefined
): CentralAccountConfig | null | undefined {
  if (input === undefined) return undefined;
  if (input === null) return null;

  const accountName = cleanText(input.accountName);
  const accountNumber = cleanText(input.accountNumber, 80);
  const bankOrProvider = cleanText(input.bankOrProvider);
  const branch = cleanText(input.branch);
  const routingNumber = cleanText(input.routingNumber, 40);
  const instructions =
    typeof input.instructions === 'string' && input.instructions.trim()
      ? input.instructions.trim().slice(0, MAX_INSTRUCTIONS_LEN)
      : undefined;
  const channel: 'bank' | 'mfs' | undefined =
    input.channel === 'mfs' ? 'mfs' : input.channel === 'bank' ? 'bank' : undefined;

  if (!accountName && !accountNumber && !bankOrProvider && !branch && !routingNumber && !instructions) {
    return null;
  }

  return {
    ...(channel ? { channel } : {}),
    ...(bankOrProvider ? { bankOrProvider } : {}),
    ...(accountName ? { accountName } : {}),
    ...(accountNumber ? { accountNumber } : {}),
    ...(branch ? { branch } : {}),
    ...(routingNumber ? { routingNumber } : {}),
    ...(instructions ? { instructions } : {}),
  };
}

/** Returns true when at least the minimum central payment destination details are configured. */
export function isCentralAccountConfigured(
  acct: CentralAccountConfig | null | undefined
): boolean {
  if (!acct) return false;
  return Boolean(
    acct.accountNumber?.trim() ||
      acct.bankOrProvider?.trim() ||
      acct.accountName?.trim()
  );
}

/** Produces a concise one-line summary for tables, cards, and payment headers. */
export function formatCentralAccountSummary(
  acct: CentralAccountConfig | null | undefined
): string | null {
  if (!isCentralAccountConfigured(acct) || !acct) return null;
  const parts: string[] = [];
  if (acct.channel) parts.push(acct.channel.toUpperCase());
  if (acct.bankOrProvider?.trim()) parts.push(acct.bankOrProvider.trim());
  if (acct.accountNumber?.trim()) parts.push(acct.accountNumber.trim());
  else if (acct.accountName?.trim()) parts.push(acct.accountName.trim());
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Compares two CentralAccountConfig objects for dirty-state checking. */
export function areCentralAccountsEqual(
  a: CentralAccountConfig | null | undefined,
  b: CentralAccountConfig | null | undefined
): boolean {
  const normA = sanitizeCentralAccountConfig(a) ?? null;
  const normB = sanitizeCentralAccountConfig(b) ?? null;
  if (!normA && !normB) return true;
  if (!normA || !normB) return false;
  return (
    (normA.channel || 'bank') === (normB.channel || 'bank') &&
    (normA.bankOrProvider || '') === (normB.bankOrProvider || '') &&
    (normA.accountName || '') === (normB.accountName || '') &&
    (normA.accountNumber || '') === (normB.accountNumber || '') &&
    (normA.branch || '') === (normB.branch || '') &&
    (normA.routingNumber || '') === (normB.routingNumber || '') &&
    (normA.instructions || '') === (normB.instructions || '')
  );
}
