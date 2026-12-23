import type {
  IdentityDocType,
  MaritalStatus,
  MemberGender,
  NomineeGender,
  StructuredBdAddress,
} from '../types/cooperative.ts';
import { formatBdAddress, isBdAddressComplete } from './bangladeshLocations.ts';
import { isValidIsoDate } from './dateInput.ts';
import { isStrictGmailAddress, validateOptionalSecondaryEmail } from './emailValidation.ts';
import { getDhakaTodayYmd } from './format.ts';
import { containsBanglaScript, isValidBanglaName } from './inputLanguage.ts';
import { evaluatePasswordStrength } from './passwordStrength.ts';
import { normalizeBdMobile } from './phoneWhitelist.ts';
import { normalizeSafeHttpUrl } from './safeUrl.ts';

export interface SignUpStep1Input {
  name: string;
  nameBn: string;
  email: string;
  primaryGmailNotice: {
    type: 'rejected_domain' | 'at_hint' | 'bangla';
    rejectedDomain?: string;
  } | null;
  secondaryEmail: string;
  mobile: string;
  password: string;
  confirmPassword: string;
  fatherName: string;
  fatherNameBn: string;
  motherName: string;
  motherNameBn: string;
  dateOfBirth: string;
  gender: '' | MemberGender;
  maritalStatus: '' | MaritalStatus;
  spouseName: string;
  spouseNameBn: string;
  nid: string;
}

export interface SignUpStep2Input {
  isBootstrapSetup: boolean;
  referenceMemberName: string;
  occupation: string;
  companyOrganization: string;
  bankName: string;
  branchName: string;
  accountName: string;
  accountNo: string;
  whatsapp: string;
  facebook: string;
  linkedin: string;
}

export interface SignUpStep3Input {
  presentAddressDetails: StructuredBdAddress;
  permanentAddressDetails: StructuredBdAddress;
}

export interface SignUpStep4Input {
  gender: '' | MemberGender;
  nidFrontUrl: string;
  nidBackUrl: string;
  photoUrl: string;
  signatureUrl: string;
  nidFrontUploading?: boolean;
  nidBackUploading?: boolean;
  photoUploading?: boolean;
  signatureUploading?: boolean;
  hasPendingSignature?: boolean;
}

export interface SignUpStep5Input {
  nominee: {
    name: string;
    nameBn: string;
    dateOfBirth: string;
    gender: '' | NomineeGender;
    occupation: string;
    relation: string;
    nidOrBirthReg: string;
    identityDocType: IdentityDocType;
    identityFrontUrl: string;
    identityBackUrl: string;
    mobile: string;
    addressDetails: StructuredBdAddress;
    photoUrl: string;
  } | null;
  agreedDigitalAgreement: boolean;
  nomineePhotoUploading?: boolean;
  nomineeIdentityUploading?: boolean;
}

export interface SignUpValidationIssue {
  field: string;
  code: string;
  params?: Record<string, string | number>;
}

export interface SignUpStepValidationResult {
  valid: boolean;
  issues: SignUpValidationIssue[];
  firstIssue: SignUpValidationIssue | null;
  fieldErrors: Record<string, SignUpValidationIssue>;
}

const LATIN_LETTER_RE = /[A-Za-z]/;

function hasMeaningfulEnglishName(value: string, minLength = 2): boolean {
  const trimmed = value.trim();
  return (
    trimmed.length >= minLength &&
    !containsBanglaScript(trimmed) &&
    LATIN_LETTER_RE.test(trimmed)
  );
}

export function isValidNidNumber(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || containsBanglaScript(trimmed)) return false;
  if (!/^[\d\s-]+$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length === 10 || digits.length === 13 || digits.length === 17;
}

export function isValidNomineeIdNumber(value: string, docType: IdentityDocType): boolean {
  const trimmed = value.trim();
  if (!trimmed || containsBanglaScript(trimmed)) return false;
  if (docType === 'nid') {
    return isValidNidNumber(trimmed);
  }
  if (!/^[A-Za-z0-9\-\s]{10,28}$/.test(trimmed)) return false;
  if (/[A-Za-z]{4,}/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 17;
}

export function isValidBankAccountNumber(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || containsBanglaScript(trimmed)) return false;
  if (!/^[A-Za-z0-9\-\s]{6,34}$/.test(trimmed)) return false;
  const alnumCount = trimmed.replace(/[^A-Za-z0-9]/g, '').length;
  return alnumCount >= 6;
}

