import { describe, expect, it } from 'vitest';
import {
  ddMmYyyyToIso,
  formatDdMmYyyyTyping,
  isoToDdMmYyyy,
  isValidIsoDate,
} from '../src/utils/dateInput.ts';

describe('dateInput dd/mm/yyyy helpers', () => {
  it('converts valid ISO dates to dd/mm/yyyy and rejects invalid dates', () => {
    expect(isoToDdMmYyyy('2026-12-13')).toBe('13/12/2026');
    expect(isoToDdMmYyyy('2000-02-29')).toBe('29/02/2000');
    expect(isoToDdMmYyyy('2025-02-29')).toBe('');
    expect(isoToDdMmYyyy('')).toBe('');
    expect(isValidIsoDate('2026-01-05')).toBe(true);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
  });

  it('parses valid dd/mm/yyyy strings to ISO and rejects impossible calendar dates', () => {
    expect(ddMmYyyyToIso('13/12/2026')).toBe('2026-12-13');
    expect(ddMmYyyyToIso('29/02/2024')).toBe('2024-02-29');
    expect(ddMmYyyyToIso('29/02/2025')).toBeNull();
    expect(ddMmYyyyToIso('31/04/2026')).toBeNull();
    expect(ddMmYyyyToIso('13/12/20')).toBeNull();
  });

  it('auto-formats typing with dd/mm/yyyy slashes while supporting backspace and single-digit slash padding', () => {
    expect(formatDdMmYyyyTyping('13', '1')).toBe('13/');
    expect(formatDdMmYyyyTyping('13', '13/')).toBe('13');
    expect(formatDdMmYyyyTyping('13/12', '13/1')).toBe('13/12/');
    expect(formatDdMmYyyyTyping('13/12', '13/12/')).toBe('13/12');
    expect(formatDdMmYyyyTyping('13121995', '')).toBe('13/12/1995');
    expect(formatDdMmYyyyTyping('5/', '5')).toBe('05/');
    expect(formatDdMmYyyyTyping('05/7/', '05/7')).toBe('05/07/');
  });
});
