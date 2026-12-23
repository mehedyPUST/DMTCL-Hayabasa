import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  extractGmailLocalPart,
  isStrictGmailAddress,
  isValidEmailSyntax,
  parsePrimaryGmailInput,
  validateOptionalSecondaryEmail,
} from '../src/utils/emailValidation.ts';
import { decryptSensitiveObject } from '../src/server/crypto.ts';
import { loadDatabaseState, updateDatabaseState } from '../src/server/database.ts';
import { apiRouter } from '../src/server/routes.ts';
import type { UserRegistrationDetails } from '../src/types/cooperative.ts';
import { formatProfileChangeEntries, buildProfileDiffEntries } from '../src/utils/profileChanges.ts';

describe('Gmail-only primary email & optional secondary email validation', () => {
  it('validates strict @gmail.com primary emails and rejects other providers or spoofed suffixes', () => {
    expect(isStrictGmailAddress('abdur.rahman2026@gmail.com')).toBe(true);
    expect(isStrictGmailAddress('User+Coop@GMAIL.COM')).toBe(true);
    expect(isStrictGmailAddress('user@yahoo.com')).toBe(false);
    expect(isStrictGmailAddress('user@outlook.com')).toBe(false);
    expect(isStrictGmailAddress('user@googlemail.com')).toBe(false);
    expect(isStrictGmailAddress('user@gmail.com.evil.com')).toBe(false);
    expect(isStrictGmailAddress('.bad@gmail.com')).toBe(false);
    expect(isStrictGmailAddress('bad..dot@gmail.com')).toBe(false);
    expect(isStrictGmailAddress('বাংলা@gmail.com')).toBe(false);
  });

  it('parses primary Gmail input: extracts localPart on @gmail.com paste and flags other domains', () => {
    expect(parsePrimaryGmailInput('alice.smith@gmail.com')).toEqual({
      localPart: 'alice.smith',
      rejectedDomain: null,
      typedAtSymbolOnly: false,
      hasBangla: false,
    });

    expect(parsePrimaryGmailInput('alice@yahoo.com')).toEqual({
      localPart: 'alice',
      rejectedDomain: '@yahoo.com',
      typedAtSymbolOnly: false,
      hasBangla: false,
    });

    expect(parsePrimaryGmailInput('alice@')).toEqual({
      localPart: 'alice',
      rejectedDomain: null,
      typedAtSymbolOnly: true,
      hasBangla: false,
    });

    expect(extractGmailLocalPart('Alice.Coop@GMAIL.COM')).toBe('alice.coop');
  });

  it('validates optional secondary email across non-Gmail providers and prevents duplicates', () => {
    expect(validateOptionalSecondaryEmail('', 'alice@gmail.com')).toEqual({
      valid: true,
      normalized: undefined,
    });

    expect(validateOptionalSecondaryEmail('alice.work@company-bd.org', 'alice@gmail.com')).toEqual({
      valid: true,
      normalized: 'alice.work@company-bd.org',
    });

    expect(validateOptionalSecondaryEmail('Alice@Yahoo.com', 'alice@gmail.com')).toEqual({
      valid: true,
      normalized: 'alice@yahoo.com',
    });

    expect(validateOptionalSecondaryEmail('alice@gmail.com', 'alice@gmail.com')).toEqual({
      valid: false,
      normalized: undefined,
      reason: 'same_as_primary',
    });

    expect(validateOptionalSecondaryEmail('invalid-email', 'alice@gmail.com')).toEqual({
      valid: false,
      normalized: undefined,
      reason: 'invalid',
    });

    expect(isValidEmailSyntax('member@outlook.com')).toBe(true);
    expect(
      formatProfileChangeEntries({ secondaryEmail: 'work@outlook.com' })[0]?.value
    ).toBe('work@outlook.com');
    expect(formatProfileChangeEntries({ secondaryEmail: '' })[0]?.value).toBe('Cleared');
    expect(
      buildProfileDiffEntries(
        { secondaryEmail: 'new@yahoo.com' },
        { secondaryEmail: 'old@outlook.com' }
      )[0]
    ).toMatchObject({
      key: 'secondaryEmail',
      previousValue: 'old@outlook.com',
      updatedValue: 'new@yahoo.com',
    });
  });
});