export function isValidOptionalPhoneNumber(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (containsBanglaScript(trimmed)) return false;
  if (!/^[+\d()\-\s]{8,24}$/.test(trimmed)) return false;
  if (normalizeBdMobile(trimmed)) return true;
  const compact = trimmed.replace(/[\s\-()]/g, '');
  return /^\+?[1-9]\d{7,14}$/.test(compact);
}

export function isValidOptionalSocialUrl(
  value: string,
  expectedHostHint?: 'facebook' | 'linkedin'
): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (containsBanglaScript(trimmed) || /\s/.test(trimmed)) return false;
  const safe = normalizeSafeHttpUrl(trimmed);
  if (!safe) return false;
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase();
    if (!host.includes('.')) return false;
    if (expectedHostHint === 'facebook') {
      return host === 'fb.com' || host.endsWith('.fb.com') || host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.me';
    }
    if (expectedHostHint === 'linkedin') {
      return host === 'linkedin.com' || host.endsWith('.linkedin.com') || host === 'lnkd.in';
    }
    return true;
  } catch {
    return false;
  }
}

export function calculateAgeYears(isoDob: string, referenceDate = new Date()): number | null {
  if (!isValidIsoDate(isoDob)) return null;
  const [year, month, day] = isoDob.split('-').map(Number);
  const [refYear, refMonth, refDay] = getDhakaTodayYmd(referenceDate).split('-').map(Number);

  let age = refYear - year;
  if (refMonth < month || (refMonth === month && refDay < day)) {
    age -= 1;
  }
  return age;
}

export function isIsoDateInFuture(isoDate: string, referenceDate = new Date()): boolean {
  if (!isValidIsoDate(isoDate)) return false;
  const [year, month, day] = isoDate.split('-').map(Number);
  const [refYear, refMonth, refDay] = getDhakaTodayYmd(referenceDate).split('-').map(Number);
  if (year !== refYear) return year > refYear;
  if (month !== refMonth) return month > refMonth;
  return day > refDay;
}

function buildResult(issues: SignUpValidationIssue[]): SignUpStepValidationResult {
  const fieldErrors: Record<string, SignUpValidationIssue> = {};
  for (const issue of issues) {
    if (!fieldErrors[issue.field]) {
      fieldErrors[issue.field] = issue;
    }
  }
  return {
    valid: issues.length === 0,
    issues,
    firstIssue: issues[0] ?? null,
    fieldErrors,
  };
}

function hasBanglaInAddress(addr: StructuredBdAddress): boolean {
  return (
    containsBanglaScript(addr.careOf) ||
    containsBanglaScript(addr.villageRoadHouse) ||
    containsBanglaScript(addr.division) ||
    containsBanglaScript(addr.district) ||
    containsBanglaScript(addr.upazila) ||
    containsBanglaScript(addr.postOffice) ||
    containsBanglaScript(addr.postCode)
  );
}

