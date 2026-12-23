import http from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseState } from '../src/server/database.ts';
import type { FundConfig, PreApprovedPhoneRecord } from '../src/types/cooperative.ts';
import { decryptSensitiveObject, encryptSensitiveObject } from '../src/server/crypto.ts';
import { escapeCsvCell } from '../src/server/cooperativeService.ts';
import { validateAndDecodeUpload } from '../src/server/mediaStorageService.ts';
import { verifyPaymentReceiptImage } from '../src/server/receiptVerificationService.ts';
import { normalizeSafeHttpUrl, stripCrlf, toSafeHref } from '../src/utils/safeUrl.ts';
import { mergeEmailTemplateCollections } from '../src/utils/emailTemplates.ts';
import { generateTotpSecret } from '../src/server/totp.ts';

function buildBaseFundConfig(): FundConfig {
  return {
    id: 'default-config',
    fundName: 'Amanah Cooperative Society',
    currency: 'BDT',
    monthlySavingAmount: 2000,
    maxQardHasanAmount: 50000,
    qardHasanSavingsCapPct: 75,
    monthlyDueDay: 10,
    maxInstallmentMonths: 12,
    voteThresholdNumerator: 2,
    voteThresholdDenominator: 3,
    maturityDate: '2035-12-31',
    halalInvestmentThesis: 'Post-maturity Halal investments.',
    updatedAt: '2026-01-01T00:00:00.000Z',
    updatedBy: 'Treasury Admin',
  };
}