describe('HTTP registration enforcement for Gmail-only & optional secondaryEmail', () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  let restoreSnapshot: string | null = null;

  beforeAll(async () => {
    const initial = await loadDatabaseState({ bypassCache: true });
    restoreSnapshot = JSON.stringify(initial);

    await updateDatabaseState((draft) => {
      draft.users = draft.users.filter(
        (u) => u.email.toLowerCase() !== 'tariq.coop@gmail.com'
      );
      return draft;
    });

    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use('/api', apiRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (restoreSnapshot) {
      const parsed = JSON.parse(restoreSnapshot);
      await updateDatabaseState(() => parsed);
    }
  });

  const baseRegistrationBody = {
    name: 'Tariqul Islam',
    password: 'StrongPassword#2026',
    fatherName: 'Md. Karimul Islam',
    motherName: 'Fatema Begum',
    gender: 'male',
    maritalStatus: 'single',
    dateOfBirth: '1994-05-12',
    referenceMemberName: 'Founding Admin',
    mobile: '01711223344',
    occupation: 'Software Engineer',
    companyOrganization: 'Dhaka Tech Ltd',
    nid: '1994123456789',
    presentAddress: 'Dhaka, Bangladesh',
    permanentAddress: 'Rajshahi, Bangladesh',
    primaryBankInfo: {
      bankName: 'Islami Bank Bangladesh PLC',
      branchName: 'Dhanmondi',
      accountName: 'Tariqul Islam',
      accountNo: '20501234567890',
    },
    photoUrl: 'https://example.com/photo.png',
    nidFrontUrl: 'https://example.com/nid-front.png',
    nidBackUrl: 'https://example.com/nid-back.png',
    nominees: [
      {
        name: 'Ayesha Islam',
        dateOfBirth: '1998-03-10',
        gender: 'female',
        occupation: 'Teacher',
        relation: 'Sister',
        sharePercentage: 100,
        nidOrBirthReg: '1998123456789',
        identityDocType: 'nid',
        identityFrontUrl: 'https://example.com/nom-front.png',
        identityBackUrl: 'https://example.com/nom-back.png',
        mobile: '01811223344',
        address: 'Rajshahi, Bangladesh',
      },
    ],
  };

  it('rejects non-Gmail primary emails on POST /api/auth/register', async () => {
    for (const badEmail of [
      'tariq@yahoo.com',
      'tariq@outlook.com',
      'tariq@gmail.com.evil.com',
      'tariq@googlemail.com',
    ]) {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...baseRegistrationBody,
          email: badEmail,
        }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(String(data.error)).toContain('@gmail.com');
    }
  });

  it('rejects secondaryEmail matching primary Gmail or invalid syntax', async () => {
    const dupRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseRegistrationBody,
        email: 'tariq.coop@gmail.com',
        secondaryEmail: 'Tariq.Coop@GMAIL.COM',
      }),
    });
    expect(dupRes.status).toBe(400);

    const invalidSecRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseRegistrationBody,
        email: 'tariq.coop@gmail.com',
        secondaryEmail: 'not-an-email',
      }),
    });
    expect(invalidSecRes.status).toBe(400);
  });

  it('accepts @gmail.com primary email paired with an optional non-Gmail secondaryEmail', async () => {
    const okRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseRegistrationBody,
        email: 'tariq.coop@gmail.com',
        secondaryEmail: 'tariq.work@yahoo.com',
      }),
    });
    expect(okRes.status).toBe(201);
    const data = await okRes.json();
    expect(data.user.email).toBe('tariq.coop@gmail.com');
    const savedState = await loadDatabaseState({ bypassCache: true });
    const storedUser = savedState.users.find((u) => u.id === data.user.id);
    expect(storedUser?.encryptedRegistrationDetails).toBeTruthy();
    const decryptedReg = decryptSensitiveObject<UserRegistrationDetails>(
      storedUser!.encryptedRegistrationDetails!
    );
    expect(decryptedReg.secondaryEmail).toBe('tariq.work@yahoo.com');
  });
});