export function validateSignUpStep1(
  input: SignUpStep1Input,
  referenceDate = new Date()
): SignUpStepValidationResult {
  const issues: SignUpValidationIssue[] = [];

  if (!input.name.trim()) {
    issues.push({ field: 'name', code: 'required_name' });
  } else if (containsBanglaScript(input.name)) {
    issues.push({ field: 'name', code: 'english_only', params: { fieldKey: 'fullName' } });
  } else if (!hasMeaningfulEnglishName(input.name)) {
    issues.push({ field: 'name', code: 'invalid_name_en' });
  }

  if (input.nameBn.trim() && !isValidBanglaName(input.nameBn)) {
    issues.push({ field: 'nameBn', code: 'bangla_only', params: { fieldKey: 'fullNameBn' } });
  }

  if (input.primaryGmailNotice?.type === 'rejected_domain' && input.primaryGmailNotice.rejectedDomain) {
    issues.push({
      field: 'email',
      code: 'gmail_rejected_domain',
      params: { domain: input.primaryGmailNotice.rejectedDomain },
    });
  } else if (input.primaryGmailNotice?.type === 'bangla') {
    issues.push({ field: 'email', code: 'english_only', params: { fieldKey: 'primaryGmailLabel' } });
  } else if (!isStrictGmailAddress(input.email)) {
    issues.push({ field: 'email', code: 'gmail_invalid' });
  }

  const secondaryCheck = validateOptionalSecondaryEmail(input.secondaryEmail, input.email);
  if (!secondaryCheck.valid) {
    issues.push({
      field: 'secondaryEmail',
      code:
        secondaryCheck.reason === 'same_as_primary'
          ? 'secondary_email_same'
          : secondaryCheck.reason === 'bangla'
            ? 'english_only'
            : 'secondary_email_invalid',
      params: secondaryCheck.reason === 'bangla' ? { fieldKey: 'secondaryEmailLabel' } : undefined,
    });
  }

  if (!input.mobile.trim()) {
    issues.push({ field: 'mobile', code: 'required_mobile' });
  } else if (containsBanglaScript(input.mobile)) {
    issues.push({ field: 'mobile', code: 'english_only', params: { fieldKey: 'mobile' } });
  } else if (!input.mobile.startsWith('01')) {
    issues.push({ field: 'mobile', code: 'mobile_must_01' });
  } else if (!normalizeBdMobile(input.mobile)) {
    issues.push({ field: 'mobile', code: 'mobile_invalid' });
  }

  const strength = evaluatePasswordStrength(input.password);
  if (!strength.isValid) {
    issues.push({ field: 'password', code: 'password_weak' });
  }
  if (!input.confirmPassword || input.password !== input.confirmPassword) {
    issues.push({ field: 'confirmPassword', code: 'password_mismatch' });
  }

  if (!input.fatherName.trim()) {
    issues.push({ field: 'fatherName', code: 'required_father_name' });
  } else if (containsBanglaScript(input.fatherName)) {
    issues.push({ field: 'fatherName', code: 'english_only', params: { fieldKey: 'fatherName' } });
  } else if (!hasMeaningfulEnglishName(input.fatherName)) {
    issues.push({ field: 'fatherName', code: 'invalid_father_name' });
  }

  if (input.fatherNameBn.trim() && !isValidBanglaName(input.fatherNameBn)) {
    issues.push({
      field: 'fatherNameBn',
      code: 'bangla_only',
      params: { fieldKey: 'fatherNameBn' },
    });
  }

  if (!input.motherName.trim()) {
    issues.push({ field: 'motherName', code: 'required_mother_name' });
  } else if (containsBanglaScript(input.motherName)) {
    issues.push({ field: 'motherName', code: 'english_only', params: { fieldKey: 'motherName' } });
  } else if (!hasMeaningfulEnglishName(input.motherName)) {
    issues.push({ field: 'motherName', code: 'invalid_mother_name' });
  }

  if (input.motherNameBn.trim() && !isValidBanglaName(input.motherNameBn)) {
    issues.push({
      field: 'motherNameBn',
      code: 'bangla_only',
      params: { fieldKey: 'motherNameBn' },
    });
  }

  if (!input.dateOfBirth.trim() || !isValidIsoDate(input.dateOfBirth)) {
    issues.push({ field: 'dateOfBirth', code: 'dob_invalid' });
  } else if (isIsoDateInFuture(input.dateOfBirth, referenceDate)) {
    issues.push({ field: 'dateOfBirth', code: 'dob_future' });
  } else {
    const age = calculateAgeYears(input.dateOfBirth, referenceDate);
    if (age === null || age < 18 || age > 110) {
      issues.push({ field: 'dateOfBirth', code: 'dob_age_range' });
    }
  }

  if (!input.gender) {
    issues.push({ field: 'gender', code: 'required_gender' });
  }

  if (!input.maritalStatus) {
    issues.push({ field: 'maritalStatus', code: 'required_marital_status' });
  }

  if (input.maritalStatus === 'married' && !input.spouseName.trim()) {
    issues.push({ field: 'spouseName', code: 'spouse_required' });
  } else if (input.maritalStatus && input.maritalStatus !== 'single' && input.spouseName.trim()) {
    if (containsBanglaScript(input.spouseName)) {
      issues.push({ field: 'spouseName', code: 'english_only', params: { fieldKey: 'spouseName' } });
    } else if (!hasMeaningfulEnglishName(input.spouseName)) {
      issues.push({ field: 'spouseName', code: 'invalid_spouse_name' });
    }
  }

  if (
    input.maritalStatus &&
    input.maritalStatus !== 'single' &&
    input.spouseNameBn.trim() &&
    !isValidBanglaName(input.spouseNameBn)
  ) {
    issues.push({
      field: 'spouseNameBn',
      code: 'bangla_only',
      params: { fieldKey: 'spouseNameBn' },
    });
  }

  if (!input.nid.trim()) {
    issues.push({ field: 'nid', code: 'required_nid' });
  } else if (containsBanglaScript(input.nid)) {
    issues.push({ field: 'nid', code: 'english_only', params: { fieldKey: 'nid' } });
  } else if (!isValidNidNumber(input.nid)) {
    issues.push({ field: 'nid', code: 'invalid_nid_format' });
  }

  return buildResult(issues);
}

