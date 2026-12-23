import crypto from 'node:crypto';
import express from 'express';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  decryptActivationOtpForEmailDelivery,
  decryptAdminActivationView,
  issueMemberActivationInState,
  verifyMemberActivationInState,
} from '../src/server/activationService.ts';
import { signAuthToken } from '../src/server/auth.ts';
import { createEmptyDatabaseState, loadDatabaseState, normalizeDatabaseState, updateDatabaseState } from '../src/server/database.ts';
import { apiRouter } from '../src/server/routes.ts';
import type { PublicUser } from '../src/types/cooperative.ts';
import {
  isValidBdMobile,
  normalizeBdMobile,
  parseMultipleBdMobiles,
} from '../src/utils/phoneWhitelist.ts';

describe('Pre-approved phone whitelist & normalization', () => {
  it('validates and normalizes Bangladeshi mobile formats cleanly', () => {
    expect(isValidBdMobile('01779341835')).toBe(true);
    expect(isValidBdMobile('01812345678')).toBe(true);
    expect(normalizeBdMobile('+880 1779-341835')).toBe('01779341835');
    expect(normalizeBdMobile('8801779341835')).toBe('01779341835');
    expect(normalizeBdMobile('008801779341835')).toBe('01779341835');
    expect(normalizeBdMobile('01234567890')).toBeNull(); // invalid operator prefix 012
    expect(normalizeBdMobile('12345')).toBeNull();

    const parsed = parseMultipleBdMobiles(
      '01779-341835, +8801812345678\n01812345678; invalid99'
    );
    expect(parsed.valid).toEqual(['01779341835', '01812345678']);
    expect(parsed.invalid).toEqual(['invalid99']);
  });

  it('starts with an empty preApprovedPhones list without auto-seeding', () => {
    const empty = createEmptyDatabaseState();
    expect(empty.preApprovedPhones).toEqual([]);
    expect(empty.faqs).toEqual([]);

    const legacy = createEmptyDatabaseState();
    delete legacy.preApprovedPhones;
    delete legacy.faqs;
    const migrated = normalizeDatabaseState(legacy);
    expect(migrated.preApprovedPhones).toEqual([]);
    expect(migrated.faqs).toEqual([]);
  });

  it('auto-issues Member ID and unique 6-digit OTP for pre-approved registrants and completes activation', () => {
    const state = createEmptyDatabaseState();
    const joinedAt = '2026-12-13T00:00:00.000Z';
    state.users.push({
      id: 'usr-pre-1',
      name: 'Applicant Preapproved',
      email: 'preapproved@example.com',
      passwordHash: 'hash',
      role: 'member',
      memberCode: 'PENDING',
      status: 'pending_approval',
      joinedAt,
    });

    const autoActor: PublicUser = {
      id: 'system-preapproved-registry',
      name: 'Pre-Approved Number Registry',
      email: 'system@amanah.coop',
      role: 'admin',
      memberCode: 'SYSTEM',
      status: 'active',
      joinedAt,
    };

    const issued = issueMemberActivationInState(state, {
      targetUserId: 'usr-pre-1',
      admin: autoActor,
      nowIso: joinedAt,
      preApprovedAuto: true,
    });

    expect(issued.memberCode).toBe('AC001');
    expect(issued.otp).toMatch(/^\d{6}$/);
    expect(state.users[0].status).toBe('pending_activation');
    expect(decryptActivationOtpForEmailDelivery(state.users[0])).toBe(issued.otp);
    // OTP must remain hidden from admin metadata
    const adminView = decryptAdminActivationView(state.users[0]);
    expect(adminView?.hasActiveOtp).toBe(true);
    expect(JSON.stringify(adminView)).not.toContain(issued.otp);
    expect(state.auditLogs[0].action).toBe('MEMBER_ACTIVATION_AUTO_ISSUED_PREAPPROVED_PHONE');

    const verifyRes = verifyMemberActivationInState(state, {
      userId: 'usr-pre-1',
      memberCode: issued.memberCode,
      otp: issued.otp,
      agreedToTerms: true,
    });
    expect(verifyRes.ok).toBe(true);
    expect(state.users[0].status).toBe('active');
  });
});

