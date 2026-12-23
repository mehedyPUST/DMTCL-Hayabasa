import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseState } from '../src/server/database.ts';
import { buildDashboardBundleFromState } from '../src/server/serverSideData.ts';

function makeCleanMockVaultState(): DatabaseState {
  return {
    users: [],
    fundConfig: {
      id: 'default-config',
      fundName: 'Amanah Co-op Treasury',
      currency: 'BDT',
      monthlyContributionAmount: 3000,
      maxLoanAmount: 50000,
      maxInstallmentMonths: 10,
      voteThresholdNumerator: 3,
      voteThresholdDenominator: 4,
      maturityDate: '2036-12-31',
      halalInvestmentThesis: 'Halal capital deployment.',
      updatedAt: '2026-12-12T00:00:00.000Z',
      updatedBy: 'System',
      projectStartDate: '2026-01-01',
    },
    contributions: [],
    loans: [],
    halalProjects: [],
    emailNotifications: [],
    auditLogs: [],
    decisionPolls: [],
    meetings: [],
    notices: [],
    profileChangeRequests: [],
    passwordResetRequests: [],
    emailQueue: [],
    faqs: [],
    preApprovedPhones: [],
    committeeTerms: [],
    p2pAssignments: [],
    revokedTokens: [],
  };
}

let mockState: DatabaseState = makeCleanMockVaultState();

vi.mock('../src/server/database.ts', async () => {
  const actual = await vi.importActual<typeof import('../src/server/database.ts')>('../src/server/database.ts');
  return {
    ...actual,
    initializeDatabase: async () => undefined,
    loadDatabaseState: async () => structuredClone(mockState),
    saveVaultState: async (next: DatabaseState) => {
      mockState = structuredClone(next);
    },
    updateDatabaseState: async (updater: (draft: DatabaseState) => DatabaseState | void | Promise<DatabaseState | void>) => {
      const draft = structuredClone(mockState);
      const result = await updater(draft);
      mockState = result ? structuredClone(result) : draft;
      return structuredClone(mockState);
    },
    findActiveUserByIds: async (ids: string[]) => {
      const found = mockState.users.find((u) => ids.includes(u.id) && u.status === 'active');
      return found ? structuredClone(found) : null;
    },
    revokeSessionTokens: async (
      entries: Array<{ id: string; userId?: string; revokedAt?: string; expiresAt: string }>
    ) => {
      const existing = new Map((mockState.revokedTokens || []).map((e) => [e.id, e]));
      for (const item of entries) {
        existing.set(item.id, {
          ...item,
          revokedAt: item.revokedAt || new Date().toISOString(),
        });
      }
      mockState.revokedTokens = Array.from(existing.values());
    },
    findRevokedTokenIds: async (tokenIds: string[]) => {
      const revoked = new Set<string>();
      for (const entry of mockState.revokedTokens || []) {
        if (tokenIds.includes(entry.id) && Date.parse(entry.expiresAt) > Date.now()) {
          revoked.add(entry.id);
        }
      }
      return revoked;
    },
  };
});

const { apiRouter } = await import('../src/server/routes.ts');
const { getJwtSecret, verifySessionTokensToUser } = await import('../src/server/auth.ts');

