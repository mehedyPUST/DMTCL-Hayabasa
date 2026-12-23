import { describe, expect, it } from 'vitest';
import enMessages from '../src/i18n/messages/en.json';
import bnMessages from '../src/i18n/messages/bn.json';
import {
  calculateAgeYears,
  isIsoDateInFuture,
  isValidBankAccountNumber,
  isValidNidNumber,
  isValidNomineeIdNumber,
  isValidOptionalPhoneNumber,
  isValidOptionalSocialUrl,
  validateSignUpStep1,
  validateSignUpStep2,
  validateSignUpStep3,
  validateSignUpStep4,
  validateSignUpStep5,
  type SignUpStep1Input,
  type SignUpStep2Input,
  type SignUpStep3Input,
  type SignUpStep4Input,
  type SignUpStep5Input,
} from '../src/utils/signUpValidation.ts';
import type { StructuredBdAddress } from '../src/types/cooperative.ts';

const REF_DATE = new Date('2026-06-15T00:00:00.000Z');

const validAddress: StructuredBdAddress = {
  careOf: 'Md. Karimul Islam',
  villageRoadHouse: 'House 12, Road 4, Dhanmondi',
  division: 'Dhaka',
  district: 'Dhaka',
  upazila: 'Dhanmondi',
  postOffice: 'Dhanmondi',
  postCode: '1209',
};

const baseStep1: SignUpStep1Input = {
  name: 'Tariqul Islam',
  nameBn: 'তারিকুল ইসলাম',
  email: 'tariqul.islam@gmail.com',
  primaryGmailNotice: null,
  secondaryEmail: 'tariq.work@yahoo.com',
  mobile: '01711223344',
  password: 'StrongPassword#2026',
  confirmPassword: 'StrongPassword#2026',
  fatherName: 'Md. Karimul Islam',
  fatherNameBn: 'মোঃ করিমুল ইসলাম',
  motherName: 'Fatema Begum',
  motherNameBn: 'ফাতেমা বেগম',
  dateOfBirth: '1994-05-12',
  gender: 'male',
  maritalStatus: 'single',
  spouseName: '',
  spouseNameBn: '',
  nid: '1994123456789',
};

const baseStep2: SignUpStep2Input = {
  isBootstrapSetup: false,
  referenceMemberName: 'Abdur Rahman',
  occupation: 'Software Engineer',
  companyOrganization: 'Dhaka Tech Ltd',
  bankName: 'Islami Bank Bangladesh PLC',
  branchName: 'Dhanmondi',
  accountName: 'Tariqul Islam',
  accountNo: '20501234567890',
  whatsapp: '01711223344',
  facebook: 'https://facebook.com/tariqul.islam',
  linkedin: 'https://linkedin.com/in/tariqul-islam',
};

const baseStep3: SignUpStep3Input = {
  presentAddressDetails: validAddress,
  permanentAddressDetails: validAddress,
};

const baseStep4: SignUpStep4Input = {
  gender: 'male',
  nidFrontUrl: 'https://ik.imagekit.io/demo/nid-front.jpg',
  nidBackUrl: 'https://ik.imagekit.io/demo/nid-back.jpg',
  photoUrl: 'https://ik.imagekit.io/demo/photo.jpg',
  signatureUrl: 'https://ik.imagekit.io/demo/sig.png',
  nidFrontUploading: false,
  nidBackUploading: false,
  photoUploading: false,
  signatureUploading: false,
  hasPendingSignature: false,
};

const baseStep5: SignUpStep5Input = {
  nominee: {
    name: 'Ayesha Islam',
    nameBn: 'আয়েশা ইসলাম',
    dateOfBirth: '1998-03-10',
    gender: 'female',
    occupation: 'Teacher',
    relation: 'Sister',
    nidOrBirthReg: '1998123456789',
    identityDocType: 'nid',
    identityFrontUrl: 'https://ik.imagekit.io/demo/nom-front.jpg',
    identityBackUrl: 'https://ik.imagekit.io/demo/nom-back.jpg',
    mobile: '01811223344',
    addressDetails: validAddress,
    photoUrl: '',
  },
  agreedDigitalAgreement: true,
  nomineePhotoUploading: false,
  nomineeIdentityUploading: false,
};