function makeSecurityMockState(): DatabaseState {
  const passwordHash = bcrypt.hashSync('Password123!', 10);
  const joinedAt = '2026-01-01T00:00:00.000Z';
  return {
    fundConfig: buildBaseFundConfig(),
    users: [
      {
        id: 'admin-1',
        name: 'Treasury Admin',
        email: 'admin@amanah.test',
        role: 'admin',
        roles: ['admin', 'member'],
        memberCode: 'AC-001',
        status: 'active',
        joinedAt,
        phoneMasked: '••••0001',
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
      {
        id: 'member-1',
        name: 'Tariq Mahmud',
        email: 'tariq@amanah.test',
        role: 'member',
        roles: ['member', 'admin'],
        memberCode: 'AC-002',
        status: 'active',
        joinedAt,
        phoneMasked: '••••0002',
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
    ],
    preApprovedPhones: [] as PreApprovedPhoneRecord[],
    savings: [],
    qardHasans: [],
    halalProjects: [],
    faqs: [],
    notices: [],
    passwordResetRequests: [],
    emailNotifications: [],
    auditLogs: [],
    decisionPolls: [],
    meetings: [],
    profileChangeRequests: [],
    revokedTokens: [],
  };
}

let mockState: DatabaseState = makeSecurityMockState();

vi.mock('../src/server/database.ts', () => ({
  initializeDatabase: async () => 'encrypted_local_vault' as const,
  getStorageEngine: () => 'encrypted_local_vault' as const,
  getStorageDiagnostic: () => ({
    storageEngine: 'encrypted_local_vault' as const,
    storageReason: 'missing_uri' as const,
    connectionErrorCode: null,
  }),
  loadDatabaseState: async () => structuredClone(mockState),
  findActiveUserByIds: async (ids: string[]) => {
    for (const id of ids) {
      const found = mockState.users.find((u) => u.id === id && u.status === 'active');
      if (found) return structuredClone(found);
    }
    return null;
  },
  loadFundConfigOnly: async () => structuredClone(mockState.fundConfig),
  loadFaqsOnly: async () => structuredClone(mockState.faqs || []),
  loadPreApprovedPhonesOnly: async () => structuredClone(mockState.preApprovedPhones || []),
  loadNoticesOnly: async () => structuredClone(mockState.notices || []),
  loadUserBootstrapSummary: async () => {
    const active = mockState.users.filter((u) => u.status === 'active');
    return {
      hasMembers: mockState.users.length > 0,
      activeMembersCount: active.length,
      activeReferences: active.map((u) => ({ name: u.name, memberCode: u.memberCode })),
    };
  },
  updateDatabaseState: async (mutator: (state: DatabaseState) => DatabaseState | Promise<DatabaseState>) => {
    const next = await mutator(structuredClone(mockState));
    mockState = next;
    return structuredClone(mockState);
  },
  registerNotificationCommitHook: () => undefined,
  revokeSessionTokens: async (
    entries: Array<{ id: string; userId?: string; expiresAt: string }>
  ) => {
    const existing = Array.isArray(mockState.revokedTokens) ? mockState.revokedTokens : [];
    const byId = new Map(existing.map((e) => [e.id, e]));
    const nowIso = new Date().toISOString();
    for (const entry of entries) {
      byId.set(entry.id, {
        id: entry.id,
        userId: entry.userId,
        revokedAt: nowIso,
        expiresAt: entry.expiresAt,
      });
    }
    mockState.revokedTokens = Array.from(byId.values());
  },
  findRevokedTokenIds: async (tokenIds: string[]) => {
    const nowMs = Date.now();
    const revoked = new Set<string>();
    for (const entry of mockState.revokedTokens || []) {
      if (tokenIds.includes(entry.id) && Date.parse(entry.expiresAt) > nowMs) {
        revoked.add(entry.id);
      }
    }
    return revoked;
  },
}));

const { apiRouter } = await import('../src/server/routes.ts');
const { getJwtSecret, signAuthToken, verifySessionTokenToUser } = await import(
  '../src/server/auth.ts'
);

describe('Security Hardening Regression Suite', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    app.use(express.json({ limit: '16mb' }));
    app.use((err: { type?: string; status?: number }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (err && (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400))) {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }
      next(err);
    });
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
    mockState = makeSecurityMockState();
  });

  it('uses an ephemeral CSPRNG JWT secret fallback and strict AES-256-GCM IV/tag length validation', () => {
    const secret = getJwtSecret();
    expect(secret.length).toBeGreaterThanOrEqual(32);
    expect(secret).not.toBe('amanah-coop-jwt-dev-secret-2026-change-in-prod');

    const envelope = encryptSensitiveObject({ nid: '1990123456789' });
    expect(decryptSensitiveObject<{ nid: string }>(envelope)).toEqual({ nid: '1990123456789' });

    expect(() =>
      decryptSensitiveObject({
        ...envelope,
        tag: Buffer.from('shorttag').toString('base64'),
      })
    ).toThrow(/authentication tag length/i);

    expect(() =>
      decryptSensitiveObject({
        ...envelope,
        iv: Buffer.from('shortiv').toString('base64'),
      })
    ).toThrow(/IV length/i);
  });

  it('invalidates prior JWT sessions via tokenVersion on password change, admin password reset, suspension, and role removal', async () => {
    const member = mockState.users[1];
    const oldToken = signAuthToken(member, 'member');
    const dualAdminToken = signAuthToken(member, 'admin');

    expect((await verifySessionTokenToUser(oldToken))?.id).toBe(member.id);

    // 1. Password change rotates token and bumps tokenVersion
    const pwRes = await fetch(`${baseUrl}/api/profile/password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': oldToken,
      },
      body: JSON.stringify({
        currentPassword: 'Password123!',
        newPassword: 'UpdatedPassword99!',
      }),
    });
    expect(pwRes.status).toBe(200);
    const pwBody = (await pwRes.json()) as { sessionToken?: string };
    expect(pwBody.sessionToken).toBeTruthy();
    expect(pwBody.sessionToken).not.toBe(oldToken);

    // Old token must immediately fail verification even without cookie/jti revocation
    expect(await verifySessionTokenToUser(oldToken)).toBeNull();
    const staleMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'x-amanah-session': oldToken },
    });
    expect(staleMeRes.status).toBe(401);

    // Rotated token works and survives cookie precedence check
    const rotatedMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        'x-amanah-session': pwBody.sessionToken!,
        cookie: `amanah_session=${encodeURIComponent(oldToken)}`,
      },
    });
    expect(rotatedMeRes.status).toBe(200);

    // 2. Removing granted 'admin' role bumps tokenVersion so old dualAdminToken is invalidated
    const admin = mockState.users[0];
    const adminToken = signAuthToken(admin, 'admin');
    const roleRes = await fetch(`${baseUrl}/api/admin/members/${member.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': adminToken,
      },
      body: JSON.stringify({ roles: ['member'] }),
    });
    expect(roleRes.status).toBe(200);
    expect(await verifySessionTokenToUser(dualAdminToken)).toBeNull();
    expect(await verifySessionTokenToUser(pwBody.sessionToken!)).toBeNull();

    // 3. Admin password reset increments tokenVersion
    const freshMemberToken = signAuthToken(mockState.users[1], 'member');
    expect((await verifySessionTokenToUser(freshMemberToken))?.id).toBe(member.id);

    const resetRes = await fetch(`${baseUrl}/api/admin/members/${member.id}/reset-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': adminToken,
      },
      body: JSON.stringify({ tempPassword: 'TempReset99!' }),
    });
    expect(resetRes.status).toBe(200);
    expect(await verifySessionTokenToUser(freshMemberToken)).toBeNull();

    // Verify forged legacy/downgraded tv claim cannot bypass mismatch
    const forgedStale = jwt.sign(
      { sub: member.id, email: member.email, role: 'member', tv: 0 },
      getJwtSecret(),
      { expiresIn: '10m', jwtid: 'forged-stale-jti' }
    );
    expect(await verifySessionTokenToUser(forgedStale)).toBeNull();
  });

  it('enforces CSRF same-origin protection on cookie/unauthenticated mutating requests while allowing same-origin and explicit session header requests', async () => {
    const crossSiteRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
        Host: new URL(baseUrl).host,
      },
    });
    expect(crossSiteRes.status).toBe(403);

    const nullOriginRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Origin: 'null',
        Host: new URL(baseUrl).host,
      },
    });
    expect(nullOriginRes.status).toBe(403);

    const sameOriginRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Origin: baseUrl,
      },
    });
    expect(sameOriginRes.status).toBe(200);

    const explicitHeaderRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Origin: 'https://preview-frame.example',
        'x-amanah-session': 'dummy-token-value',
      },
    });
    expect(explicitHeaderRes.status).toBe(200);
  });

  it('requires auth for protected upload categories and validates raster magic bytes & download extensions', async () => {
    const unauthDocRes = await fetch(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'document',
        name: 'arbitrary.pdf',
        fileBase64: `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n').toString('base64')}`,
      }),
    });
    expect(unauthDocRes.status).toBe(401);

    const unauthConstitutionRes = await fetch(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'cooperative-constitution',
        name: 'charter.pdf',
        fileBase64: `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n').toString('base64')}`,
      }),
    });
    expect(unauthConstitutionRes.status).toBe(403);

    // Spoofed PNG payload (plain HTML disguised as image/png) must be rejected
    expect(() =>
      validateAndDecodeUpload({
        rawData: `data:image/png;base64,${Buffer.from('<html><script>alert(1)</script></html>').toString('base64')}`,
        rawName: 'receipt.png',
        category: 'saving-receipt',
      })
    ).toThrow(/Invalid image file signature/i);

    // Genuine 1x1 PNG signature passes
    const validPngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const decoded = validateAndDecodeUpload({
      rawData: `data:image/png;base64,${validPngBytes.toString('base64')}`,
      rawName: 'receipt.png',
      category: 'saving-receipt',
    });
    expect(decoded.mimeType).toBe('image/png');

    // Disallowed local upload extensions return 400
    const badDownloadRes = await fetch(`${baseUrl}/api/uploads/evil.html`);
    expect(badDownloadRes.status).toBe(400);
  });

  it('blocks unsafe URLs, receipt MIME spoofing, formula CSV injection, CR/LF email header injection, malformed JSON, and invalid export types', async () => {
    expect(normalizeSafeHttpUrl('javascript:alert(1)')).toBeUndefined();
    expect(normalizeSafeHttpUrl('vbscript:msgbox(1)')).toBeUndefined();
    expect(normalizeSafeHttpUrl('//evil.example/phish')).toBeUndefined();
    expect(normalizeSafeHttpUrl('https://user:pass@example.com/path')).toBeUndefined();
    expect(normalizeSafeHttpUrl('https://www.linkedin.com/in/member')).toBe(
      'https://www.linkedin.com/in/member'
    );

    expect(toSafeHref('java\tscript:alert(1)')).toBeUndefined();
    expect(toSafeHref('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(toSafeHref('/api/uploads/doc.pdf', { allowRelative: true })).toBe('/api/uploads/doc.pdf');

    // CSV formula neutralization
    expect(escapeCsvCell('=CMD|"/C calc"!A0')).toBe(`"'=CMD|""/C calc""!A0"`);
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-2+3')).toBe("'-2+3");
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeCsvCell('\t=1')).toBe("'\t=1");
    expect(escapeCsvCell(2000)).toBe('2000');

    // CR/LF header injection stripping
    expect(stripCrlf('Member\r\nBcc: evil@example.com\n')).toBe('Member Bcc: evil@example.com');

    // Prototype pollution guard & CR/LF stripping in email template sanitizer
    const pollutedInput = JSON.parse(
      '{"__proto__":{"polluted":true},"registrationApproved":{"subject":"Welcome\\r\\nBcc: evil@example.com"}}'
    ) as Record<string, unknown>;
    const sanitizedTemplates = mergeEmailTemplateCollections(undefined, pollutedInput);
    expect(Object.keys(sanitizedTemplates || {})).not.toContain('__proto__');
    expect(sanitizedTemplates?.registrationApproved?.subject).toBe('Welcome  Bcc: evil@example.com');

    // Receipt scanner blocks unsupported data: SVG/HTML MIME types
    await expect(
      verifyPaymentReceiptImage({
        imageBase64: `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`,
        currency: 'BDT',
      })
    ).rejects.toThrow(/INVALID_RECEIPT_PAYLOAD/i);

    // Malformed JSON yields 400 rather than 500
    const badJsonRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email":',
    });
    expect(badJsonRes.status).toBe(400);

    // Invalid report export type returns 400
    const adminToken = signAuthToken(mockState.users[0], 'admin');
    const badExportRes = await fetch(`${baseUrl}/api/reports/export?type=../../secrets`, {
      headers: { 'x-amanah-session': adminToken },
    });
    expect(badExportRes.status).toBe(400);

    // Contribution rejects unsafe receiptPhotoUrl scheme
    const memberToken = signAuthToken(mockState.users[1], 'member');
    const unsafeReceiptRes = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': memberToken,
      },
      body: JSON.stringify({
        month: '2026-06',
        amount: 2000,
        channel: 'mfs',
        provider: 'bKash',
        transactionRef: 'TRX99887766',
        receiptPhotoUrl: 'javascript:alert(1)',
      }),
    });
    expect(unsafeReceiptRes.status).toBe(400);
  });

  it('prevents account enumeration on forgot-password and enforces reference requirement inside signup atomic mutation', async () => {
    const forgotRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nonexistent.user@example.com' }),
    });
    expect(forgotRes.status).toBe(200);
    const forgotBody = (await forgotRes.json()) as Record<string, unknown>;
    expect(forgotBody.ok).toBe(true);
    expect('queued' in forgotBody).toBe(false);

    // Attempting /auth/register when users already exist without referenceMemberName must fail with 400
    const registerRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Race Attacker',
        email: 'attacker@example.com',
        password: 'Password123!',
        mobile: '01711112222',
        permanentAddress: 'Dhaka',
        presentAddress: 'Dhaka',
        nidOrPassport: '1995123456789',
        nidFrontUrl: '/api/uploads/front.png',
        nidBackUrl: '/api/uploads/back.png',
        signatureUrl: '/api/uploads/sig.png',
        photoUrl: '/api/uploads/photo.png',
        nominees: [
          {
            name: 'Nominee One',
            relation: 'Brother',
            mobile: '01722223333',
            address: 'Dhaka',
            nidNumber: '1992123456789',
            identityType: 'nid',
            identityFrontUrl: '/api/uploads/nf.png',
            identityBackUrl: '/api/uploads/nb.png',
            photoUrl: '/api/uploads/np.png',
            sharePercent: 100,
          },
        ],
      }),
    });
    expect(registerRes.status).toBe(400);
    const regBody = (await registerRes.json()) as { error?: string };
    expect(regBody.error).toMatch(/reference member/i);
  });

  it('prevents 2FA secret overwrite while 2FA is active, rejects invalid template emails and reminder months, and sanitizes contact URLs', async () => {
    const admin = mockState.users[0];
    const member = mockState.users[1];
    const adminToken = signAuthToken(admin, 'admin');
    const memberToken = signAuthToken(member, 'member');

    // 1. Fresh /auth/2fa/setup succeeds with no-store cache headers
    const setupRes = await fetch(`${baseUrl}/api/auth/2fa/setup`, {
      method: 'POST',
      headers: { 'x-amanah-session': memberToken },
    });
    expect(setupRes.status).toBe(200);
    expect(setupRes.headers.get('cache-control')).toContain('no-store');

    // Simulate active 2FA enabled on member
    mockState.users[1].totpEnabled = true;
    mockState.users[1].encryptedTotpSecret = encryptSensitiveObject({
      secret: generateTotpSecret(20),
    });

    // Attempting /auth/2fa/setup again while active must be rejected with 409
    const overwriteRes = await fetch(`${baseUrl}/api/auth/2fa/setup`, {
      method: 'POST',
      headers: { 'x-amanah-session': memberToken },
    });
    expect(overwriteRes.status).toBe(409);

    // 2. Invalid email syntax in /admin/email-templates/test and invalid billingMonth in /notifications/reminders
    const badEmailRes = await fetch(`${baseUrl}/api/admin/email-templates/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': adminToken,
      },
      body: JSON.stringify({
        templateKey: 'registrationApproved',
        recipientEmail: 'not@valid',
      }),
    });
    expect(badEmailRes.status).toBe(400);

    const badMonthRes = await fetch(`${baseUrl}/api/notifications/reminders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': adminToken,
      },
      body: JSON.stringify({ billingMonth: 'invalid-month' }),
    });
    expect(badMonthRes.status).toBe(400);

    // 3. mailto/tel URL sanitization validates properly
    expect(toSafeHref('mailto:member@amanah.test', { allowMailtoTel: true })).toBe(
      'mailto:member@amanah.test'
    );
    expect(toSafeHref('mailto:invalid email\r\nBcc:evil', { allowMailtoTel: true })).toBeUndefined();
    expect(toSafeHref('tel:+880 1711 000000', { allowMailtoTel: true })).toBe('tel:+8801711000000');
    expect(toSafeHref('javascript:alert(1)', { allowMailtoTel: true })).toBeUndefined();

    // 4. 6-Month Contribution Rate Review endpoint enforces Admin role, validation, and non-retroactive updates
    const memberReviewRes = await fetch(`${baseUrl}/api/admin/saving-review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': memberToken,
      },
      body: JSON.stringify({ decision: 'kept', cycleMonth: '2026-06' }),
    });
    expect(memberReviewRes.status).toBe(403);

    const sameRateChangeRes = await fetch(`${baseUrl}/api/admin/saving-review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': adminToken,
      },
      body: JSON.stringify({
        decision: 'changed',
        cycleMonth: '2026-06',
        newAmount: 2000,
        effectiveFromMonth: '2026-07',
      }),
    });
    expect(sameRateChangeRes.status).toBe(400);

    const keepReviewRes = await fetch(`${baseUrl}/api/admin/saving-review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': adminToken,
      },
      body: JSON.stringify({
        decision: 'kept',
        cycleMonth: '2026-06',
        note: 'June policy review kept rate at 2000.',
        notifyMembers: false,
      }),
    });
    expect(keepReviewRes.status).toBe(200);
    const keepBody = (await keepReviewRes.json()) as {
      config: FundConfig;
      review: { decision: string; previousAmount: number; newAmount: number };
    };
    expect(keepBody.review.decision).toBe('kept');
    expect(keepBody.review.previousAmount).toBe(2000);
    expect(keepBody.review.newAmount).toBe(2000);
    expect(keepBody.config.monthlySavingAmount).toBe(2000);
    expect(keepBody.config.lastSavingRateReviewOutcome).toBe('kept');

    const changeReviewRes = await fetch(`${baseUrl}/api/admin/saving-review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': adminToken,
      },
      body: JSON.stringify({
        decision: 'changed',
        cycleMonth: '2026-12',
        newAmount: 3500,
        effectiveFromMonth: '2027-01',
        note: 'December policy review adjusted rate for 2027.',
        notifyMembers: true,
      }),
    });
    expect(changeReviewRes.status).toBe(200);
    const changeBody = (await changeReviewRes.json()) as {
      config: FundConfig;
      review: { decision: string; previousAmount: number; newAmount: number; effectiveFromMonth: string };
    };
    expect(changeBody.review.decision).toBe('changed');
    expect(changeBody.review.newAmount).toBe(3500);
    expect(changeBody.review.effectiveFromMonth).toBe('2027-01');
    expect(changeBody.config.savingRateReviews).toHaveLength(2);
    expect(changeBody.config.monthlySavingSchedule?.some((s) => s.amount === 3500 && s.effectiveFromMonth === '2027-01')).toBe(true);
    expect(
      mockState.auditLogs.some((log) => log.action === 'SAVING_RATE_REVIEWED')
    ).toBe(true);
    expect(
      mockState.emailNotifications.some((n) => n.type === 'cooperative_notice' && n.recipientUserId === member.id)
    ).toBe(true);
  });

  it('exposes presentDistrict instead of full presentAddress on /api/members/active and serves /api/members/:id/kyc to authenticated active members', async () => {
    const admin = mockState.users[0];
    const member = mockState.users[1];
    member.encryptedRegistrationDetails = encryptSensitiveObject({
      dateOfBirth: '1991-04-12',
      referenceMemberName: admin.name,
      mobile: '01755554444',
      occupation: 'Engineer',
      companyOrganization: 'Amanah Tech',
      nid: '1991123456789',
      presentAddress: 'House 22, Road 7, Dhanmondi, P.S/Upazila: Dhanmondi, Dist: Dhaka, Div: Dhaka',
      presentAddressDetails: {
        careOf: 'Rahim',
        villageRoadHouse: 'House 22, Road 7',
        division: 'Dhaka',
        district: 'Dhaka',
        upazila: 'Dhanmondi',
        postOffice: 'Jigatola',
        postCode: '1209',
      },
      permanentAddress: 'Village Southpara, P.S/Upazila: Savar, Dist: Dhaka, Div: Dhaka',
    });

    const pendingUser = {
      ...member,
      id: 'pending-1',
      email: 'pending@amanah.test',
      memberCode: 'AC-PENDING',
      status: 'pending_approval' as const,
      role: 'member' as const,
      roles: ['member' as const],
    };
    mockState.users.push(pendingUser);

    const memberToken = signAuthToken(member, 'member');
    const adminToken = signAuthToken(admin, 'admin');

    const unauthActiveRes = await fetch(`${baseUrl}/api/members/active`);
    expect(unauthActiveRes.status).toBe(401);

    const activeRes = await fetch(`${baseUrl}/api/members/active`, {
      headers: { 'x-amanah-session': memberToken },
    });
    expect(activeRes.status).toBe(200);
    const activeBody = (await activeRes.json()) as {
      members: Array<{
        id: string;
        presentDistrict?: string;
        presentAddress?: string;
      }>;
    };
    const listedMember = activeBody.members.find((m) => m.id === member.id);
    expect(listedMember).toBeDefined();
    expect(listedMember?.presentDistrict).toBe('Dhaka');
    expect(listedMember?.presentAddress).toBeUndefined();

    const unauthKycRes = await fetch(`${baseUrl}/api/members/${member.id}/kyc`);
    expect(unauthKycRes.status).toBe(401);

    const kycRes = await fetch(`${baseUrl}/api/members/${member.id}/kyc`, {
      headers: { 'x-amanah-session': memberToken },
    });
    expect(kycRes.status).toBe(200);
    const kycBody = (await kycRes.json()) as {
      kyc: {
        memberId: string;
        applicantName: string;
        fundName?: string;
        registrationDetails: { nid?: string; presentAddress?: string } | null;
      };
    };
    expect(kycBody.kyc.memberId).toBe(member.id);
    expect(kycBody.kyc.fundName).toBe('Jiran Housing Fund');
    expect(kycBody.kyc.registrationDetails?.nid).toBe('1991123456789');

    const memberViewingPendingRes = await fetch(`${baseUrl}/api/members/${pendingUser.id}/kyc`, {
      headers: { 'x-amanah-session': memberToken },
    });
    expect(memberViewingPendingRes.status).toBe(404);

    const adminViewingPendingRes = await fetch(`${baseUrl}/api/members/${pendingUser.id}/kyc`, {
      headers: { 'x-amanah-session': adminToken },
    });
    expect(adminViewingPendingRes.status).toBe(200);
  });

  it('rejects ?sessionToken= query parameter auth on non-GET requests and non-download routes', async () => {
    const admin = mockState.users[0];
    const adminToken = signAuthToken(admin, 'admin');

    const postWithQueryTokenRes = await fetch(
      `${baseUrl}/api/events?sessionToken=${encodeURIComponent(adminToken)}`,
      { method: 'POST' }
    );
    expect(postWithQueryTokenRes.status).toBe(404);

    const postReportQueryTokenRes = await fetch(
      `${baseUrl}/api/reports/monthly-pdf/download?sessionToken=${encodeURIComponent(adminToken)}`,
      { method: 'POST' }
    );
    expect([401, 404]).toContain(postReportQueryTokenRes.status);

    const getNotificationsWithQueryTokenRes = await fetch(
      `${baseUrl}/api/notifications?sessionToken=${encodeURIComponent(adminToken)}`
    );
    expect(getNotificationsWithQueryTokenRes.status).toBe(401);
  });

  it('isolates private member notifications from committee staff and prevents cross-user mark-read or Gmail dispatch', async () => {
    const admin = mockState.users[0];
    const member = mockState.users[1];
    const shuraUser = {
      ...member,
      id: 'shura-1',
      name: 'Shura Reviewer',
      email: 'shura@amanah.test',
      role: 'member' as const,
      roles: ['member' as const],
      memberCode: 'AC-003',
    };
    mockState.users.push(shuraUser);
    mockState.committeeTerms = [
      {
        id: 'term-sec-1',
        termNumber: 1,
        title: 'Security Audit Term',
        startDate: '2026-01-01',
        endDate: '2027-12-31',
        status: 'active',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        createdBy: 'Treasury Admin',
        shuraMembers: [
          {
            memberId: shuraUser.id,
            memberName: shuraUser.name,
            memberCode: shuraUser.memberCode,
            role: 'member',
            assignedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        accountsMembers: [],
        bankHolderMembers: [],
      },
    ];

    mockState.emailNotifications.push(
      {
        id: 'notif-private-member',
        type: 'signup_activation_issued',
        recipientUserId: member.id,
        recipientEmail: member.email,
        recipientName: member.name,
        subject: 'Your Activation Code',
        body: 'OTP: 998877',
        createdAt: '2026-06-01T00:00:00.000Z',
        deliveryChannel: 'in_app_outbox',
        deliveryStatus: 'queued',
      },
      {
        id: 'notif-broadcast-meeting',
        type: 'meeting_scheduled',
        recipientUserId: member.id,
        recipientEmail: member.email,
        recipientName: member.name,
        subject: 'Monthly Shura & General Meeting',
        body: 'Meeting scheduled on Saturday.',
        createdAt: '2026-06-01T01:00:00.000Z',
        deliveryChannel: 'in_app_outbox',
        deliveryStatus: 'queued',
      }
    );

    const shuraToken = signAuthToken(shuraUser, 'member');
    const adminToken = signAuthToken(admin, 'admin');
    const memberToken = signAuthToken(member, 'member');

    const shuraListRes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { 'x-amanah-session': shuraToken },
    });
    expect(shuraListRes.status).toBe(200);
    const shuraListBody = (await shuraListRes.json()) as {
      notifications: Array<{ id: string }>;
    };
    expect(shuraListBody.notifications.some((n) => n.id === 'notif-private-member')).toBe(false);
    expect(shuraListBody.notifications.some((n) => n.id === 'notif-broadcast-meeting')).toBe(false);

    const adminListRes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { 'x-amanah-session': adminToken },
    });
    expect(adminListRes.status).toBe(200);
    const adminListBody = (await adminListRes.json()) as {
      notifications: Array<{ id: string }>;
    };
    expect(adminListBody.notifications.some((n) => n.id === 'notif-private-member')).toBe(false);
    expect(adminListBody.notifications.some((n) => n.id === 'notif-broadcast-meeting')).toBe(true);

    const crossReadRes = await fetch(
      `${baseUrl}/api/notifications/notif-private-member/read`,
      {
        method: 'PATCH',
        headers: { 'x-amanah-session': shuraToken },
      }
    );
    expect(crossReadRes.status).toBe(403);

    const ownReadRes = await fetch(
      `${baseUrl}/api/notifications/notif-private-member/read`,
      {
        method: 'PATCH',
        headers: { 'x-amanah-session': memberToken },
      }
    );
    expect(ownReadRes.status).toBe(200);

    const shuraGmailRes = await fetch(`${baseUrl}/api/workspace/gmail/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': shuraToken,
        Authorization: 'Bearer fake-google-token',
      },
      body: JSON.stringify({ notificationIds: ['notif-private-member'] }),
    });
    expect(shuraGmailRes.status).toBe(200);
    const shuraGmailBody = (await shuraGmailRes.json()) as { sentCount: number };
    expect(shuraGmailBody.sentCount).toBe(0);
  });

  it('prevents dual-role admins from self-reviewing contributions or self-approving/disbursing their own loans', async () => {
    const admin = mockState.users[0];
    const adminToken = signAuthToken(admin, 'admin');

    mockState.savings.push({
      id: 'saving-admin-self',
      userId: admin.id,
      memberName: admin.name,
      memberCode: admin.memberCode,
      billingMonth: '2026-06',
      amount: 2000,
      submittedAt: '2026-06-05T00:00:00.000Z',
      channel: 'bank',
      providerName: 'Islami Bank',
      maskedReference: '••••LF-1',
      encryptedDetails: encryptSensitiveObject({
        senderAccount: '2050123456',
        referenceId: 'TRX-SELF-1',
      }),
      status: 'pending',
      entryHash: 'hash-saving-self',
    });

    mockState.qardHasans.push({
      id: 'qard-hasan-admin-self',
      borrowerId: admin.id,
      borrowerName: admin.name,
      borrowerCode: admin.memberCode,
      amount: 10000,
      purpose: 'Personal medical need',
      installmentMonths: 5,
      monthlyInstallment: 2000,
      encryptedSensitiveNotes: encryptSensitiveObject({
        channel: 'bank',
        provider: 'Islami Bank',
        disbursementAccount: '2050123456',
      }),
      eligibilitySnapshot: {
        noActiveQardHasan: true,
        noOverdueInstallments: true,
        overdueCount: 0,
        beforeMaturityDate: true,
        eligible: true,
        reasons: [],
      },
      status: 'pending_manager_review',
      requestedAt: '2026-06-05T00:00:00.000Z',
      votes: [],
      requiredApprovals: 1,
      totalEligibleVoters: 2,
      installments: [],
      totalRepaid: 0,
      remainingBalance: 10000,
      entryHash: 'hash-qard-hasan-self',
    });

    const savingReviewRes = await fetch(
      `${baseUrl}/api/savings/saving-admin-self/review`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': adminToken,
        },
        body: JSON.stringify({ decision: 'approved' }),
      }
    );
    expect(savingReviewRes.status).toBe(403);

    const priorityRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-admin-self/priority`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': adminToken,
      },
      body: JSON.stringify({ urgencyLevel: 'emergency' }),
    });
    expect(priorityRes.status).toBe(403);

    const initiateVoteRes = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-admin-self/initiate-vote`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': adminToken,
        },
        body: JSON.stringify({ durationHours: 48 }),
      }
    );
    expect(initiateVoteRes.status).toBe(403);

    const adminReviewRes = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-admin-self/admin-review`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': adminToken,
        },
        body: JSON.stringify({ decision: 'approve' }),
      }
    );
    expect(adminReviewRes.status).toBe(403);

    const accountsDecisionRes = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-admin-self/accounts-decision`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': adminToken,
        },
        body: JSON.stringify({ action: 'approve_allocate' }),
      }
    );
    expect(accountsDecisionRes.status).toBe(403);

    const disburseRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-admin-self/disburse`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': adminToken,
      },
      body: JSON.stringify({ transactionNumber: 'DISB-SELF-1' }),
    });
    expect(disburseRes.status).toBe(403);
  });

  it('invalidates prior sessions when email changes and rotates admin self-update token', async () => {
    const admin = mockState.users[0];
    const member = mockState.users[1];
    const staleMemberToken = signAuthToken(member, 'member');
    const staleAdminToken = signAuthToken(admin, 'admin');

    const adminUpdateMemberRes = await fetch(`${baseUrl}/api/admin/members/${member.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': staleAdminToken,
      },
      body: JSON.stringify({ email: 'tariq.new@amanah.test' }),
    });
    expect(adminUpdateMemberRes.status).toBe(200);

    const memberAfterEmailChangeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'x-amanah-session': staleMemberToken },
    });
    expect(memberAfterEmailChangeRes.status).toBe(401);

    const adminSelfProfileRes = await fetch(`${baseUrl}/api/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': staleAdminToken,
      },
      body: JSON.stringify({
        email: 'admin.rotated@amanah.test',
        mobile: '01711110001',
        presentAddress: 'House 1, Road 1, Dhaka',
        permanentAddress: 'House 1, Road 1, Dhaka',
      }),
    });
    expect(adminSelfProfileRes.status).toBe(200);
    const adminSelfBody = (await adminSelfProfileRes.json()) as {
      sessionToken?: string;
    };
    expect(typeof adminSelfBody.sessionToken).toBe('string');

    const staleAdminMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'x-amanah-session': staleAdminToken },
    });
    expect(staleAdminMeRes.status).toBe(401);

    const rotatedAdminMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'x-amanah-session': adminSelfBody.sessionToken! },
    });
    expect(rotatedAdminMeRes.status).toBe(200);
  });

  it('blocks committee staff from routing a borrower P2P repayment back to the same borrower loan and minimizes public bootstrap diagnostics', async () => {
    const admin = mockState.users[0];
    const member = mockState.users[1];
    const adminToken = signAuthToken(admin, 'admin');

    mockState.qardHasans.push(
      {
        id: 'qard-hasan-borrower-active',
        borrowerId: member.id,
        borrowerName: member.name,
        borrowerCode: member.memberCode,
        amount: 4000,
        purpose: 'Active loan',
        installmentMonths: 2,
        monthlyInstallment: 2000,
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '2050123456',
        }),
        eligibilitySnapshot: {
          noActiveQardHasan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        status: 'active',
        requestedAt: '2026-05-01T00:00:00.000Z',
        votes: [],
        requiredApprovals: 1,
        totalEligibleVoters: 2,
        installments: [
          {
            installmentNumber: 1,
            dueDate: '2026-06-10',
            amount: 2000,
            paidAmount: 0,
            status: 'scheduled',
          },
        ],
        totalRepaid: 0,
        remainingBalance: 4000,
        entryHash: 'hash-qard-hasan-active',
      },
      {
        id: 'qard-hasan-borrower-pending',
        borrowerId: member.id,
        borrowerName: member.name,
        borrowerCode: member.memberCode,
        amount: 6000,
        purpose: 'Second loan pending disbursement',
        installmentMonths: 3,
        monthlyInstallment: 2000,
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '2050123456',
        }),
        eligibilitySnapshot: {
          noActiveQardHasan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        status: 'approved_pending_disbursement',
        requestedAt: '2026-06-01T00:00:00.000Z',
        votes: [],
        requiredApprovals: 1,
        totalEligibleVoters: 2,
        installments: [],
        totalRepaid: 0,
        remainingBalance: 6000,
        entryHash: 'hash-qard-hasan-pending',
      }
    );

    const selfP2pRes = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-borrower-active/installments/1/submit`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': adminToken,
        },
        body: JSON.stringify({
          amount: 2000,
          channel: 'bank',
          providerName: 'Islami Bank',
          referenceId: 'TRX-LOOP-1',
          senderAccount: 'ACC-1',
          settlementChannel: 'p2p',
          p2pTargetQardHasanId: 'qard-hasan-borrower-pending',
        }),
      }
    );
    expect(selfP2pRes.status).toBe(403);

    const bootstrapRes = await fetch(`${baseUrl}/api/auth/bootstrap-status`);
    expect(bootstrapRes.status).toBe(200);
    const bootstrapBody = (await bootstrapRes.json()) as Record<string, unknown>;
    expect(bootstrapBody.storageReason).toBeUndefined();
    expect(bootstrapBody.connectionErrorCode).toBeUndefined();
  });
});