describe('Pre-approved mobile API routes (/api/auth/check-preapproved-mobile & /api/admin/preapproved-phones)', () => {
  let server: http.Server;
  let baseUrl = '';
  let adminToken = '';
  let memberToken = '';
  let restoreSnapshot: string | null = null;
  const adminManagedPhone = '01779341835';
  const addedTestPhone = '01888776655';

  beforeAll(async () => {
    const initial = await loadDatabaseState({ bypassCache: true });
    restoreSnapshot = JSON.stringify(initial);

    // Ensure test admin & regular member exist in vault, with one admin-added pre-approved phone
    await updateDatabaseState((draft) => {
      const adminUser = {
        id: 'test-adm-phone',
        name: 'Test Admin',
        email: 'test-adm-phone@example.com',
        passwordHash: 'hash',
        role: 'admin' as const,
        memberCode: 'ADMIN-TEST',
        status: 'active' as const,
        joinedAt: new Date().toISOString(),
      };
      const regularUser = {
        id: 'test-mem-phone',
        name: 'Test Member',
        email: 'test-mem-phone@example.com',
        passwordHash: 'hash',
        role: 'member' as const,
        memberCode: 'AC999',
        status: 'active' as const,
        joinedAt: new Date().toISOString(),
      };
      draft.users = [
        ...draft.users.filter((u) => u.id !== adminUser.id && u.id !== regularUser.id),
        adminUser,
        regularUser,
      ];
      draft.preApprovedPhones = [
        {
          id: `prephone-test-${adminManagedPhone}`,
          phone: adminManagedPhone,
          label: 'Test Admin Batch',
          addedByName: 'Test Admin',
          addedAt: new Date().toISOString(),
        },
      ];
      adminToken = signAuthToken(adminUser);
      memberToken = signAuthToken(regularUser);
      return draft;
    });

    const app = express();
    app.use(express.json());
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
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (restoreSnapshot) {
      const parsed = JSON.parse(restoreSnapshot);
      await updateDatabaseState(() => parsed);
    }
  });

  it('checks listed, unlisted, and invalid numbers without exposing full list', async () => {
    const listedRes = await fetch(`${baseUrl}/api/auth/check-preapproved-mobile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '+880 1779-341835' }),
    });
    expect(listedRes.status).toBe(200);
    const listedBody = await listedRes.json();
    expect(listedBody).toEqual({
      validFormat: true,
      normalizedMobile: '01779341835',
      listed: true,
    });

    const unlistedRes = await fetch(`${baseUrl}/api/auth/check-preapproved-mobile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '01811223344' }),
    });
    expect(unlistedRes.status).toBe(200);
    expect(await unlistedRes.json()).toEqual({
      validFormat: true,
      normalizedMobile: '01811223344',
      listed: false,
    });

    const invalidRes = await fetch(`${baseUrl}/api/auth/check-preapproved-mobile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '999' }),
    });
    expect(invalidRes.status).toBe(200);
    expect(await invalidRes.json()).toEqual({
      validFormat: false,
      normalizedMobile: null,
      listed: false,
    });
  });

  it('enforces admin-only access and lets admins add and remove pre-approved numbers', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/admin/preapproved-phones`);
    expect(unauthRes.status).toBe(401);

    const memberRes = await fetch(`${baseUrl}/api/admin/preapproved-phones`, {
      headers: { 'X-Amanah-Session': memberToken },
    });
    expect(memberRes.status).toBe(403);

    const listRes = await fetch(`${baseUrl}/api/admin/preapproved-phones`, {
      headers: { 'X-Amanah-Session': adminToken },
    });
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.phones.some((p: { phone: string }) => p.phone === adminManagedPhone)).toBe(true);

    // Add new number via admin API
    const addRes = await fetch(`${baseUrl}/api/admin/preapproved-phones`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Amanah-Session': adminToken,
      },
      body: JSON.stringify({ phones: addedTestPhone, label: 'VIP Test Batch' }),
    });
    expect(addRes.status).toBe(201);
    const addData = await addRes.json();
    expect(addData.added).toContain(addedTestPhone);
    const createdEntry = addData.phones.find((p: { phone: string }) => p.phone === addedTestPhone);
    expect(createdEntry).toBeTruthy();

    // Verify public check endpoint sees the newly added number
    const checkAfterAdd = await fetch(`${baseUrl}/api/auth/check-preapproved-mobile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: addedTestPhone }),
    });
    expect((await checkAfterAdd.json()).listed).toBe(true);

    // Delete the added number via admin API
    const delRes = await fetch(
      `${baseUrl}/api/admin/preapproved-phones/${encodeURIComponent(createdEntry.id)}`,
      {
        method: 'DELETE',
        headers: { 'X-Amanah-Session': adminToken },
      }
    );
    expect(delRes.status).toBe(200);

    // Verify public check endpoint reflects deletion
    const checkAfterDelete = await fetch(`${baseUrl}/api/auth/check-preapproved-mobile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: addedTestPhone }),
    });
    expect((await checkAfterDelete.json()).listed).toBe(false);
  });

  it('bypasses admin approval and auto-issues OTP during registration when mobile is listed, while requiring manual approval when unlisted', async () => {
    const buildPayload = (email: string, mobile: string) => ({
      name: 'Test Applicant',
      email,
      password: 'Amanah#Strong2026!',
      fatherName: 'Abdul Karim',
      motherName: 'Fatema Begum',
      gender: 'female',
      maritalStatus: 'single',
      dateOfBirth: '1996-05-12',
      referenceMemberName: 'Test Admin',
      mobile,
      occupation: 'Engineer',
      companyOrganization: 'Amanah Tech Ltd',
      nid: '1996123456789',
      presentAddress: 'House 10, Road 4, Dhanmondi, Dhaka',
      permanentAddress: 'Village Rampur, Cumilla',
      primaryBankInfo: {
        bankName: 'Islami Bank Bangladesh PLC',
        branchName: 'Dhanmondi Branch',
        accountName: 'Test Applicant',
        accountNo: '20501234567890123',
      },
      nidFrontUrl: 'https://example.com/nid-front.png',
      nidBackUrl: 'https://example.com/nid-back.png',
      nominees: [
        {
          name: 'Nadia Rahman',
          dateOfBirth: '2000-01-15',
          gender: 'female',
          occupation: 'Student',
          relation: 'Sister',
          nidOrBirthReg: '2000123456789',
          identityDocType: 'nid',
          identityFrontUrl: 'https://example.com/nom-front.png',
          identityBackUrl: 'https://example.com/nom-back.png',
          mobile: '01711111111',
          address: 'Dhaka, Bangladesh',
        },
      ],
    });

    // 1. Pre-approved mobile (+880 1779-341835 -> 01779341835) skips manual admin approval
    const preApprovedRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPayload('listed-applicant@gmail.com', '+880 1779-341835')),
    });
    expect(preApprovedRes.status).toBe(201);
    const preApprovedBody = await preApprovedRes.json();
    expect(preApprovedBody.preApprovedPhone).toBe(true);
    expect(preApprovedBody.pendingApproval).toBe(false);
    expect(preApprovedBody.pendingActivation).toBe(true);
    expect(preApprovedBody.user.status).toBe('pending_activation');
    expect(preApprovedBody.user.memberCode).toMatch(/^AC\d+/);
    expect(typeof preApprovedBody.activationToken).toBe('string');
    expect(preApprovedBody.activationToken.length).toBeGreaterThan(20);

    // 2. Unlisted mobile (01811223344) still goes to manual admin approval
    const unlistedRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPayload('unlisted-applicant@gmail.com', '01811223344')),
    });
    expect(unlistedRes.status).toBe(201);
    const unlistedBody = await unlistedRes.json();
    expect(unlistedBody.preApprovedPhone).toBe(false);
    expect(unlistedBody.pendingApproval).toBe(true);
    expect(unlistedBody.pendingActivation).toBe(false);
    expect(unlistedBody.activationToken).toBeUndefined();
    expect(unlistedBody.user.status).toBe('pending_approval');

    // 3. Invalid mobile numbers (not starting with 01 or wrong length) are rejected
    const invalidMobileRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPayload('invalid-phone@gmail.com', '02123456789')),
    });
    expect(invalidMobileRes.status).toBe(400);

    const shortMobileRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPayload('short-phone@gmail.com', '017514794')),
    });
    expect(shortMobileRes.status).toBe(400);

    // Confirm vault state has valid encrypted OTP on listed registrant and correct audit actions
    const stateAfter = await loadDatabaseState({ bypassCache: true });
    const listedStored = stateAfter.users.find((u) => u.email === 'listed-applicant@gmail.com');
    expect(listedStored?.status).toBe('pending_activation');
    const issuedOtp = decryptActivationOtpForEmailDelivery(listedStored!);
    expect(issuedOtp).toMatch(/^\d{6}$/);
    expect(
      stateAfter.auditLogs.some(
        (log) =>
          log.action === 'MEMBER_ACTIVATION_AUTO_ISSUED_PREAPPROVED_PHONE' &&
          log.resourceId === listedStored?.id
      )
    ).toBe(true);

    // 4. If user closes post-registration modal, first login still prompts for Member ID + OTP
    const firstLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'listed-applicant@gmail.com',
        password: 'Amanah#Strong2026!',
      }),
    });
    expect(firstLoginRes.status).toBe(200);
    const firstLoginBody = await firstLoginRes.json();
    expect(firstLoginBody.activationRequired).toBe(true);

    // 5. Submitting Member ID + OTP with registration activationToken immediately activates account
    const activateRes = await fetch(`${baseUrl}/api/auth/activate-membership`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        activationToken: preApprovedBody.activationToken,
        memberCode: preApprovedBody.user.memberCode,
        otp: issuedOtp,
        agreedToTerms: true,
      }),
    });
    expect(activateRes.status).toBe(200);
    const activateBody = await activateRes.json();
    expect(activateBody.activated).toBe(true);
    expect(activateBody.user.status).toBe('active');
    expect(activateBody.user.memberCode).toBe(preApprovedBody.user.memberCode);

    // 6. Admin list tracks exactly which member joined with the pre-approved number
    const trackedListRes = await fetch(`${baseUrl}/api/admin/preapproved-phones`, {
      headers: { 'X-Amanah-Session': adminToken },
    });
    expect(trackedListRes.status).toBe(200);
    const trackedListData = await trackedListRes.json();
    const trackedEntry = trackedListData.phones.find(
      (p: { phone: string }) => p.phone === '01779341835'
    );
    expect(trackedEntry).toMatchObject({
      phone: '01779341835',
      joinedUserId: preApprovedBody.user.id,
      joinedMemberName: 'Test Applicant',
      joinedMemberCode: preApprovedBody.user.memberCode,
    });
    expect(typeof trackedEntry.joinedAt).toBe('string');

    // 7. Public check endpoint marks already-used number as alreadyRegistered without leaking member info
    const checkUsedRes = await fetch(`${baseUrl}/api/auth/check-preapproved-mobile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '01779341835' }),
    });
    expect(checkUsedRes.status).toBe(200);
    expect(await checkUsedRes.json()).toEqual({
      validFormat: true,
      normalizedMobile: '01779341835',
      listed: true,
      alreadyRegistered: true,
    });

    // 8. Duplicate joining attempt using the same pre-approved number is denied (HTTP 409)
    const dupPreApprovedRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPayload('dup-listed@gmail.com', '01779341835')),
    });
    expect(dupPreApprovedRes.status).toBe(409);

    // 9. Duplicate joining attempt using an already-registered unlisted mobile is also denied (HTTP 409)
    const dupUnlistedRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPayload('dup-unlisted@gmail.com', '+8801811223344')),
    });
    expect(dupUnlistedRes.status).toBe(409);

    // 10. Deleting the joined member requires admin email OTP verification and frees the slot cleanly
    const targetId = preApprovedBody.user.id;
    const unverifiedDelRes = await fetch(
      `${baseUrl}/api/admin/members/${encodeURIComponent(targetId)}`,
      {
        method: 'DELETE',
        headers: { 'X-Amanah-Session': adminToken },
      }
    );
    expect(unverifiedDelRes.status).toBe(403);
    expect((await unverifiedDelRes.json()).code).toBe('EMAIL_OTP_REQUIRED');

    const deleteOtp = '482913';
    const otpSalt = crypto.randomBytes(16).toString('hex');
    await updateDatabaseState((draft) => {
      const adminRecord = draft.users.find((u) => u.id === 'test-adm-phone');
      if (adminRecord) {
        adminRecord.deleteMemberOtp = {
          targetUserId: targetId,
          otpHash: crypto.scryptSync(deleteOtp, otpSalt, 32).toString('hex'),
          salt: otpSalt,
          issuedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          failedAttempts: 0,
        };
      }
      return draft;
    });

    const wrongOtpDelRes = await fetch(
      `${baseUrl}/api/admin/members/${encodeURIComponent(targetId)}`,
      {
        method: 'DELETE',
        headers: {
          'X-Amanah-Session': adminToken,
          'X-Delete-Member-Otp': '000000',
        },
      }
    );
    expect(wrongOtpDelRes.status).toBe(403);
    expect((await wrongOtpDelRes.json()).code).toBe('EMAIL_OTP_INVALID');

    const delJoinedMemberRes = await fetch(
      `${baseUrl}/api/admin/members/${encodeURIComponent(targetId)}`,
      {
        method: 'DELETE',
        headers: {
          'X-Amanah-Session': adminToken,
          'X-Delete-Member-Otp': deleteOtp,
        },
      }
    );
    expect(delJoinedMemberRes.status).toBe(200);

    // Replaying the consumed OTP is rejected
    const replayDelRes = await fetch(
      `${baseUrl}/api/admin/members/${encodeURIComponent(targetId)}`,
      {
        method: 'DELETE',
        headers: {
          'X-Amanah-Session': adminToken,
          'X-Delete-Member-Otp': deleteOtp,
        },
      }
    );
    expect(replayDelRes.status).toBe(404);

    const listAfterDeleteRes = await fetch(`${baseUrl}/api/admin/preapproved-phones`, {
      headers: { 'X-Amanah-Session': adminToken },
    });
    const listAfterDeleteData = await listAfterDeleteRes.json();
    const freedEntry = listAfterDeleteData.phones.find(
      (p: { phone: string }) => p.phone === '01779341835'
    );
    expect(freedEntry.joinedUserId).toBeUndefined();
    expect(freedEntry.joinedMemberName).toBeUndefined();

    const checkFreedRes = await fetch(`${baseUrl}/api/auth/check-preapproved-mobile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '01779341835' }),
    });
    expect(await checkFreedRes.json()).toEqual({
      validFormat: true,
      normalizedMobile: '01779341835',
      listed: true,
    });
  }, 15000);
});
