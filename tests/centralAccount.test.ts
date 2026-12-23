import { describe, expect, it } from 'vitest';
import enMessages from '../src/i18n/messages/en.json';
import bnMessages from '../src/i18n/messages/bn.json';
import {
  areCentralAccountsEqual,
  formatCentralAccountSummary,
  isCentralAccountConfigured,
  sanitizeCentralAccountConfig,
} from '../src/utils/centralAccount.ts';

describe('centralAccount helpers', () => {
  it('detects unconfigured and empty configs as not set yet', () => {
    expect(isCentralAccountConfigured(undefined)).toBe(false);
    expect(isCentralAccountConfigured(null)).toBe(false);
    expect(isCentralAccountConfigured({})).toBe(false);
    expect(isCentralAccountConfigured({ accountNumber: '   ', bankOrProvider: '' })).toBe(false);
    expect(formatCentralAccountSummary(null)).toBeNull();
    expect(sanitizeCentralAccountConfig({ channel: 'bank', accountNumber: '   ' })).toBeNull();
  });

  it('sanitizes, formats, and compares valid central account details', () => {
    const cleaned = sanitizeCentralAccountConfig({
      channel: 'bank',
      bankOrProvider: '  Islami Bank Bangladesh  ',
      accountName: '  Amanah  Fund ',
      accountNumber: '2050123456789',
      branch: 'Motijheel',
      routingNumber: '125270001',
      instructions: 'Include member code in reference.',
    });
    expect(cleaned).toEqual({
      channel: 'bank',
      bankOrProvider: 'Islami Bank Bangladesh',
      accountName: 'Amanah Fund',
      accountNumber: '2050123456789',
      branch: 'Motijheel',
      routingNumber: '125270001',
      instructions: 'Include member code in reference.',
    });
    expect(isCentralAccountConfigured(cleaned)).toBe(true);
    expect(formatCentralAccountSummary(cleaned)).toBe('BANK · Islami Bank Bangladesh · 2050123456789');
    expect(
      areCentralAccountsEqual(cleaned, {
        channel: 'bank',
        bankOrProvider: 'Islami Bank Bangladesh',
        accountName: 'Amanah Fund',
        accountNumber: '2050123456789',
        branch: 'Motijheel',
        routingNumber: '125270001',
        instructions: 'Include member code in reference.',
      })
    ).toBe(true);
    expect(areCentralAccountsEqual(cleaned, { ...cleaned, accountNumber: '999' })).toBe(false);
  });

  it('keeps EN and BN translation keys in parity for Hisab Desk and Central Account', () => {
    const enHisabKeys = Object.keys(enMessages.ManagerDesk.hisabDesk).sort();
    const bnHisabKeys = Object.keys(bnMessages.ManagerDesk.hisabDesk).sort();
    expect(enHisabKeys).toEqual(bnHisabKeys);

    const enContribCentral = Object.keys(enMessages.Contributions)
      .filter((k) => k.startsWith('centralAccount'))
      .sort();
    const bnContribCentral = Object.keys(bnMessages.Contributions)
      .filter((k) => k.startsWith('centralAccount'))
      .sort();
    expect(enContribCentral).toEqual(bnContribCentral);

    const enAdminCentral = Object.keys(enMessages.Admin.siteSettings)
      .filter((k) => k.startsWith('centralAccount') || k === 'detailCentralAccount')
      .sort();
    const bnAdminCentral = Object.keys(bnMessages.Admin.siteSettings)
      .filter((k) => k.startsWith('centralAccount') || k === 'detailCentralAccount')
      .sort();
    expect(enAdminCentral).toEqual(bnAdminCentral);
  });
});