export function validateSignUpStep2(input: SignUpStep2Input): SignUpStepValidationResult {
  const issues: SignUpValidationIssue[] = [];

  if (!input.isBootstrapSetup && !input.referenceMemberName.trim()) {
    issues.push({ field: 'referenceMemberName', code: 'required_reference' });
  } else if (input.referenceMemberName.trim() && containsBanglaScript(input.referenceMemberName)) {
    issues.push({
      field: 'referenceMemberName',
      code: 'english_only',
      params: { fieldKey: 'referenceLabel' },
    });
  } else if (!input.isBootstrapSetup && input.referenceMemberName.trim().length < 2) {
    issues.push({ field: 'referenceMemberName', code: 'required_reference' });
  }

  if (!input.occupation.trim()) {
    issues.push({ field: 'occupation', code: 'required_occupation' });
  } else if (containsBanglaScript(input.occupation)) {
    issues.push({ field: 'occupation', code: 'english_only', params: { fieldKey: 'occupation' } });
  } else if (!hasMeaningfulEnglishName(input.occupation)) {
    issues.push({ field: 'occupation', code: 'invalid_occupation' });
  }

  if (!input.companyOrganization.trim()) {
    issues.push({ field: 'companyOrganization', code: 'required_company' });
  } else if (containsBanglaScript(input.companyOrganization)) {
    issues.push({
      field: 'companyOrganization',
      code: 'english_only',
      params: { fieldKey: 'company' },
    });
  } else if (input.companyOrganization.trim().length < 2) {
    issues.push({ field: 'companyOrganization', code: 'required_company' });
  }

  if (!input.bankName.trim()) {
    issues.push({ field: 'bankName', code: 'bank_info_required' });
  } else if (containsBanglaScript(input.bankName)) {
    issues.push({ field: 'bankName', code: 'english_only', params: { fieldKey: 'bankNameLabel' } });
  }

  if (!input.branchName.trim()) {
    issues.push({ field: 'branchName', code: 'bank_info_required' });
  } else if (containsBanglaScript(input.branchName)) {
    issues.push({
      field: 'branchName',
      code: 'english_only',
      params: { fieldKey: 'branchNameLabel' },
    });
  }

  if (!input.accountName.trim()) {
    issues.push({ field: 'accountName', code: 'bank_info_required' });
  } else if (containsBanglaScript(input.accountName)) {
    issues.push({
      field: 'accountName',
      code: 'english_only',
      params: { fieldKey: 'accountNameLabel' },
    });
  } else if (!hasMeaningfulEnglishName(input.accountName)) {
    issues.push({ field: 'accountName', code: 'invalid_account_name' });
  }

  if (!input.accountNo.trim()) {
    issues.push({ field: 'accountNo', code: 'bank_info_required' });
  } else if (containsBanglaScript(input.accountNo)) {
    issues.push({
      field: 'accountNo',
      code: 'english_only',
      params: { fieldKey: 'accountNoLabel' },
    });
  } else if (!isValidBankAccountNumber(input.accountNo)) {
    issues.push({ field: 'accountNo', code: 'invalid_account_no' });
  }

  if (input.whatsapp.trim()) {
    if (containsBanglaScript(input.whatsapp)) {
      issues.push({ field: 'whatsapp', code: 'english_only', params: { fieldKey: 'whatsappLabel' } });
    } else if (!isValidOptionalPhoneNumber(input.whatsapp)) {
      issues.push({ field: 'whatsapp', code: 'invalid_whatsapp' });
    }
  }

  if (input.facebook.trim()) {
    if (containsBanglaScript(input.facebook)) {
      issues.push({ field: 'facebook', code: 'english_only', params: { fieldKey: 'facebookLabel' } });
    } else if (!isValidOptionalSocialUrl(input.facebook, 'facebook')) {
      issues.push({ field: 'facebook', code: 'invalid_facebook_url' });
    }
  }

  if (input.linkedin.trim()) {
    if (containsBanglaScript(input.linkedin)) {
      issues.push({ field: 'linkedin', code: 'english_only', params: { fieldKey: 'linkedinLabel' } });
    } else if (!isValidOptionalSocialUrl(input.linkedin, 'linkedin')) {
      issues.push({ field: 'linkedin', code: 'invalid_linkedin_url' });
    }
  }

  return buildResult(issues);
}