describe('Post-login mobile PWA & auth navigation reliability', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    app.use(express.json({ limit: '16mb' }));
    app.use(cookieParser());
    app.use('/api', apiRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    mockState = makeCleanMockVaultState();
  });

  it('service worker preserves redirect: manual on navigate and avoids HTML caching', () => {
    const swPath = path.resolve(process.cwd(), 'public/sw.js');
    const swSource = fs.readFileSync(swPath, 'utf8');

    expect(swSource).toContain('self.skipWaiting()');
    expect(swSource).not.toMatch(/redirect:\s*['"]follow['"]/);
    expect(swSource).toContain("url.pathname === '/sw.js'");
  });

  it('derives deterministic JWT fallback secret from server env across SSR & API contexts', () => {
    const prevJwt = process.env.JWT_SECRET;
    const prevMongo = process.env.MONGODB_URI;
    try {
      delete process.env.JWT_SECRET;
      process.env.MONGODB_URI = 'mongodb+srv://user:pass@cluster.example.net/amanah';
      const secretA = getJwtSecret();
      const secretB = getJwtSecret();
      expect(secretA).toBe(secretB);
      expect(secretA.length).toBeGreaterThanOrEqual(32);
    } finally {
      if (prevJwt === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwt;
      if (prevMongo === undefined) delete process.env.MONGODB_URI;
      else process.env.MONGODB_URI = prevMongo;
    }
  });

  it('completes registration, password login, device PIN login, /api/auth/me, and SSR dashboard bundle', async () => {
    const registerRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Bootstrap Admin',
        email: 'admin.test.mobile@gmail.com',
        password: 'StrongPassword123!',
        fatherName: 'Father Name',
        motherName: 'Mother Name',
        gender: 'male',
        maritalStatus: 'single',
        dateOfBirth: '1995-05-05',
        referenceMemberName: 'Founding Charter',
        mobile: '01711000001',
        occupation: 'Engineer',
        companyOrganization: 'Amanah',
        nid: '19951234567890',
        presentAddress: 'Dhaka',
        permanentAddress: 'Dhaka',
        primaryBankInfo: {
          bankName: 'Islami Bank Bangladesh PLC',
          branchName: 'Dhanmondi',
          accountName: 'Test Bootstrap Admin',
          accountNo: '20501234567890',
        },
        photoUrl: 'https://ik.imagekit.io/amanah/test-avatar.jpg',
        nidFrontUrl: 'https://ik.imagekit.io/amanah/test-nid-front.jpg',
        nidBackUrl: 'https://ik.imagekit.io/amanah/test-nid-back.jpg',
        nominees: [
          {
            name: 'Nominee One',
            dateOfBirth: '1998-03-10',
            gender: 'male',
            occupation: 'Teacher',
            relation: 'Brother',
            sharePercentage: 100,
            nidOrBirthReg: '1998123456789',
            identityDocType: 'nid',
            photoUrl: 'https://ik.imagekit.io/amanah/nom-photo.jpg',
            identityFrontUrl: 'https://ik.imagekit.io/amanah/nom-front.jpg',
            identityBackUrl: 'https://ik.imagekit.io/amanah/nom-back.jpg',
            mobile: '01711000002',
            address: 'Dhaka, Bangladesh',
          },
        ],
      }),
    });
    expect(registerRes.status).toBe(201);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin.test.mobile@gmail.com',
        password: 'StrongPassword123!',
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginData = (await loginRes.json()) as {
      user: { id: string; role: string; activeSessionRole?: string };
      sessionToken: string;
    };
    expect(loginData.sessionToken).toBeTruthy();
    expect(loginData.user.role).toBe('admin');

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'X-Amanah-Session': loginData.sessionToken },
    });
    expect(meRes.status).toBe(200);

    const regDeviceRes = await fetch(`${baseUrl}/api/auth/devices/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Amanah-Session': loginData.sessionToken,
      },
      body: JSON.stringify({
        pin: '4829',
        deviceName: 'Pixel Mobile PWA',
      }),
    });
    expect(regDeviceRes.status).toBe(200);
    const deviceData = (await regDeviceRes.json()) as {
      device: { deviceId: string };
      deviceSecret: string;
    };

    const pinRes = await fetch(`${baseUrl}/api/auth/pin-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: loginData.user.id,
        deviceId: deviceData.device.deviceId,
        deviceSecret: deviceData.deviceSecret,
        pin: '4829',
      }),
    });
    expect(pinRes.status).toBe(200);
    const pinData = (await pinRes.json()) as {
      user: { id: string; role: string };
      sessionToken: string;
    };
    expect(pinData.sessionToken).toBeTruthy();

    const verifiedUser = await verifySessionTokensToUser([pinData.sessionToken]);
    expect(verifiedUser?.id).toBe(loginData.user.id);

    const bundle = buildDashboardBundleFromState(mockState, verifiedUser!);
    expect(bundle.overview.config.fundName).toBe('Amanah Co-op Treasury');
    expect(bundle.overview.treasury.activeMembersCount).toBe(1);
  });
});