describe('Sign-up wizard field accuracy helpers', () => {
  it('validates 10, 13, and 17-digit Bangladesh NID numbers and rejects invalid formats', () => {
    expect(isValidNidNumber('1234567890')).toBe(true);
    expect(isValidNidNumber('1994123456789')).toBe(true);
    expect(isValidNidNumber('19942691234567890')).toBe(true);
    expect(isValidNidNumber('1234-567-890')).toBe(true);

    expect(isValidNidNumber('123456789')).toBe(false);
    expect(isValidNidNumber('123456789012')).toBe(false);
    expect(isValidNidNumber('123456789012345678')).toBe(false);
    expect(isValidNidNumber('12345ABCDE')).toBe(false);
    expect(isValidNidNumber('১২৩৪৫৬৭৮৯০')).toBe(false);
  });

  it('validates nominee ID numbers differently for NID vs Birth Registration', () => {
    expect(isValidNomineeIdNumber('1998123456789', 'nid')).toBe(true);
    expect(isValidNomineeIdNumber('12345678901', 'nid')).toBe(false);

    expect(isValidNomineeIdNumber('20082691234567890', 'birth_reg')).toBe(true);
    expect(isValidNomineeIdNumber('BD2008-12345678', 'birth_reg')).toBe(true);
    expect(isValidNomineeIdNumber('12345', 'birth_reg')).toBe(false);
  });

  it('validates bank account numbers, optional phones, and social profile URLs', () => {
    expect(isValidBankAccountNumber('2050-1234-567890')).toBe(true);
    expect(isValidBankAccountNumber('12345')).toBe(false);

    expect(isValidOptionalPhoneNumber('')).toBe(true);
    expect(isValidOptionalPhoneNumber('01751479474')).toBe(true);
    expect(isValidOptionalPhoneNumber('+8801751479474')).toBe(true);
    expect(isValidOptionalPhoneNumber('abc12345')).toBe(false);

    expect(isValidOptionalSocialUrl('', 'facebook')).toBe(true);
    expect(isValidOptionalSocialUrl('https://facebook.com/amanah.coop', 'facebook')).toBe(true);
    expect(isValidOptionalSocialUrl('https://linkedin.com/in/amanah-member', 'linkedin')).toBe(true);
    expect(isValidOptionalSocialUrl('https://evil.com/phishing', 'facebook')).toBe(false);
    expect(isValidOptionalSocialUrl('not a url', 'linkedin')).toBe(false);
  });

  it('computes age and detects future ISO dates accurately', () => {
    expect(calculateAgeYears('2008-06-15', REF_DATE)).toBe(18);
    expect(calculateAgeYears('2008-06-16', REF_DATE)).toBe(17);
    expect(isIsoDateInFuture('2026-06-16', REF_DATE)).toBe(true);
    expect(isIsoDateInFuture('2026-06-15', REF_DATE)).toBe(false);
  });
});