export function validateSignUpStep3(input: SignUpStep3Input): SignUpStepValidationResult {
  const issues: SignUpValidationIssue[] = [];

  if (hasBanglaInAddress(input.presentAddressDetails)) {
    issues.push({
      field: 'presentAddress',
      code: 'english_only',
      params: { fieldKey: 'presentAddress' },
    });
  } else if (
    !isBdAddressComplete(input.presentAddressDetails) ||
    input.presentAddressDetails.careOf.trim().length < 2 ||
    input.presentAddressDetails.villageRoadHouse.trim().length < 2 ||
    input.presentAddressDetails.postOffice.trim().length < 2
  ) {
    issues.push({ field: 'presentAddress', code: 'present_address_incomplete' });
  }

  if (hasBanglaInAddress(input.permanentAddressDetails)) {
    issues.push({
      field: 'permanentAddress',
      code: 'english_only',
      params: { fieldKey: 'permanentAddress' },
    });
  } else if (
    !isBdAddressComplete(input.permanentAddressDetails) ||
    input.permanentAddressDetails.careOf.trim().length < 2 ||
    input.permanentAddressDetails.villageRoadHouse.trim().length < 2 ||
    input.permanentAddressDetails.postOffice.trim().length < 2
  ) {
    issues.push({ field: 'permanentAddress', code: 'permanent_address_incomplete' });
  }

  return buildResult(issues);
}

export function validateSignUpStep4(input: SignUpStep4Input): SignUpStepValidationResult {
  const issues: SignUpValidationIssue[] = [];

  if (
    input.nidFrontUploading ||
    input.nidBackUploading ||
    input.photoUploading ||
    input.signatureUploading
  ) {
    issues.push({ field: 'uploads', code: 'uploads_in_progress' });
  }

  if (!input.nidFrontUrl.trim()) {
    issues.push({ field: 'nidFrontUrl', code: 'applicant_nid_front_required' });
  }
  if (!input.nidBackUrl.trim()) {
    issues.push({ field: 'nidBackUrl', code: 'applicant_nid_back_required' });
  }
  if (input.gender !== 'female' && !input.photoUrl.trim()) {
    issues.push({ field: 'photoUrl', code: 'applicant_photo_required' });
  }
  if (input.hasPendingSignature && !input.signatureUrl.trim()) {
    issues.push({ field: 'signatureUrl', code: 'signature_pending_confirm' });
  } else if (!input.signatureUrl.trim()) {
    issues.push({ field: 'signatureUrl', code: 'signature_required' });
  }

  return buildResult(issues);
}

