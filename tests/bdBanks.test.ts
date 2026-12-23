import { describe, expect, it } from 'vitest';
import {
  BD_BANKS,
  BD_BANK_CATEGORY_ORDER,
  TOTAL_BD_BRANCH_COUNT,
  findBranchRoutingNumber,
  getBanksByCategory,
  getBranchDistrictsForBank,
  getBranchEntriesForBank,
  getBranchesForBank,
  isKnownBdBank,
} from '../src/utils/bangladeshBanks.ts';

describe('Bangladesh Bank & Branch Catalog', () => {
  it('covers all scheduled Bangladesh banks across every category with 11,400+ branches', () => {
    expect(BD_BANKS.length).toBeGreaterThanOrEqual(61);
    expect(TOTAL_BD_BRANCH_COUNT).toBeGreaterThan(11000);

    for (const category of BD_BANK_CATEGORY_ORDER) {
      expect(getBanksByCategory(category).length).toBeGreaterThan(0);
    }

    expect(isKnownBdBank('Islami Bank Bangladesh PLC')).toBe(true);
    expect(isKnownBdBank('Sonali Bank PLC')).toBe(true);
    expect(isKnownBdBank('Padma Bank PLC')).toBe(true);
    expect(isKnownBdBank('Bangladesh Commerce Bank Limited')).toBe(true);
    expect(isKnownBdBank('Nonexistent Custom Bank')).toBe(false);
  });

  it('provides full district-wide branches and 9-digit routing numbers without duplicates', () => {
    const sonaliBranches = getBranchesForBank('Sonali Bank PLC');
    expect(sonaliBranches.length).toBeGreaterThan(1100);
    expect(sonaliBranches).toContain('Pabna Branch, Pabna');

    const sonaliDistricts = getBranchDistrictsForBank('Sonali Bank PLC');
    expect(sonaliDistricts.length).toBe(64);

    const ibblEntries = getBranchEntriesForBank('Islami Bank Bangladesh PLC');
    expect(ibblEntries.length).toBeGreaterThan(390);
    const dhanmondi = ibblEntries.find((b) => b.name === 'Dhanmondi Branch, Dhaka');
    expect(dhanmondi).toBeDefined();
    expect(dhanmondi?.routingNumber).toMatch(/^\d{9}$/);
    expect(findBranchRoutingNumber('Islami Bank Bangladesh PLC', 'Dhanmondi Branch, Dhaka')).toBe(
      dhanmondi?.routingNumber
    );

    for (const bank of BD_BANKS) {
      const names = getBranchesForBank(bank.name);
      expect(new Set(names).size).toBe(names.length);
      for (const name of names) {
        expect(name.length).toBeGreaterThan(2);
        expect(name).not.toMatch(/[^\x20-\x7E]/);
      }
    }
  });
});
