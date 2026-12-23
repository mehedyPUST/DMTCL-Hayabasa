import bdBankBranchData from '../data/bangladeshBankBranches.json';

export type BdBankCategory =
  | 'islamic'
  | 'state_owned'
  | 'private_commercial'
  | 'specialized'
  | 'foreign';

export interface BdBranchEntry {
  name: string;
  district: string;
  routingNumber: string;
}

export interface BdBankEntry {
  name: string;
  category: BdBankCategory;
  branches: string[];
}

interface RawBankBranchJson {
  districts: string[];
  banks: Array<{
    name: string;
    category: BdBankCategory;
    branches: Array<[string, number, string]>;
  }>;
}

const typedData = bdBankBranchData as unknown as RawBankBranchJson;

export const BD_BANK_CATEGORY_ORDER: BdBankCategory[] = [
  'islamic',
  'state_owned',
  'private_commercial',
  'specialized',
  'foreign',
];

const BRANCH_ENTRIES_MAP = new Map<string, BdBranchEntry[]>();
const BRANCH_DISTRICTS_MAP = new Map<string, string[]>();
const ROUTING_LOOKUP_MAP = new Map<string, Map<string, string>>();

export const BD_BANKS: BdBankEntry[] = typedData.banks.map((bank) => {
  const entries: BdBranchEntry[] = [];
  const branches: string[] = [];
  const districtSet = new Set<string>();
  const routingMap = new Map<string, string>();

  for (const [branchName, districtIdx, routingNumber] of bank.branches) {
    const district =
      districtIdx >= 0 && districtIdx < typedData.districts.length
        ? typedData.districts[districtIdx]
        : '';
    branches.push(branchName);
    entries.push({
      name: branchName,
      district,
      routingNumber: routingNumber || '',
    });
    if (district) {
      districtSet.add(district);
    }
    if (routingNumber) {
      routingMap.set(branchName, routingNumber);
    }
  }

  BRANCH_ENTRIES_MAP.set(bank.name, entries);
  BRANCH_DISTRICTS_MAP.set(
    bank.name,
    [...districtSet].sort((a, b) => a.localeCompare(b))
  );
  ROUTING_LOOKUP_MAP.set(bank.name, routingMap);

  return {
    name: bank.name,
    category: bank.category,
    branches,
  };
});

export const TOTAL_BD_BRANCH_COUNT = BD_BANKS.reduce(
  (sum, bank) => sum + bank.branches.length,
  0
);

const BANK_MAP = new Map<string, BdBankEntry>(BD_BANKS.map((bank) => [bank.name, bank]));

export function isKnownBdBank(bankName: string): boolean {
  return BANK_MAP.has(bankName.trim());
}

export function getBranchesForBank(bankName: string): string[] {
  const entry = BANK_MAP.get(bankName.trim());
  return entry ? entry.branches : [];
}

export function getBranchEntriesForBank(bankName: string): BdBranchEntry[] {
  return BRANCH_ENTRIES_MAP.get(bankName.trim()) || [];
}

export function getBranchDistrictsForBank(bankName: string): string[] {
  return BRANCH_DISTRICTS_MAP.get(bankName.trim()) || [];
}

export function findBranchRoutingNumber(bankName: string, branchName: string): string | null {
  const routingMap = ROUTING_LOOKUP_MAP.get(bankName.trim());
  if (!routingMap) return null;
  return routingMap.get(branchName.trim()) || null;
}

export function getBanksByCategory(category: BdBankCategory): BdBankEntry[] {
  return BD_BANKS.filter((bank) => bank.category === category);
}