export function validateSignUpStep5(
  input: SignUpStep5Input,
  referenceDate = new Date()
): SignUpStepValidationResult {
  const issues: SignUpValidationIssue[] = [];

  if (input.nomineePhotoUploading || input.nomineeIdentityUploading) {
    issues.push({ field: 'nomineeUploads', code: 'uploads_in_progress' });
  }

  const n = input.nominee;
  if (!n) {
    issues.push({ field: 'nomineeName', code: 'nominee_incomplete' });
    return buildResult(issues);
  }

  if (!n.name.trim()) {
    issues.push({ field: 'nomineeName', code: 'nominee_incomplete' });
  } else if (containsBanglaScript(n.name)) {
    issues.push({ field: 'nomineeName', code: 'nominee_english_only', params: { fieldKey: 'nomineeName' } });
  } else if (!hasMeaningfulEnglishName(n.name)) {
    issues.push({ field: 'nomineeName', code: 'nominee_invalid_name' });
  }

  if (n.nameBn.trim() && !isValidBanglaName(n.nameBn)) {
    issues.push({ field: 'nomineeNameBn', code: 'nominee_bangla_only', params: { fieldKey: 'nomineeNameBn' } });
  }

  if (!n.dateOfBirth.trim() || !isValidIsoDate(n.dateOfBirth)) {
    issues.push({ field: 'nomineeDateOfBirth', code: 'nominee_dob_invalid' });
  } else if (isIsoDateInFuture(n.dateOfBirth, referenceDate)) {
    issues.push({ field: 'nomineeDateOfBirth', code: 'nominee_dob_future' });
  } else {
    const age = calculateAgeYears(n.dateOfBirth, referenceDate);
    if (age === null || age < 0 || age > 115) {
      issues.push({ field: 'nomineeDateOfBirth', code: 'nominee_dob_invalid' });
    }
  }

  if (!n.gender) {
    issues.push({ field: 'nomineeGender', code: 'nominee_incomplete' });
  }

  if (!n.occupation.trim()) {
    issues.push({ field: 'nomineeOccupation', code: 'nominee_incomplete' });
  } else if (containsBanglaScript(n.occupation)) {
    issues.push({
      field: 'nomineeOccupation',
      code: 'nominee_english_only',
      params: { fieldKey: 'occupation' },
    });
  } else if (!hasMeaningfulEnglishName(n.occupation)) {
    issues.push({ field: 'nomineeOccupation', code: 'nominee_incomplete' });
  }

  if (!n.relation.trim()) {
    issues.push({ field: 'nomineeRelation', code: 'nominee_incomplete' });
  } else if (containsBanglaScript(n.relation)) {
    issues.push({
      field: 'nomineeRelation',
      code: 'nominee_english_only',
      params: { fieldKey: 'relation' },
    });
  }

  if (!n.nidOrBirthReg.trim()) {
    issues.push({ field: 'nomineeNidOrBirthReg', code: 'nominee_incomplete' });
  } else if (containsBanglaScript(n.nidOrBirthReg)) {
    issues.push({
      field: 'nomineeNidOrBirthReg',
      code: 'nominee_english_only',
      params: { fieldKey: 'nidBirthReg' },
    });
  } else if (!isValidNomineeIdNumber(n.nidOrBirthReg, n.identityDocType)) {
    issues.push({
      field: 'nomineeNidOrBirthReg',
      code: n.identityDocType === 'nid' ? 'nominee_invalid_nid' : 'nominee_invalid_birth_reg',
    });
  }

  if (n.mobile.trim()) {
    if (containsBanglaScript(n.mobile)) {
      issues.push({
        field: 'nomineeMobile',
        code: 'nominee_english_only',
        params: { fieldKey: 'nomineeMobile' },
      });
    } else if (!isValidOptionalPhoneNumber(n.mobile)) {
      issues.push({ field: 'nomineeMobile', code: 'nominee_invalid_mobile' });
    }
  }

  const formattedNomineeAddr = formatBdAddress(n.addressDetails);
  if (hasBanglaInAddress(n.addressDetails) || containsBanglaScript(formattedNomineeAddr)) {
    issues.push({
      field: 'nomineeAddress',
      code: 'nominee_english_only',
      params: { fieldKey: 'nomineeAddress' },
    });
  } else if (
    !isBdAddressComplete(n.addressDetails) ||
    n.addressDetails.careOf.trim().length < 2 ||
    n.addressDetails.villageRoadHouse.trim().length < 2 ||
    n.addressDetails.postOffice.trim().length < 2
  ) {
    issues.push({ field: 'nomineeAddress', code: 'nominee_address_incomplete' });
  }

  if (n.gender && n.gender !== 'female' && !n.photoUrl.trim()) {
    issues.push({ field: 'nomineePhotoUrl', code: 'nominee_photo_required' });
  }

  if (!n.identityFrontUrl.trim()) {
    issues.push({
      field: 'nomineeIdentityFrontUrl',
      code: 'nominee_identity_front_required',
      params: { docType: n.identityDocType },
    });
  }
  if (n.identityDocType === 'nid' && !n.identityBackUrl.trim()) {
    issues.push({ field: 'nomineeIdentityBackUrl', code: 'nominee_identity_back_required' });
  }

  if (!input.agreedDigitalAgreement) {
    issues.push({ field: 'agreedDigitalAgreement', code: 'digital_agreement_required' });
  }

  return buildResult(issues);
}