describe('Part-by-part wizard step validators', () => {
  it('Step 1 passes valid input and rejects under-18 DOB, future DOB, bad NID, or password mismatch', () => {
    expect(validateSignUpStep1(baseStep1, REF_DATE).valid).toBe(true);

    const under18 = validateSignUpStep1({ ...baseStep1, dateOfBirth: '2010-01-01' }, REF_DATE);
    expect(under18.valid).toBe(false);
    expect(under18.fieldErrors.dateOfBirth?.code).toBe('dob_age_range');

    const futureDob = validateSignUpStep1({ ...baseStep1, dateOfBirth: '2027-01-01' }, REF_DATE);
    expect(futureDob.valid).toBe(false);
    expect(futureDob.fieldErrors.dateOfBirth?.code).toBe('dob_future');

    const badNid = validateSignUpStep1({ ...baseStep1, nid: '12345' }, REF_DATE);
    expect(badNid.valid).toBe(false);
    expect(badNid.fieldErrors.nid?.code).toBe('invalid_nid_format');

    const marriedNoSpouse = validateSignUpStep1(
      { ...baseStep1, maritalStatus: 'married', spouseName: '' },
      REF_DATE
    );
    expect(marriedNoSpouse.valid).toBe(false);
    expect(marriedNoSpouse.fieldErrors.spouseName?.code).toBe('spouse_required');

    const mismatchPw = validateSignUpStep1(
      { ...baseStep1, confirmPassword: 'DifferentPassword#2026' },
      REF_DATE
    );
    expect(mismatchPw.valid).toBe(false);
    expect(mismatchPw.fieldErrors.confirmPassword?.code).toBe('password_mismatch');
  });

  it('Step 2 validates employment, bank account, reference, and optional social handles', () => {
    expect(validateSignUpStep2(baseStep2).valid).toBe(true);

    const noRefRegular = validateSignUpStep2({ ...baseStep2, referenceMemberName: '' });
    expect(noRefRegular.valid).toBe(false);
    expect(noRefRegular.fieldErrors.referenceMemberName?.code).toBe('required_reference');

    const noRefBootstrap = validateSignUpStep2({
      ...baseStep2,
      isBootstrapSetup: true,
      referenceMemberName: '',
    });
    expect(noRefBootstrap.valid).toBe(true);

    const badBank = validateSignUpStep2({
      ...baseStep2,
      accountNo: '123',
      facebook: 'https://wrongsite.com/user',
      linkedin: 'not-a-linkedin-url',
    });
    expect(badBank.valid).toBe(false);
    expect(badBank.fieldErrors.accountNo?.code).toBe('invalid_account_no');
    expect(badBank.fieldErrors.facebook?.code).toBe('invalid_facebook_url');
    expect(badBank.fieldErrors.linkedin?.code).toBe('invalid_linkedin_url');
  });

  it('Step 3 enforces complete Bangladesh Teletalk present & permanent addresses', () => {
    expect(validateSignUpStep3(baseStep3).valid).toBe(true);

    const incompletePresent = validateSignUpStep3({
      presentAddressDetails: { ...validAddress, postCode: '12' },
      permanentAddressDetails: validAddress,
    });
    expect(incompletePresent.valid).toBe(false);
    expect(incompletePresent.fieldErrors.presentAddress?.code).toBe('present_address_incomplete');
  });

  it('Step 4 enforces NID front/back, signature confirm state, and exempts female applicant photo', () => {
    expect(validateSignUpStep4(baseStep4).valid).toBe(true);

    const femaleNoPhoto = validateSignUpStep4({
      ...baseStep4,
      gender: 'female',
      photoUrl: '',
    });
    expect(femaleNoPhoto.valid).toBe(true);

    const pendingSig = validateSignUpStep4({
      ...baseStep4,
      signatureUrl: '',
      hasPendingSignature: true,
    });
    expect(pendingSig.valid).toBe(false);
    expect(pendingSig.fieldErrors.signatureUrl?.code).toBe('signature_pending_confirm');

    const uploadingDoc = validateSignUpStep4({
      ...baseStep4,
      nidFrontUploading: true,
    });
    expect(uploadingDoc.valid).toBe(false);
    expect(uploadingDoc.fieldErrors.uploads?.code).toBe('uploads_in_progress');
  });

  it('Step 5 enforces nominee details, NID/Birth Reg rules, female photo exemption, and digital agreement', () => {
    expect(validateSignUpStep5(baseStep5, REF_DATE).valid).toBe(true);

    const maleNomineeNoPhoto = validateSignUpStep5(
      {
        ...baseStep5,
        nominee: {
          ...baseStep5.nominee!,
          gender: 'male',
          photoUrl: '',
        },
      },
      REF_DATE
    );
    expect(maleNomineeNoPhoto.valid).toBe(false);
    expect(maleNomineeNoPhoto.fieldErrors.nomineePhotoUrl?.code).toBe('nominee_photo_required');

    const birthRegBackOptional = validateSignUpStep5(
      {
        ...baseStep5,
        nominee: {
          ...baseStep5.nominee!,
          identityDocType: 'birth_reg',
          nidOrBirthReg: '20082691234567890',
          identityBackUrl: '',
        },
      },
      REF_DATE
    );
    expect(birthRegBackOptional.valid).toBe(true);

    const missingAgreement = validateSignUpStep5(
      {
        ...baseStep5,
        agreedDigitalAgreement: false,
      },
      REF_DATE
    );
    expect(missingAgreement.valid).toBe(false);
    expect(missingAgreement.fieldErrors.agreedDigitalAgreement?.code).toBe(
      'digital_agreement_required'
    );
  });

  it('keeps Auth.signUpPage i18n keys in parity between English and Bangla dictionaries', () => {
    const enKeys = Object.keys(enMessages.Auth.signUpPage).sort();
    const bnKeys = Object.keys(bnMessages.Auth.signUpPage).sort();
    expect(bnKeys).toEqual(enKeys);
  });
});
