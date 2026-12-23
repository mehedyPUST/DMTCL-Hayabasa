'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  Globe,
  ImagePlus,
  Info,
  KeyRound,
  Landmark,
  Languages,
  Loader2,
  Mail,
  MapPin,
  Pencil,
  PenTool,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import Skeleton from 'react-loading-skeleton';
import type { AppLocale } from '../../i18n/config.ts';
import { queryKeys } from '../../lib/queryKeys.ts';
import type {
  IdentityDocType,
  MaritalStatus,
  MemberGender,
  NomineeGender,
  NomineeInfo,
  StructuredBdAddress,
  UserRegistrationDetails,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import {
  downloadMembershipApplicationPdf,
  type ApplicationFormPdfInput,
} from '../../utils/applicationFormPdf.ts';
import {
  areBdAddressesEqual,
  createEmptyBdAddress,
  formatBdAddress,
} from '../../utils/bangladeshLocations.ts';
import {
  containsBanglaScript,
  containsLatinLetters,
} from '../../utils/inputLanguage.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import { isoToDdMmYyyy } from '../../utils/dateInput.ts';
import {
  PRIMARY_GMAIL_SUFFIX,
  isStrictGmailAddress,
  parsePrimaryGmailInput,
  validateOptionalSecondaryEmail,
} from '../../utils/emailValidation.ts';
import { MAX_IDENTITY_DOC_BYTES } from '../../utils/imageOptimize.ts';
import {
  navigateWithHardFallback,
  setMobileBrowseMode,
} from '../../utils/mobileSession.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import { evaluatePasswordStrength } from '../../utils/passwordStrength.ts';
import { normalizeBdMobile } from '../../utils/phoneWhitelist.ts';
import {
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
  type SignUpStepValidationResult,
  type SignUpValidationIssue,
} from '../../utils/signUpValidation.ts';
import { ActionModal } from '../forms/ActionModal.tsx';
import { JiranLogo } from '../layout/JiranLogo.tsx';
import { useCoopSession } from '../layout/AppProviders.tsx';
import { BangladeshBankBranchFields } from '../forms/BangladeshBankBranchFields.tsx';
import { DateInput } from '../forms/DateInput.tsx';
import { IdentityDocOptimizerModal } from './IdentityDocOptimizerModal.tsx';
import { MemberAgreementPaperPreview } from '../members/MemberAgreementPaperPreview.tsx';
import { MembershipChecklistSection } from '../public/MembershipChecklistSection.tsx';
import { BangladeshAddressFields } from '../forms/BangladeshAddressFields.tsx';

const OTHER_RELATION_VALUE = '__other__';

const FEMALE_NOMINEE_RELATIONS = [
  'Wife',
  'Mother',
  'Daughter',
  'Sister',
  'Grandmother',
  'Granddaughter',
  'Aunt',
  'Niece',
  'Mother-in-Law',
  'Sister-in-Law',
  'Daughter-in-Law',
] as const;

const MALE_NOMINEE_RELATIONS = [
  'Husband',
  'Father',
  'Son',
  'Brother',
  'Grandfather',
  'Grandson',
  'Uncle',
  'Nephew',
  'Father-in-Law',
  'Brother-in-Law',
  'Son-in-Law',
] as const;

const OTHER_NOMINEE_RELATIONS = [
  'Spouse',
  'Parent',
  'Child',
  'Sibling',
  'Relative',
  'Guardian',
] as const;

function getLogicalRelationOptions(
  nomineeGender: '' | NomineeGender,
  applicantGender: '' | MemberGender
): string[] {
  if (nomineeGender === 'female') {
    return FEMALE_NOMINEE_RELATIONS.filter((r) => !(applicantGender === 'female' && r === 'Wife'));
  }
  if (nomineeGender === 'male') {
    return MALE_NOMINEE_RELATIONS.filter((r) => !(applicantGender === 'male' && r === 'Husband'));
  }
  if (nomineeGender === 'other') {
    return [...OTHER_NOMINEE_RELATIONS];
  }
  return [];
}

const ALLOWED_IDENTITY_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

function isValidIdentityImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (ALLOWED_IDENTITY_MIME_TYPES.has(mime)) return true;
  return /\.(png|jpe?g|webp)$/i.test(file.name);
}

interface NomineeDraft {
  id: string;
  name: string;
  nameBn: string;
  dateOfBirth: string;
  gender: '' | NomineeGender;
  occupation: string;
  relation: string;
  customRelation: string;
  sharePercentage: string;
  nidOrBirthReg: string;
  identityDocType: IdentityDocType;
  identityFrontUrl: string;
  identityBackUrl: string;
  identityFrontUploading: boolean;
  identityBackUploading: boolean;
  mobile: string;
  address: string;
  addressDetails: StructuredBdAddress;
  sameAsApplicantPresent: boolean;
  photoUrl: string;
  photoUploading: boolean;
}

function createEmptyNominee(sharePercentage = '100', fixedId?: string): NomineeDraft {
  return {
    id: fixedId || `nom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: '',
    nameBn: '',
    dateOfBirth: '',
    gender: '',
    occupation: '',
    relation: '',
    customRelation: '',
    sharePercentage,
    nidOrBirthReg: '',
    identityDocType: 'nid',
    identityFrontUrl: '',
    identityBackUrl: '',
    identityFrontUploading: false,
    identityBackUploading: false,
    mobile: '',
    address: '',
    addressDetails: createEmptyBdAddress(),
    sameAsApplicantPresent: false,
    photoUrl: '',
    photoUploading: false,
  };
}

export function SignUpForm() {
  const router = useRouter();
  const locale = useLocale() as AppLocale;
  const { user, authChecking, setUser } = useCoopSession();
  const t = useTranslations('Auth.signUpPage');
  const tAuth = useTranslations('Auth');
  const tCommon = useTranslations('Common');

  const referencesQuery = useQuery({
    queryKey: queryKeys.auth.references(),
    queryFn: () => api.getReferenceMembers(),
  });
  const constitutionQuery = useQuery({
    queryKey: queryKeys.public.constitution(),
    queryFn: () => api.getConstitution(),
  });

  const referenceOptions = referencesQuery.data?.members ?? [];
  const isBootstrapSetup = referencesQuery.data?.hasMembers === false;
  const constitution = constitutionQuery.data ?? null;

  // Required & optional signup fields
  const [name, setName] = useState('');
  const [nameBn, setNameBn] = useState('');
  const [gmailUsername, setGmailUsername] = useState('');
  const [primaryGmailNotice, setPrimaryGmailNotice] = useState<{
    type: 'rejected_domain' | 'at_hint' | 'bangla';
    rejectedDomain?: string;
  } | null>(null);
  const [secondaryEmail, setSecondaryEmail] = useState('');
  const email = useMemo(() => {
    const trimmed = gmailUsername.trim().toLowerCase();
    return trimmed ? `${trimmed}${PRIMARY_GMAIL_SUFFIX}` : '';
  }, [gmailUsername]);
  const secondaryEmailValidation = useMemo(
    () => validateOptionalSecondaryEmail(secondaryEmail, email),
    [secondaryEmail, email]
  );
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [fatherName, setFatherName] = useState('');
  const [fatherNameBn, setFatherNameBn] = useState('');
  const [motherName, setMotherName] = useState('');
  const [motherNameBn, setMotherNameBn] = useState('');
  const [gender, setGender] = useState<'' | MemberGender>('');
  const [maritalStatus, setMaritalStatus] = useState<'' | MaritalStatus>('');
  const [spouseName, setSpouseName] = useState('');
  const [spouseNameBn, setSpouseNameBn] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [referenceMemberName, setReferenceMemberName] = useState('');
  const [mobile, setMobile] = useState('');
  const [occupation, setOccupation] = useState('');
  const [companyOrganization, setCompanyOrganization] = useState('');
  const [nid, setNid] = useState('');

  // Teletalk-style structured Bangladesh addresses
  const [presentAddressDetails, setPresentAddressDetails] = useState<StructuredBdAddress>(() =>
    createEmptyBdAddress()
  );
  const [permanentAddressDetails, setPermanentAddressDetails] = useState<StructuredBdAddress>(() =>
    createEmptyBdAddress()
  );
  const [sameAsPresent, setSameAsPresent] = useState(false);

  // Optional Social Media fields
  const [showSocialSection, setShowSocialSection] = useState(false);
  const [whatsapp, setWhatsapp] = useState('');
  const [facebook, setFacebook] = useState('');
  const [linkedin, setLinkedin] = useState('');

  // Primary Transaction Bank Info (Required)
  const [bankName, setBankName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNo, setAccountNo] = useState('');
  const [bankResetTrigger, setBankResetTrigger] = useState(0);

  // Nominees (1 or more; share % sums to 100%)
  const [nominees, setNominees] = useState<NomineeDraft[]>(() => [
    createEmptyNominee('100', 'nom-initial-1'),
  ]);

  // ImageKit.io uploaded photo, NID front/back, & 300x80 signature URLs + Digital Membership Agreement consent
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoUploading, setPhotoUploading] = useState(false);
  const [nidFrontUrl, setNidFrontUrl] = useState('');
  const [nidFrontUploading, setNidFrontUploading] = useState(false);
  const [nidBackUrl, setNidBackUrl] = useState('');
  const [nidBackUploading, setNidBackUploading] = useState(false);
  const [signatureUrl, setSignatureUrl] = useState('');
  const [signatureUploading, setSignatureUploading] = useState(false);
  const [pendingSignature, setPendingSignature] = useState<{
    file: File;
    previewUrl: string;
    width: number;
    height: number;
  } | null>(null);
  const [agreedDigitalAgreement, setAgreedDigitalAgreement] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewMode, setReviewMode] = useState(false);
  const [editingFromReview, setEditingFromReview] = useState(false);
  const [editReturnPart, setEditReturnPart] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [reviewTab, setReviewTab] = useState<'summary' | 'paper'>('summary');
  const [stepAttempted, setStepAttempted] = useState<Record<number, boolean>>({});
  const [finalWarningConfirmed, setFinalWarningConfirmed] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [previewDraft, setPreviewDraft] = useState<{
    applicantName: string;
    email: string;
    fundName: string;
    registrationDetails: UserRegistrationDetails;
    payload: Parameters<typeof api.register>[0];
  } | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [successModalOpen, setSuccessModalOpen] = useState(false);
  const [bootstrapActivated, setBootstrapActivated] = useState(false);
  const [preApprovedSubmitted, setPreApprovedSubmitted] = useState(false);
  const [portalMounted, setPortalMounted] = useState(false);
  const [activationChallenge, setActivationChallenge] = useState<{
    activationToken: string;
    applicantName: string;
    email: string;
    fundName: string;
    emailSent: boolean;
    emailReason?: string;
  } | null>(null);
  const [activationModalOpen, setActivationModalOpen] = useState(false);
  const [activationMemberId, setActivationMemberId] = useState('');
  const [activationOtp, setActivationOtp] = useState('');
  const [activationAgreed, setActivationAgreed] = useState(false);
  const [activationError, setActivationError] = useState<string | null>(null);
  const [activating, setActivating] = useState(false);
  const [activationConfirmed, setActivationConfirmed] = useState<{
    name: string;
    email: string;
    memberCode: string;
    fundName: string;
    confirmationEmailSent: boolean;
  } | null>(null);
  const activationModalTokenRef = useRef<symbol | null>(null);
  if (!activationModalTokenRef.current) {
    activationModalTokenRef.current = Symbol('SignUpActivationModal');
  }
  const [mobileCheckLoading, setMobileCheckLoading] = useState(false);
  const [mobileCheckState, setMobileCheckState] = useState<{
    status: 'listed' | 'not_listed' | 'already_registered' | 'must_start_01' | 'invalid' | 'error';
    normalizedMobile?: string | null;
    errorMessage?: string;
  } | null>(null);
  const mobileCheckSeqRef = useRef(0);
  const [submittedApplication, setSubmittedApplication] =
    useState<ApplicationFormPdfInput | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pendingIdentityDocOptimize, setPendingIdentityDocOptimize] = useState<{
    file: File;
    documentLabel: string;
    onApply: (optimizedFile: File) => Promise<void>;
  } | null>(null);
  const redirectingRef = useRef(false);
  const redirectCleanupRef = useRef<(() => void) | null>(null);
  const topCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setPortalMounted(true);
    return () => {
      redirectCleanupRef.current?.();
      redirectCleanupRef.current = null;
    };
  }, []);

  useBodyScrollLock(activationModalOpen);

  const handleCloseActivationModal = useCallback(() => {
    if (activating) return;
    setActivationModalOpen(false);
    if (activationConfirmed) {
      redirectingRef.current = true;
      redirectCleanupRef.current?.();
      redirectCleanupRef.current = navigateWithHardFallback(router, '/dashboard');
    }
  }, [activating, activationConfirmed, router]);

  useEffect(() => {
    if (!activationModalOpen || typeof window === 'undefined' || !activationModalTokenRef.current) {
      return;
    }
    const token = activationModalTokenRef.current;
    const unregister = registerTopModal(token);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token)) {
        e.preventDefault();
        e.stopPropagation();
        handleCloseActivationModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [activationModalOpen, handleCloseActivationModal]);

  const effectivePermanentAddressDetails = useMemo(
    () => (sameAsPresent ? presentAddressDetails : permanentAddressDetails),
    [sameAsPresent, presentAddressDetails, permanentAddressDetails]
  );

  const presentAddress = useMemo(
    () => formatBdAddress(presentAddressDetails),
    [presentAddressDetails]
  );
  const nomineePresentAddressDetails = useMemo<StructuredBdAddress>(
    () => ({
      ...presentAddressDetails,
      careOf: name.trim(),
    }),
    [presentAddressDetails, name]
  );
  const nomineePresentAddress = useMemo(
    () => formatBdAddress(nomineePresentAddressDetails),
    [nomineePresentAddressDetails]
  );
  const permanentAddress = useMemo(
    () => formatBdAddress(effectivePermanentAddressDetails),
    [effectivePermanentAddressDetails]
  );

  const passwordStrength = useMemo(() => evaluatePasswordStrength(password), [password]);
  const passwordsMatch = Boolean(confirmPassword) && password === confirmPassword;
  const passwordsMismatch = Boolean(confirmPassword) && password !== confirmPassword;

  const primaryNomineeDraft = nominees[0];
  const resolvedPrimaryNomineeRelation = primaryNomineeDraft
    ? primaryNomineeDraft.relation === OTHER_RELATION_VALUE
      ? primaryNomineeDraft.customRelation.trim()
      : primaryNomineeDraft.relation.trim()
    : '';
  const resolvedPrimaryNomineeAddressDetails = primaryNomineeDraft
    ? primaryNomineeDraft.sameAsApplicantPresent
      ? nomineePresentAddressDetails
      : primaryNomineeDraft.addressDetails
    : createEmptyBdAddress();

  const step1Validation = useMemo(
    () =>
      validateSignUpStep1({
        name,
        nameBn,
        email,
        primaryGmailNotice,
        secondaryEmail,
        mobile,
        password,
        confirmPassword,
        fatherName,
        fatherNameBn,
        motherName,
        motherNameBn,
        dateOfBirth,
        gender,
        maritalStatus,
        spouseName,
        spouseNameBn,
        nid,
      }),
    [
      name,
      nameBn,
      email,
      primaryGmailNotice,
      secondaryEmail,
      mobile,
      password,
      confirmPassword,
      fatherName,
      fatherNameBn,
      motherName,
      motherNameBn,
      dateOfBirth,
      gender,
      maritalStatus,
      spouseName,
      spouseNameBn,
      nid,
    ]
  );

  const step2Validation = useMemo(
    () =>
      validateSignUpStep2({
        isBootstrapSetup,
        referenceMemberName,
        occupation,
        companyOrganization,
        bankName,
        branchName,
        accountName,
        accountNo,
        whatsapp,
        facebook,
        linkedin,
      }),
    [
      isBootstrapSetup,
      referenceMemberName,
      occupation,
      companyOrganization,
      bankName,
      branchName,
      accountName,
      accountNo,
      whatsapp,
      facebook,
      linkedin,
    ]
  );

  const step3Validation = useMemo(
    () =>
      validateSignUpStep3({
        presentAddressDetails,
        permanentAddressDetails: effectivePermanentAddressDetails,
      }),
    [presentAddressDetails, effectivePermanentAddressDetails]
  );

  const step4Validation = useMemo(
    () =>
      validateSignUpStep4({
        gender,
        nidFrontUrl,
        nidBackUrl,
        photoUrl,
        signatureUrl,
        nidFrontUploading,
        nidBackUploading,
        photoUploading,
        signatureUploading,
        hasPendingSignature: Boolean(pendingSignature),
      }),
    [
      gender,
      nidFrontUrl,
      nidBackUrl,
      photoUrl,
      signatureUrl,
      nidFrontUploading,
      nidBackUploading,
      photoUploading,
      signatureUploading,
      pendingSignature,
    ]
  );

  const step5Validation = useMemo(
    () =>
      validateSignUpStep5({
        nominee: primaryNomineeDraft
          ? {
              name: primaryNomineeDraft.name,
              nameBn: primaryNomineeDraft.nameBn,
              dateOfBirth: primaryNomineeDraft.dateOfBirth,
              gender: primaryNomineeDraft.gender,
              occupation: primaryNomineeDraft.occupation,
              relation: resolvedPrimaryNomineeRelation,
              nidOrBirthReg: primaryNomineeDraft.nidOrBirthReg,
              identityDocType: primaryNomineeDraft.identityDocType,
              identityFrontUrl: primaryNomineeDraft.identityFrontUrl,
              identityBackUrl: primaryNomineeDraft.identityBackUrl,
              mobile: primaryNomineeDraft.mobile,
              addressDetails: resolvedPrimaryNomineeAddressDetails,
              photoUrl: primaryNomineeDraft.photoUrl,
            }
          : null,
        agreedDigitalAgreement,
        nomineePhotoUploading: nominees.some((n) => n.photoUploading),
        nomineeIdentityUploading: nominees.some(
          (n) => n.identityFrontUploading || n.identityBackUploading
        ),
      }),
    [
      primaryNomineeDraft,
      resolvedPrimaryNomineeRelation,
      resolvedPrimaryNomineeAddressDetails,
      agreedDigitalAgreement,
      nominees,
    ]
  );

  const referenceFieldIssue = step2Validation.fieldErrors.referenceMemberName ?? null;
  const section2CardIssues = step2Validation.issues.filter(
    (issue) => issue.field !== 'referenceMemberName'
  );
  const section2CardReady = section2CardIssues.length === 0;
  const section1Ready = step1Validation.valid;
  const section3Ready = step3Validation.valid;
  const section4Ready = step4Validation.valid;
  const section5Ready = step5Validation.valid;

  const completedStepsCount = [
    section1Ready,
    section2CardReady,
    section3Ready,
    section4Ready,
    section5Ready && !referenceFieldIssue,
  ].filter(Boolean).length;

  useEffect(() => {
    if (
      !authChecking &&
      user &&
      !successModalOpen &&
      !activationModalOpen &&
      !redirectingRef.current
    ) {
      redirectingRef.current = true;
      setMobileBrowseMode(false);
      return navigateWithHardFallback(router, '/');
    }
    return undefined;
  }, [authChecking, user, router, successModalOpen, activationModalOpen]);

  useEffect(() => {
    return () => {
      if (pendingSignature?.previewUrl) {
        URL.revokeObjectURL(pendingSignature.previewUrl);
      }
    };
  }, [pendingSignature?.previewUrl]);

  useEffect(() => {
    setNominees((prev) => {
      const hasSynced = prev.some(
        (n) =>
          n.sameAsApplicantPresent &&
          (n.address !== nomineePresentAddress ||
            !areBdAddressesEqual(n.addressDetails, nomineePresentAddressDetails))
      );
      if (!hasSynced) return prev;
      return prev.map((n) =>
        n.sameAsApplicantPresent
          ? {
              ...n,
              address: nomineePresentAddress,
              addressDetails: { ...nomineePresentAddressDetails },
            }
          : n
      );
    });
  }, [nomineePresentAddress, nomineePresentAddressDetails]);

  const anyNomineePhotoUploading = nominees.some((n) => n.photoUploading);
  const anyNomineeIdentityUploading = nominees.some(
    (n) => n.identityFrontUploading || n.identityBackUploading
  );

  function updateNomineeField<K extends keyof NomineeDraft>(
    index: number,
    field: K,
    value: NomineeDraft[K]
  ) {
    setNominees((prev) =>
      prev.map((item, i) => {
        if (i !== index) return item;
        const next: NomineeDraft = { ...item, [field]: value };
        if (field === 'gender') {
          const nextGender = value as '' | NomineeGender;
          if (nextGender === 'female') {
            next.photoUrl = '';
          }
          const allowed = getLogicalRelationOptions(nextGender, gender);
          if (
            next.relation &&
            next.relation !== OTHER_RELATION_VALUE &&
            !allowed.includes(next.relation)
          ) {
            next.relation = '';
            next.customRelation = '';
          }
        }
        if (field === 'relation' && value !== OTHER_RELATION_VALUE) {
          next.customRelation = '';
        }
        return next;
      })
    );
  }

  function handleApplicantGenderChange(nextGender: '' | MemberGender) {
    setGender(nextGender);
    if (nextGender === 'female') {
      setPhotoUrl('');
    }
    setNominees((prev) =>
      prev.map((item) => {
        if (!item.gender || !item.relation || item.relation === OTHER_RELATION_VALUE) {
          return item;
        }
        const allowed = getLogicalRelationOptions(item.gender, nextGender);
        return allowed.includes(item.relation) ? item : { ...item, relation: '' };
      })
    );
  }

  async function handlePhotoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError(t('errInvalidImage'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError(t('errFileTooLarge'));
      return;
    }

    setError(null);
    setPhotoUploading(true);

    try {
      const applicantFolderOwner =
        [name.trim(), email.trim(), mobile.trim()].find((v) => /[a-zA-Z0-9]/.test(v)) || 'applicant';
      const res = await api.uploadFile(file, {
        name: file.name,
        category: 'member-kyc-photo',
        subject: name.trim() || email.trim() || 'applicant',
        folderOwner: applicantFolderOwner,
      });
      setPhotoUrl(res.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errUploadFailed'));
    } finally {
      setPhotoUploading(false);
    }
  }

  async function uploadSignatureFile(file: File) {
    setSignatureUploading(true);
    setError(null);
    try {
      const applicantFolderOwner =
        [name.trim(), email.trim(), mobile.trim()].find((v) => /[a-zA-Z0-9]/.test(v)) || 'applicant';
      const res = await api.uploadFile(file, {
        name: file.name,
        category: 'member-signature',
        subject: name.trim() || email.trim() || 'applicant',
        folderOwner: applicantFolderOwner,
      });
      setSignatureUrl(res.url);
      setPendingSignature(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errSignatureUploadFailed'));
    } finally {
      setSignatureUploading(false);
    }
  }

  function handleSignatureSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setError(t('errInvalidSignature'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError(t('errSignatureSize'));
      return;
    }

    setError(null);
    const previewUrl = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      const width = img.naturalWidth;
      const height = img.naturalHeight;
      if (width === 300 && height === 80) {
        URL.revokeObjectURL(previewUrl);
        void uploadSignatureFile(file);
      } else {
        setPendingSignature({ file, previewUrl, width, height });
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(previewUrl);
      setError(t('errInvalidSignature'));
    };
    img.src = previewUrl;
  }

  async function handleAutoResizeSignature() {
    if (!pendingSignature) return;
    setSignatureUploading(true);
    setError(null);

    try {
      const resizedFile = await new Promise<File>((resolve, reject) => {
        const img = new window.Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = 300;
          canvas.height = 80;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Canvas context unavailable'));
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, 300, 80);

          // Fit image cleanly inside 300x80 with slight padding while preserving aspect ratio
          const padX = 6;
          const padY = 4;
          const availW = 300 - padX * 2;
          const availH = 80 - padY * 2;
          const scale = Math.min(availW / img.naturalWidth, availH / img.naturalHeight);
          const drawW = Math.round(img.naturalWidth * scale);
          const drawH = Math.round(img.naturalHeight * scale);
          const dx = Math.round((300 - drawW) / 2);
          const dy = Math.round((80 - drawH) / 2);

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, dx, dy, drawW, drawH);

          canvas.toBlob((blob) => {
            if (!blob) {
              reject(new Error('Failed to generate 300×80 signature image.'));
              return;
            }
            resolve(new File([blob], 'signature-300x80.png', { type: 'image/png' }));
          }, 'image/png');
        };
        img.onerror = () => reject(new Error('Failed to load signature preview.'));
        img.src = pendingSignature.previewUrl;
      });

      await uploadSignatureFile(resizedFile);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errSignatureUploadFailed'));
      setSignatureUploading(false);
    }
  }

  async function handleNomineePhotoUpload(index: number, e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError(t('errNomineeImage'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError(t('errNomineeSize'));
      return;
    }

    setError(null);
    setNominees((prev) =>
      prev.map((item, i) => (i === index ? { ...item, photoUploading: true } : item))
    );

    try {
      const nomineeName = nominees[index]?.name.trim();
      const applicantFolderOwner =
        [name.trim(), email.trim(), mobile.trim()].find((v) => /[a-zA-Z0-9]/.test(v)) || 'applicant';
      const res = await api.uploadFile(file, {
        name: file.name,
        category: 'nominee-kyc-photo',
        subject: nomineeName || name.trim() || `nominee-${index + 1}`,
        folderOwner: applicantFolderOwner,
      });
      setNominees((prev) =>
        prev.map((item, i) =>
          i === index ? { ...item, photoUrl: res.url, photoUploading: false } : item
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errNomineeUploadFailed'));
      setNominees((prev) =>
        prev.map((item, i) => (i === index ? { ...item, photoUploading: false } : item))
      );
    }
  }

  async function uploadApplicantNidFile(
    side: 'front' | 'back',
    file: File,
    rethrowOnError = false
  ) {
    setError(null);
    if (side === 'front') {
      setNidFrontUploading(true);
    } else {
      setNidBackUploading(true);
    }

    try {
      const applicantFolderOwner =
        [name.trim(), email.trim(), mobile.trim()].find((v) => /[a-zA-Z0-9]/.test(v)) || 'applicant';
      const res = await api.uploadFile(file, {
        name: file.name,
        category: side === 'front' ? 'member-nid-front' : 'member-nid-back',
        subject: name.trim() || email.trim() || 'applicant',
        folderOwner: applicantFolderOwner,
      });
      if (side === 'front') {
        setNidFrontUrl(res.url);
      } else {
        setNidBackUrl(res.url);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('errUploadFailed');
      setError(msg);
      if (rethrowOnError) {
        throw new Error(msg);
      }
    } finally {
      if (side === 'front') {
        setNidFrontUploading(false);
      } else {
        setNidBackUploading(false);
      }
    }
  }

  async function handleApplicantNidUpload(
    side: 'front' | 'back',
    e: ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!isValidIdentityImageFile(file)) {
      setError(t('errIdentityImageType'));
      return;
    }
    if (file.size > MAX_IDENTITY_DOC_BYTES) {
      setError(null);
      setPendingIdentityDocOptimize({
        file,
        documentLabel: side === 'front' ? t('nidFrontLabel') : t('nidBackLabel'),
        onApply: async (optimizedFile) => {
          await uploadApplicantNidFile(side, optimizedFile, true);
          setPendingIdentityDocOptimize(null);
        },
      });
      return;
    }

    await uploadApplicantNidFile(side, file);
  }

  async function uploadNomineeIdentityFile(
    index: number,
    side: 'front' | 'back',
    file: File,
    rethrowOnError = false
  ) {
    setError(null);
    const uploadingField =
      side === 'front' ? 'identityFrontUploading' : 'identityBackUploading';
    const urlField = side === 'front' ? 'identityFrontUrl' : 'identityBackUrl';

    setNominees((prev) =>
      prev.map((item, i) => (i === index ? { ...item, [uploadingField]: true } : item))
    );

    try {
      const nomineeName = nominees[index]?.name.trim();
      const applicantFolderOwner =
        [name.trim(), email.trim(), mobile.trim()].find((v) => /[a-zA-Z0-9]/.test(v)) || 'applicant';
      const res = await api.uploadFile(file, {
        name: file.name,
        category: side === 'front' ? 'nominee-identity-front' : 'nominee-identity-back',
        subject: nomineeName || name.trim() || `nominee-${index + 1}`,
        folderOwner: applicantFolderOwner,
      });
      setNominees((prev) =>
        prev.map((item, i) =>
          i === index ? { ...item, [urlField]: res.url, [uploadingField]: false } : item
        )
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('errUploadFailed');
      setError(msg);
      setNominees((prev) =>
        prev.map((item, i) => (i === index ? { ...item, [uploadingField]: false } : item))
      );
      if (rethrowOnError) {
        throw new Error(msg);
      }
    }
  }

  async function handleNomineeIdentityUpload(
    index: number,
    side: 'front' | 'back',
    e: ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!isValidIdentityImageFile(file)) {
      setError(t('errIdentityImageType'));
      return;
    }
    if (file.size > MAX_IDENTITY_DOC_BYTES) {
      setError(null);
      const isBirthReg = nominees[index]?.identityDocType === 'birth_reg';
      const docLabel = isBirthReg
        ? side === 'front'
          ? t('birthRegFrontLabel')
          : t('birthRegBackLabel')
        : side === 'front'
          ? t('nomineeIdentityFrontLabel')
          : t('nomineeIdentityBackLabel');
      setPendingIdentityDocOptimize({
        file,
        documentLabel: docLabel,
        onApply: async (optimizedFile) => {
          await uploadNomineeIdentityFile(index, side, optimizedFile, true);
          setPendingIdentityDocOptimize(null);
        },
      });
      return;
    }

    await uploadNomineeIdentityFile(index, side, file);
  }

  function handlePrimaryGmailChange(rawValue: string) {
    const parsed = parsePrimaryGmailInput(rawValue);
    if (parsed.hasBangla) {
      setPrimaryGmailNotice({ type: 'bangla' });
      setGmailUsername(parsed.localPart);
      return;
    }
    if (parsed.rejectedDomain) {
      setPrimaryGmailNotice({
        type: 'rejected_domain',
        rejectedDomain: parsed.rejectedDomain,
      });
      setGmailUsername(parsed.localPart);
      return;
    }
    if (parsed.typedAtSymbolOnly) {
      setPrimaryGmailNotice({ type: 'at_hint' });
      setGmailUsername(parsed.localPart);
      return;
    }
    setPrimaryGmailNotice(null);
    setGmailUsername(parsed.localPart);
  }

  function handleMobileInputChange(rawValue: string) {
    let digits = rawValue.replace(/\D/g, '');
    // Normalize pasted numbers containing country prefix (+880 / 880 / 00880)
    if (digits.startsWith('008801') && digits.length >= 15) {
      digits = digits.slice(4);
    } else if (digits.startsWith('8801') && digits.length >= 13) {
      digits = digits.slice(2);
    }
    setMobile(digits.slice(0, 11));
  }

  useEffect(() => {
    mobileCheckSeqRef.current += 1;
    const seq = mobileCheckSeqRef.current;

    if (!mobile) {
      setMobileCheckLoading(false);
      setMobileCheckState(null);
      return;
    }

    const startsWrong =
      (mobile.length === 1 && mobile !== '0') ||
      (mobile.length >= 2 && !mobile.startsWith('01'));

    if (startsWrong) {
      setMobileCheckLoading(false);
      setMobileCheckState({ status: 'must_start_01' });
      return;
    }

    if (mobile.length < 11) {
      setMobileCheckLoading(false);
      setMobileCheckState(null);
      return;
    }

    const normalized = normalizeBdMobile(mobile);
    if (!normalized) {
      setMobileCheckLoading(false);
      setMobileCheckState({ status: 'invalid' });
      return;
    }

    setMobileCheckLoading(true);
    setMobileCheckState(null);

    void api
      .checkPreApprovedMobile(normalized)
      .then((res) => {
        if (mobileCheckSeqRef.current !== seq) return;
        if (!res.validFormat) {
          setMobileCheckState({ status: 'invalid' });
          return;
        }
        if (res.alreadyRegistered) {
          setMobileCheckState({
            status: 'already_registered',
            normalizedMobile: res.normalizedMobile,
          });
          return;
        }
        setMobileCheckState({
          status: res.listed ? 'listed' : 'not_listed',
          normalizedMobile: res.normalizedMobile,
        });
      })
      .catch((err) => {
        if (mobileCheckSeqRef.current !== seq) return;
        setMobileCheckState({
          status: 'error',
          errorMessage: err instanceof Error ? err.message : undefined,
        });
      })
      .finally(() => {
        if (mobileCheckSeqRef.current === seq) {
          setMobileCheckLoading(false);
        }
      });
  }, [mobile]);

  function translateValidationIssue(issue: SignUpValidationIssue | null): string {
    if (!issue) return t('errSubmitFailed');
    const prefix = t('primaryNominee');
    const docTypeLabel =
      issue.params?.docType === 'birth_reg' ? t('docTypeBirthReg') : t('docTypeNid');
    switch (issue.code) {
      case 'english_only':
        return t('errEnglishOnlyField', {
          field: t((issue.params?.fieldKey as string) || 'fullName'),
        });
      case 'bangla_only':
        return t('errBanglaNameField', {
          field: t((issue.params?.fieldKey as string) || 'fullNameBn'),
        });
      case 'required_name':
        return t('errRequiredName');
      case 'invalid_name_en':
        return t('errInvalidNameEn');
      case 'gmail_rejected_domain':
        return t('errPrimaryGmailOnly', {
          domain: String(issue.params?.domain || ''),
        });
      case 'gmail_invalid':
        return t('errPrimaryGmailInvalid');
      case 'secondary_email_same':
        return t('errSecondaryEmailSameAsPrimary');
      case 'secondary_email_invalid':
        return t('errSecondaryEmailInvalid');
      case 'required_mobile':
        return t('errRequiredMobile');
      case 'mobile_must_01':
        return t('mobileMustStartWith01');
      case 'mobile_invalid':
        return t('mobileInvalidFormat');
      case 'password_weak':
        return t('errPasswordLength');
      case 'password_mismatch':
        return t('errPasswordMismatch');
      case 'required_father_name':
        return t('errRequiredFatherName');
      case 'invalid_father_name':
        return t('errInvalidFatherName');
      case 'required_mother_name':
        return t('errRequiredMotherName');
      case 'invalid_mother_name':
        return t('errInvalidMotherName');
      case 'dob_invalid':
        return t('errDobInvalid');
      case 'dob_future':
        return t('errDobFuture');
      case 'dob_age_range':
        return t('errDobAgeRange');
      case 'required_gender':
        return t('errRequiredGender');
      case 'required_marital_status':
        return t('errRequiredMaritalStatus');
      case 'spouse_required':
        return t('errSpouseRequired');
      case 'invalid_spouse_name':
        return t('errInvalidSpouseName');
      case 'required_nid':
        return t('errRequiredNid');
      case 'invalid_nid_format':
        return t('errInvalidNidFormat');
      case 'required_reference':
        return t('errRequiredReference');
      case 'required_occupation':
        return t('errRequiredOccupation');
      case 'invalid_occupation':
        return t('errInvalidOccupation');
      case 'required_company':
        return t('errRequiredCompany');
      case 'bank_info_required':
        return t('errBankInfoRequired');
      case 'invalid_account_name':
        return t('errInvalidAccountName');
      case 'invalid_account_no':
        return t('errInvalidAccountNo');
      case 'invalid_whatsapp':
        return t('errInvalidWhatsapp');
      case 'invalid_facebook_url':
        return t('errInvalidFacebookUrl');
      case 'invalid_linkedin_url':
        return t('errInvalidLinkedinUrl');
      case 'present_address_incomplete':
        return t('errPresentAddressIncomplete');
      case 'permanent_address_incomplete':
        return t('errPermanentAddressIncomplete');
      case 'uploads_in_progress':
        return t('errUploadsInProgress');
      case 'applicant_nid_front_required':
        return t('errApplicantNidFrontRequired');
      case 'applicant_nid_back_required':
        return t('errApplicantNidBackRequired');
      case 'applicant_photo_required':
        return t('errPhotoRequired');
      case 'signature_pending_confirm':
        return t('errSignaturePendingConfirm');
      case 'signature_required':
        return t('errSignatureRequired');
      case 'nominee_incomplete':
        return t('errNomineeIncomplete', { prefix });
      case 'nominee_english_only':
        return t('errEnglishOnlyField', {
          field: `${prefix} · ${t((issue.params?.fieldKey as string) || 'nomineeName')}`,
        });
      case 'nominee_bangla_only':
        return t('errBanglaNameField', {
          field: `${prefix} · ${t((issue.params?.fieldKey as string) || 'nomineeNameBn')}`,
        });
      case 'nominee_invalid_name':
        return t('errNomineeInvalidName', { prefix });
      case 'nominee_dob_invalid':
        return t('errNomineeDobInvalid', { prefix });
      case 'nominee_dob_future':
        return t('errNomineeDobFuture', { prefix });
      case 'nominee_invalid_nid':
        return t('errNomineeInvalidNid', { prefix });
      case 'nominee_invalid_birth_reg':
        return t('errNomineeInvalidBirthReg', { prefix });
      case 'nominee_invalid_mobile':
        return t('errNomineeInvalidMobile', { prefix });
      case 'nominee_address_incomplete':
        return t('errNomineeAddressIncomplete', { prefix });
      case 'nominee_photo_required':
        return t('errNomineePhotoRequired', { prefix });
      case 'nominee_identity_front_required':
        return t('errNomineeIdentityFrontRequired', { prefix, docType: docTypeLabel });
      case 'nominee_identity_back_required':
        return t('errNomineeIdentityBackRequired', { prefix });
      case 'digital_agreement_required':
        return t('errDigitalAgreementRequired');
      default:
        return t('errSubmitFailed');
    }
  }

  function getStepValidation(step: 1 | 2 | 3 | 4 | 5): SignUpStepValidationResult {
    switch (step) {
      case 1:
        return step1Validation;
      case 2:
        return step2Validation;
      case 3:
        return step3Validation;
      case 4:
        return step4Validation;
      case 5:
        return step5Validation;
    }
  }

  function getActiveStepFieldError(step: 1 | 2 | 3 | 4 | 5, field: string): string | null {
    if (!stepAttempted[step]) return null;
    const issue = getStepValidation(step).fieldErrors[field];
    return issue ? translateValidationIssue(issue) : null;
  }

  const totalRemainingIssues =
    step1Validation.issues.length +
    step2Validation.issues.length +
    step3Validation.issues.length +
    step4Validation.issues.length +
    step5Validation.issues.length;

  function validateAndPrepareSubmission(options?: {
    scrollToFirstError?: boolean;
  }) {
    setError(null);
    setReviewError(null);
    setSuccessMessage(null);

    const stepsToCheck: Array<1 | 2 | 3 | 4 | 5> = [1, 2, 3, 4, 5];
    const invalidTargets: Array<{
      target: 1 | 2 | 3 | 4 | 5 | 6 | 'reference';
      issue: SignUpValidationIssue;
    }> = [];

    for (const stepNum of stepsToCheck) {
      const validation = getStepValidation(stepNum);
      if (validation.valid) continue;
      if (stepNum === 2) {
        const nonRefIssue = validation.issues.find((i) => i.field !== 'referenceMemberName');
        if (nonRefIssue) {
          invalidTargets.push({ target: 2, issue: nonRefIssue });
        }
        continue;
      }
      if (stepNum === 5) {
        const nonAgreementIssue = validation.issues.find(
          (i) => i.field !== 'agreedDigitalAgreement'
        );
        if (nonAgreementIssue) {
          invalidTargets.push({ target: 5, issue: nonAgreementIssue });
        }
        continue;
      }
      if (validation.firstIssue) {
        invalidTargets.push({ target: stepNum, issue: validation.firstIssue });
      }
    }

    if (referenceFieldIssue) {
      invalidTargets.push({ target: 'reference', issue: referenceFieldIssue });
    }
    const agreementFieldIssue = step5Validation.fieldErrors.agreedDigitalAgreement ?? null;
    if (agreementFieldIssue) {
      invalidTargets.push({ target: 6, issue: agreementFieldIssue });
    }

    if (invalidTargets.length > 0) {
      setStepAttempted({ 1: true, 2: true, 3: true, 4: true, 5: true });
      setReviewMode(false);
      const firstInvalid = invalidTargets[0];
      setError(translateValidationIssue(firstInvalid.issue));
      if (options?.scrollToFirstError) {
        scrollToSection(firstInvalid.target);
      }
      return null;
    }

    if (mobileCheckState?.status === 'already_registered') {
      setStepAttempted((prev) => ({ ...prev, 1: true }));
      setReviewMode(false);
      setError(t('errMobileAlreadyRegistered'));
      if (options?.scrollToFirstError) {
        scrollToSection(1);
      }
      return null;
    }

    const preparedNominees: NomineeInfo[] = [];
    if (primaryNomineeDraft) {
      const n = primaryNomineeDraft;
      const resolvedAddressDetails = n.sameAsApplicantPresent
        ? nomineePresentAddressDetails
        : n.addressDetails;
      const resolvedAddress = formatBdAddress(resolvedAddressDetails);
      preparedNominees.push({
        name: n.name.trim(),
        nameBn: n.nameBn.trim() || undefined,
        dateOfBirth: n.dateOfBirth.trim(),
        gender: n.gender as NomineeGender,
        occupation: n.occupation.trim(),
        relation: resolvedPrimaryNomineeRelation,
        sharePercentage: 100,
        nidOrBirthReg: n.nidOrBirthReg.trim(),
        identityDocType: n.identityDocType,
        identityFrontUrl: n.identityFrontUrl,
        identityBackUrl: n.identityBackUrl || undefined,
        mobile: n.mobile.trim() || undefined,
        address: resolvedAddress,
        addressDetails: { ...resolvedAddressDetails },
        photoUrl: n.gender === 'female' ? undefined : n.photoUrl || undefined,
      });
    }

    const cleanedSocial = {
      whatsapp: whatsapp.trim() || undefined,
      facebook: facebook.trim() || undefined,
      linkedin: linkedin.trim() || undefined,
    };
    const hasSocialMedia = Boolean(
      cleanedSocial.whatsapp || cleanedSocial.facebook || cleanedSocial.linkedin
    );
    const cleanedPrimaryBankInfo = {
      bankName: bankName.trim(),
      branchName: branchName.trim(),
      accountName: accountName.trim(),
      accountNo: accountNo.trim(),
    };
    const cleanedNameBn = nameBn.trim() || undefined;
    const cleanedFatherNameBn = fatherNameBn.trim() || undefined;
    const cleanedMotherNameBn = motherNameBn.trim() || undefined;
    const cleanedSpouse =
      maritalStatus === 'single' ? undefined : spouseName.trim() || undefined;
    const cleanedSpouseBn =
      maritalStatus === 'single' ? undefined : spouseNameBn.trim() || undefined;
    const resolvedReference =
      referenceMemberName.trim() ||
      (isBootstrapSetup ? 'Founding Administrator (Self)' : '');
    const canonicalMobile = normalizeBdMobile(mobile) || mobile.trim();

    const registrationDetails: UserRegistrationDetails = {
      nameBn: cleanedNameBn,
      secondaryEmail: secondaryEmailValidation.normalized,
      fatherName: fatherName.trim(),
      fatherNameBn: cleanedFatherNameBn,
      motherName: motherName.trim(),
      motherNameBn: cleanedMotherNameBn,
      gender: gender as MemberGender,
      maritalStatus: maritalStatus as MaritalStatus,
      spouseName: cleanedSpouse,
      spouseNameBn: cleanedSpouseBn,
      dateOfBirth,
      referenceMemberName: resolvedReference,
      mobile: canonicalMobile,
      occupation: occupation.trim(),
      companyOrganization: companyOrganization.trim(),
      nid: nid.trim(),
      presentAddress,
      permanentAddress,
      presentAddressDetails: { ...presentAddressDetails },
      permanentAddressDetails: { ...effectivePermanentAddressDetails },
      socialMedia: hasSocialMedia ? cleanedSocial : undefined,
      primaryBankInfo: cleanedPrimaryBankInfo,
      photoUrl: gender === 'female' ? '' : photoUrl,
      nidFrontUrl,
      nidBackUrl,
      signatureUrl,
      nominees: preparedNominees,
    };

    const payload: Parameters<typeof api.register>[0] = {
      name: name.trim(),
      nameBn: cleanedNameBn,
      email,
      secondaryEmail: secondaryEmailValidation.normalized,
      password,
      fatherName: fatherName.trim(),
      fatherNameBn: cleanedFatherNameBn,
      motherName: motherName.trim(),
      motherNameBn: cleanedMotherNameBn,
      gender: gender as MemberGender,
      maritalStatus: maritalStatus as MaritalStatus,
      spouseName: cleanedSpouse,
      spouseNameBn: cleanedSpouseBn,
      dateOfBirth,
      referenceMemberName: resolvedReference,
      mobile: canonicalMobile,
      occupation: occupation.trim(),
      companyOrganization: companyOrganization.trim(),
      nid: nid.trim(),
      presentAddress,
      permanentAddress,
      presentAddressDetails,
      permanentAddressDetails: effectivePermanentAddressDetails,
      socialMedia: hasSocialMedia ? cleanedSocial : undefined,
      primaryBankInfo: cleanedPrimaryBankInfo,
      photoUrl: gender === 'female' ? '' : photoUrl,
      nidFrontUrl,
      nidBackUrl,
      signatureUrl,
      nominees: preparedNominees,
    };

    return {
      applicantName: name.trim(),
      email,
      fundName: 'Jiran Housing Fund',
      registrationDetails,
      payload,
    };
  }

  function scrollToElement(el: HTMLElement | null) {
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function handleScrollReviewToTop() {
    const scrollContainer = topCardRef.current?.closest('[data-public-scroll-container="true"]');
    if (scrollContainer instanceof HTMLElement) {
      scrollContainer.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    scrollToElement(topCardRef.current);
  }

  function scrollToSection(sectionNum: 1 | 2 | 3 | 4 | 5 | 6 | 'reference') {
    setTimeout(() => {
      const targetId =
        sectionNum === 6
          ? 'signup-section-agreement'
          : sectionNum === 'reference'
            ? 'signup-section-reference'
            : `signup-section-${sectionNum}`;
      const targetEl = document.getElementById(targetId);
      scrollToElement(targetEl || topCardRef.current);
    }, 45);
  }

  function handleProceedToReview(e?: FormEvent) {
    e?.preventDefault();
    if (reviewMode) return;
    const prepared = validateAndPrepareSubmission({ scrollToFirstError: true });
    if (!prepared) {
      return;
    }
    setPreviewDraft(prepared);
    setFinalWarningConfirmed(false);
    setReviewError(null);
    setEditingFromReview(false);
    setReviewTab('summary');
    setReviewMode(true);
    setTimeout(() => handleScrollReviewToTop(), 30);
  }

  function handleBackToFormFromReview() {
    setError(null);
    setReviewError(null);
    setEditingFromReview(true);
    setReviewMode(false);
    setTimeout(() => handleScrollReviewToTop(), 30);
  }

  function handleJumpToSection(target: 1 | 2 | 3 | 4 | 5 | 6) {
    if (reviewMode) {
      if (target === 6) {
        handleScrollReviewToTop();
        return;
      }
      setReviewMode(false);
      if (previewDraft) {
        setEditingFromReview(true);
        setEditReturnPart(target);
      }
    }
    scrollToSection(target);
  }

  function handleEditFromReview(targetStep: 1 | 2 | 3 | 4 | 5) {
    setError(null);
    setReviewError(null);
    setEditingFromReview(true);
    setEditReturnPart(targetStep);
    setReviewMode(false);
    scrollToSection(targetStep);
  }

  function handleSaveAndReturnToReview() {
    if (reviewMode) return;
    const prepared = validateAndPrepareSubmission({ scrollToFirstError: true });
    if (!prepared) {
      return;
    }
    setPreviewDraft(prepared);
    setFinalWarningConfirmed(false);
    setReviewError(null);
    setEditingFromReview(false);
    setReviewMode(true);
    setTimeout(() => handleScrollReviewToTop(), 30);
  }

  async function handleFinalSubmit() {
    if (!finalWarningConfirmed) {
      setReviewError(t('errReviewConfirmRequired'));
      return;
    }
    const prepared = validateAndPrepareSubmission({ scrollToFirstError: true });
    if (!prepared) {
      return;
    }

    setSubmitting(true);
    setReviewError(null);
    try {
      const res = await api.register(prepared.payload);

      setSubmittedApplication({
        applicantName: res.user?.name || prepared.applicantName,
        email: res.user?.email || prepared.email,
        memberCode: res.user?.memberCode,
        status: res.user?.status || (res.bootstrapAdmin ? 'active' : 'pending_approval'),
        submittedAt: res.user?.joinedAt || new Date().toISOString(),
        registrationDetails: {
          ...prepared.registrationDetails,
          digitalAgreement: res.digitalAgreement,
        },
      });

      const msg = res.message || t('submittedFallback');
      setSuccessMessage(msg);
      setBootstrapActivated(Boolean(res.bootstrapAdmin));
      setPreApprovedSubmitted(Boolean(res.preApprovedPhone));
      setReviewMode(false);
      setEditingFromReview(false);
      setStepAttempted({});
      setPreviewDraft(null);
      setFinalWarningConfirmed(false);
      if (res.bootstrapAdmin && res.user) {
        setMobileBrowseMode(false);
        setUser(res.user);
        setActivationChallenge(null);
        setActivationConfirmed(null);
        setActivationModalOpen(false);
        setSuccessModalOpen(true);
      } else if (res.pendingActivation && res.activationToken) {
        setActivationChallenge({
          activationToken: res.activationToken,
          applicantName: res.user?.name || prepared.applicantName,
          email: res.user?.email || prepared.email,
          fundName: res.fundName || constitution?.fundName || 'Jiran Housing Fund',
          emailSent: Boolean(res.emailSent),
          emailReason: res.emailReason,
        });
        setActivationMemberId('');
        setActivationOtp('');
        setActivationAgreed(false);
        setActivationError(null);
        setActivationConfirmed(null);
        setSuccessModalOpen(false);
        setActivationModalOpen(true);
      } else {
        setActivationChallenge(null);
        setActivationConfirmed(null);
        setActivationModalOpen(false);
        setSuccessModalOpen(true);
      }
      setName('');
      setNameBn('');
      setGmailUsername('');
      setPrimaryGmailNotice(null);
      setSecondaryEmail('');
      setPassword('');
      setConfirmPassword('');
      setFatherName('');
      setFatherNameBn('');
      setMotherName('');
      setMotherNameBn('');
      setGender('');
      setMaritalStatus('');
      setSpouseName('');
      setSpouseNameBn('');
      setDateOfBirth('');
      setReferenceMemberName('');
      setMobile('');
      setMobileCheckState(null);
      setOccupation('');
      setCompanyOrganization('');
      setNid('');
      setPresentAddressDetails(createEmptyBdAddress());
      setPermanentAddressDetails(createEmptyBdAddress());
      setSameAsPresent(false);
      setWhatsapp('');
      setFacebook('');
      setLinkedin('');
      setShowSocialSection(false);
      setBankName('');
      setBranchName('');
      setAccountName('');
      setAccountNo('');
      setBankResetTrigger((prev) => prev + 1);
      setPhotoUrl('');
      setNidFrontUrl('');
      setNidBackUrl('');
      setSignatureUrl('');
      setPendingSignature(null);
      setAgreedDigitalAgreement(false);
      setNominees([createEmptyNominee('100')]);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : t('errSubmitFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDownloadSubmittedPdf() {
    if (!submittedApplication || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await downloadMembershipApplicationPdf({
        ...submittedApplication,
        locale,
      });
    } finally {
      setDownloadingPdf(false);
    }
  }

  async function handleActivateFromSignup(e: FormEvent) {
    e.preventDefault();
    if (!activationChallenge || activating) return;
    setActivationError(null);

    const trimmedCode = activationMemberId.trim().toUpperCase();
    const cleanedOtp = activationOtp.replace(/\D/g, '').trim();

    if (!trimmedCode) {
      setActivationError(tAuth('activation.errorMemberIdRequired'));
      return;
    }
    if (!/^\d{6}$/.test(cleanedOtp)) {
      setActivationError(tAuth('activation.errorOtpInvalid'));
      return;
    }
    if (!activationAgreed) {
      setActivationError(tAuth('activation.errorAgreementRequired'));
      return;
    }

    setActivating(true);
    try {
      const res = await api.activateMembership({
        activationToken: activationChallenge.activationToken,
        memberCode: trimmedCode,
        otp: cleanedOtp,
        agreedToTerms: true,
      });

      setSubmittedApplication((prev) =>
        prev
          ? {
              ...prev,
              memberCode: res.user.memberCode,
              status: 'active',
              registrationDetails: prev.registrationDetails
                ? {
                    ...prev.registrationDetails,
                    digitalAgreement: prev.registrationDetails.digitalAgreement
                      ? {
                          ...prev.registrationDetails.digitalAgreement,
                          activatedAt: res.activatedAt,
                        }
                      : undefined,
                  }
                : prev.registrationDetails,
            }
          : prev
      );
      setMobileBrowseMode(false);
      setUser(res.user);
      setActivationConfirmed({
        name: res.user.name,
        email: res.user.email,
        memberCode: res.user.memberCode,
        fundName: activationChallenge.fundName,
        confirmationEmailSent: res.confirmationEmailSent,
      });
      setActivationChallenge(null);
    } catch (err) {
      const errObj = err as Error & { code?: string };
      if (errObj?.code === 'ACTIVATION_SESSION_EXPIRED') {
        setActivationChallenge(null);
      }
      setActivationError(errObj?.message || tAuth('signInPage.activationFailed'));
    } finally {
      setActivating(false);
    }
  }

  if (authChecking || (user && !successModalOpen && !activationModalOpen)) {
    return (
      <div className="w-full min-w-0">
        <div className="w-full bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800/85 rounded-2xl p-4 sm:p-8 lg:p-10 shadow-xs space-y-6 sm:space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-6">
            <div className="space-y-2 flex-1">
              <Skeleton width={240} height={14} />
              <Skeleton width={320} height={32} />
              <Skeleton width="75%" height={16} />
            </div>
            <Skeleton width={160} height={24} />
          </div>
          <Skeleton height={72} borderRadius={12} />
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {Array.from({ length: 5 }).map((_, idx) => (
              <Skeleton key={idx} height={60} borderRadius={12} />
            ))}
          </div>
          <div className="space-y-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <Skeleton width={210} height={16} />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="space-y-1.5">
                  <Skeleton width={110} height={12} />
                  <Skeleton height={42} borderRadius={10} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 pb-[max(6rem,calc(env(safe-area-inset-bottom)+4.5rem))] sm:pb-28 text-slate-900 dark:text-slate-100">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="w-full min-w-0 space-y-6"
      >
        {/* Top Application Header Card */}
        <div
          ref={topCardRef}
          className="scroll-mt-24 rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl ring-1 ring-inset ring-white/75 dark:ring-white/5 shadow-xs p-4 sm:p-8 lg:p-10 space-y-5 sm:space-y-6"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex items-start sm:items-center gap-4">
              <JiranLogo size="md" decorative className="shadow-xs mt-0.5 sm:mt-0 shrink-0" />
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('eyebrow')}</span>
                </div>
                <h1 className="text-2xl sm:text-3xl lg:text-[2.1rem] font-bold tracking-tight text-slate-900 dark:text-white leading-tight text-balance">
                  {t('heading')}
                </h1>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 lg:justify-end shrink-0">
              {!successMessage && (
                <div className="flex items-center gap-3 pr-4 border-r border-slate-200 dark:border-slate-800">
                  <div className="w-24 h-1.5 rounded-full bg-slate-200/90 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-600 dark:bg-emerald-400 transition-all duration-300"
                      style={{
                        width: reviewMode ? '100%' : `${(completedStepsCount / 5) * 100}%`,
                      }}
                    />
                  </div>
                  <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                    {reviewMode
                      ? t('sec6Nav')
                      : t('continuousProgressBadge', { ready: completedStepsCount })}
                  </span>
                </div>
              )}
              <Link
                href="/login"
                className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
              >
                {t('alreadyApproved')}
              </Link>
            </div>
          </div>

          <div className="px-3.5 sm:px-5 py-3.5 rounded-xl bg-slate-50/85 dark:bg-slate-950/55 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t('charterBannerTitle')}
              </p>
              <p className="text-[13px] text-slate-600 dark:text-slate-400 tabular-nums">
                {t('charterBannerDesc')}
              </p>
            </div>
            {toSafeHref(constitution?.constitutionPdfUrl) ? (
              <a
                href={toSafeHref(constitution?.constitutionPdfUrl)}
                target="_blank"
                rel="noopener noreferrer"
                download={constitution?.constitutionPdfName || 'cooperative-constitution.pdf'}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[13px] font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/40 transition-colors shrink-0 whitespace-nowrap"
              >
                <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('constitutionPdf')}</span>
              </a>
            ) : (
              <Link
                href="/rules"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[13px] font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/40 transition-colors shrink-0 whitespace-nowrap"
              >
                <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('rulesCharter')}</span>
              </Link>
            )}
          </div>

          {!successMessage && (
            <>
              {!reviewMode && <MembershipChecklistSection variant="compact" />}
              <nav aria-label={t('stepNavAria')} className="pt-1">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    {t('sectionsOverviewLabel')}
                  </p>
                  <span className="text-xs font-mono font-semibold text-slate-600 dark:text-slate-400 tabular-nums">
                    {completedStepsCount} / 5 {t('stepCompleted')}
                  </span>
                </div>
                <ol className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  {[
                    {
                      stepNum: 1 as const,
                      code: '01',
                      label: t('sec1Nav'),
                      ready: section1Ready,
                      hasErrors: Boolean(stepAttempted[1] && !section1Ready),
                      accentCode: 'text-emerald-700 dark:text-emerald-400',
                    },
                    {
                      stepNum: 2 as const,
                      code: '02',
                      label: t('sec2Nav'),
                      ready: section2CardReady,
                      hasErrors: Boolean(stepAttempted[2] && !section2CardReady),
                      accentCode: 'text-sky-700 dark:text-sky-400',
                    },
                    {
                      stepNum: 3 as const,
                      code: '03',
                      label: t('sec3Nav'),
                      ready: section3Ready,
                      hasErrors: Boolean(stepAttempted[3] && !section3Ready),
                      accentCode: 'text-amber-700 dark:text-amber-400',
                    },
                    {
                      stepNum: 4 as const,
                      code: '04',
                      label: t('sec4Nav'),
                      ready: section4Ready,
                      hasErrors: Boolean(stepAttempted[4] && !section4Ready),
                      accentCode: 'text-indigo-700 dark:text-indigo-400',
                    },
                    {
                      stepNum: 5 as const,
                      code: '05',
                      label: t('sec5Nav'),
                      ready: section5Ready,
                      hasErrors: Boolean(stepAttempted[5] && !section5Ready),
                      accentCode: 'text-teal-700 dark:text-teal-400',
                    },
                    {
                      stepNum: 6 as const,
                      code: '06',
                      label: t('sec6Nav'),
                      ready: completedStepsCount === 5 && finalWarningConfirmed,
                      hasErrors: Boolean(stepAttempted[2] && referenceFieldIssue),
                      accentCode: 'text-emerald-700 dark:text-emerald-400',
                    },
                  ].map((item) => {
                    const isReviewActive = reviewMode && item.stepNum === 6;
                    return (
                      <li key={item.code}>
                        <button
                          type="button"
                          disabled={submitting}
                          aria-current={isReviewActive ? 'step' : undefined}
                          onClick={() => handleJumpToSection(item.stepNum)}
                          className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 disabled:opacity-60 ${
                            isReviewActive
                              ? 'border-emerald-600 dark:border-emerald-500 bg-emerald-600 text-white shadow-sm shadow-emerald-900/15'
                              : item.hasErrors
                                ? 'border-rose-300 dark:border-rose-800 bg-rose-50/75 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200 hover:border-rose-500'
                                : item.ready
                                  ? 'border-emerald-300/90 dark:border-emerald-800/80 bg-emerald-50/75 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200 hover:border-emerald-500'
                                  : 'border-slate-200/90 dark:border-[#163948] bg-slate-50/70 dark:bg-[#00151F]/65 text-slate-700 dark:text-slate-300 hover:border-emerald-300 dark:hover:border-emerald-800 hover:bg-emerald-50/30 dark:hover:bg-emerald-950/20'
                          }`}
                        >
                          <div className="min-w-0">
                            <div
                              className={`text-xs font-mono font-bold tabular-nums ${
                                isReviewActive
                                  ? 'text-emerald-100'
                                  : item.hasErrors
                                    ? 'text-rose-700 dark:text-rose-400'
                                    : item.accentCode
                              }`}
                            >
                              {item.code}
                            </div>
                            <div className="text-[13px] font-semibold truncate">{item.label}</div>
                          </div>
                          {item.ready ? (
                            <CheckCircle2
                              className={`w-4 h-4 shrink-0 ${
                                isReviewActive ? 'text-white' : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                              aria-hidden="true"
                            />
                          ) : item.hasErrors ? (
                            <AlertCircle
                              className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400"
                              aria-hidden="true"
                            />
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </nav>
            </>
          )}
        </div>

        <AnimatePresence mode="wait">
          {successMessage ? (
            <motion.div
              key="signup-success"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="p-4 sm:p-8 rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/90 dark:bg-emerald-950/45 shadow-sm space-y-4"
            >
              <div className="flex items-start gap-3 text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" aria-hidden="true" />
                <div className="space-y-1">
                  <h2 className="text-base font-semibold">
                    {preApprovedSubmitted ? t('preApprovedSubmittedTitle') : t('submittedTitle')}
                  </h2>
                  <p className="text-sm text-emerald-800 dark:text-emerald-300 leading-relaxed">
                    {successMessage}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                {submittedApplication && (
                  <button
                    type="button"
                    disabled={downloadingPdf}
                    onClick={() => void handleDownloadSubmittedPdf()}
                    className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white hover:bg-slate-800 dark:hover:bg-slate-100 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap transition-colors"
                  >
                    {downloadingPdf ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {downloadingPdf ? t('generatingPdf') : t('downloadApplicationPdf')}
                    </span>
                  </button>
                )}
                {activationChallenge && !activationConfirmed && (
                  <button
                    type="button"
                    onClick={() => {
                      setActivationError(null);
                      setActivationModalOpen(true);
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm shadow-emerald-900/15 cursor-pointer whitespace-nowrap transition-all"
                  >
                    <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('activationModalReopenBtn')}</span>
                  </button>
                )}
                <Link
                  href="/login"
                  className={
                    activationChallenge && !activationConfirmed
                      ? 'px-4 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/50 dark:hover:bg-emerald-950/50 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors'
                      : 'px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm shadow-emerald-900/15 whitespace-nowrap transition-all'
                  }
                >
                  <span>{t('goToSignIn')}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setSuccessMessage(null);
                    setSubmittedApplication(null);
                    setPreApprovedSubmitted(false);
                    setActivationChallenge(null);
                    setActivationConfirmed(null);
                    setActivationModalOpen(false);
                  }}
                  className="px-4 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/50 dark:hover:bg-emerald-950/50 cursor-pointer whitespace-nowrap transition-colors"
                >
                  {t('submitAnother')}
                </button>
              </div>
            </motion.div>
          ) : (
            <>
              {reviewMode && previewDraft ? (
                <motion.div
                  key="signup-review"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-5"
                >
                  {/* Step 6 Review & Edit Header Banner */}
                  <div className="rounded-2xl border border-amber-300/90 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/35 p-4 sm:p-6 space-y-4 shadow-xs">
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/50 border border-amber-300/80 dark:border-amber-700/60 flex items-center justify-center text-amber-800 dark:text-amber-300 shrink-0">
                          <AlertTriangle className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <div className="space-y-1 min-w-0">
                          <div className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                            {t('reviewDraftBadge')}
                          </div>
                          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
                            {t('reviewStepTitle')}
                          </h2>
                          <p className="text-[13px] sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                            {t('reviewStepSubtitle')}
                          </p>
                        </div>
                      </div>

                      <div className="inline-flex rounded-xl border border-slate-300/85 dark:border-slate-700 bg-white/95 dark:bg-slate-900/90 p-1 shrink-0 self-start">
                        <button
                          type="button"
                          onClick={() => setReviewTab('summary')}
                          className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            reviewTab === 'summary'
                              ? 'bg-emerald-700 text-white shadow-2xs'
                              : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {t('reviewTabSummary')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setReviewTab('paper')}
                          className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            reviewTab === 'paper'
                              ? 'bg-emerald-700 text-white shadow-2xs'
                              : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {t('reviewTabPaper')}
                        </button>
                      </div>
                    </div>

                    <div className="p-3 sm:p-4 rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-white/85 dark:bg-[#00151F]/65 flex items-start gap-2.5 text-[13px] text-amber-950 dark:text-amber-100 leading-relaxed">
                      <ShieldCheck
                        className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="font-semibold">{t('finalWarningTitle')}</p>
                        <p className="mt-0.5 text-amber-900/90 dark:text-amber-200/90">
                          {t('finalWarningDesc')}
                        </p>
                      </div>
                    </div>
                  </div>

                  {reviewTab === 'summary' ? (
                    <div className="space-y-4">
                      {/* Summary Card 01: Personal & Account Information */}
                      <section className="jiran-card-emerald rounded-2xl border shadow-xs overflow-hidden">
                        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-emerald-200/65 dark:border-emerald-900/55 bg-emerald-50/55 dark:bg-emerald-950/30 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-emerald-600/12 dark:bg-emerald-500/18 border border-emerald-500/25 flex items-center justify-center text-emerald-700 dark:text-emerald-300 shrink-0">
                              <UserPlus className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                                  {t('sec1')}
                                </h3>
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>{t('reviewSectionReadyBadge')}</span>
                                </span>
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleEditFromReview(1)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-600 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                            <span>{t('editThisSectionBtn')}</span>
                          </button>
                        </div>
                        <dl className="p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3.5 text-[13px]">
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('fullName')}</dt>
                            <dd className="font-semibold text-slate-900 dark:text-white mt-0.5 break-words">
                              {previewDraft.applicantName}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('fullNameBn')}</dt>
                            <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5 break-words">
                              {previewDraft.registrationDetails.nameBn || t('fieldNotProvided')}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('primaryGmailLabel')}</dt>
                            <dd className="font-mono font-medium text-slate-900 dark:text-white mt-0.5 break-all">
                              {previewDraft.email}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('secondaryEmailLabel')}</dt>
                            <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5 break-all">
                              {previewDraft.registrationDetails.secondaryEmail || t('fieldNotProvided')}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('mobile')}</dt>
                            <dd className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                              +88{previewDraft.registrationDetails.mobile}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('nid')}</dt>
                            <dd className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                              {previewDraft.registrationDetails.nid}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('fatherName')}</dt>
                            <dd className="font-medium text-slate-900 dark:text-white mt-0.5 break-words">
                              {previewDraft.registrationDetails.fatherName}
                              {previewDraft.registrationDetails.fatherNameBn
                                ? ` (${previewDraft.registrationDetails.fatherNameBn})`
                                : ''}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('motherName')}</dt>
                            <dd className="font-medium text-slate-900 dark:text-white mt-0.5 break-words">
                              {previewDraft.registrationDetails.motherName}
                              {previewDraft.registrationDetails.motherNameBn
                                ? ` (${previewDraft.registrationDetails.motherNameBn})`
                                : ''}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('dob')}</dt>
                            <dd className="font-mono font-medium text-slate-900 dark:text-white mt-0.5 tabular-nums">
                              {isoToDdMmYyyy(previewDraft.registrationDetails.dateOfBirth)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('gender')}</dt>
                            <dd className="font-medium text-slate-900 dark:text-white mt-0.5">
                              {previewDraft.registrationDetails.gender
                                ? t(previewDraft.registrationDetails.gender)
                                : t('fieldNotProvided')}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('maritalStatus')}</dt>
                            <dd className="font-medium text-slate-900 dark:text-white mt-0.5">
                              {previewDraft.registrationDetails.maritalStatus === 'single'
                                ? t('maritalSingle')
                                : previewDraft.registrationDetails.maritalStatus === 'married'
                                  ? t('maritalMarried')
                                  : previewDraft.registrationDetails.maritalStatus === 'widowed'
                                    ? t('maritalWidowed')
                                    : previewDraft.registrationDetails.maritalStatus === 'divorced'
                                      ? t('maritalDivorced')
                                      : t('fieldNotProvided')}
                            </dd>
                          </div>
                          {previewDraft.registrationDetails.maritalStatus !== 'single' && (
                            <div>
                              <dt className="text-xs text-slate-500 dark:text-slate-400">{t('spouseName')}</dt>
                              <dd className="font-medium text-slate-900 dark:text-white mt-0.5 break-words">
                                {previewDraft.registrationDetails.spouseName || t('fieldNotProvided')}
                                {previewDraft.registrationDetails.spouseNameBn
                                  ? ` (${previewDraft.registrationDetails.spouseNameBn})`
                                  : ''}
                              </dd>
                            </div>
                          )}
                        </dl>
                      </section>

                      {/* Summary Card 02: Reference, Employment & Bank Info */}
                      <section className="jiran-card-sky rounded-2xl border shadow-xs overflow-hidden">
                        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-sky-200/65 dark:border-sky-900/55 bg-sky-50/55 dark:bg-sky-950/30 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-sky-600/12 dark:bg-sky-500/18 border border-sky-500/25 flex items-center justify-center text-sky-700 dark:text-sky-300 shrink-0">
                              <Briefcase className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                                {t('sec2')}
                              </h3>
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('reviewSectionReadyBadge')}</span>
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleEditFromReview(2)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-600 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                            <span>{t('editThisSectionBtn')}</span>
                          </button>
                        </div>
                        <dl className="p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3.5 text-[13px]">
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('referenceLabel')}</dt>
                            <dd className="font-medium text-slate-900 dark:text-white mt-0.5 break-words">
                              {previewDraft.registrationDetails.referenceMemberName}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('occupation')}</dt>
                            <dd className="font-medium text-slate-900 dark:text-white mt-0.5 break-words">
                              {previewDraft.registrationDetails.occupation}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('company')}</dt>
                            <dd className="font-medium text-slate-900 dark:text-white mt-0.5 break-words">
                              {previewDraft.registrationDetails.companyOrganization}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('bankNameLabel')}</dt>
                            <dd className="font-semibold text-slate-900 dark:text-white mt-0.5 break-words">
                              {previewDraft.registrationDetails.primaryBankInfo?.bankName}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('branchNameLabel')}</dt>
                            <dd className="font-medium text-slate-900 dark:text-white mt-0.5 break-words">
                              {previewDraft.registrationDetails.primaryBankInfo?.branchName}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('accountNameLabel')}</dt>
                            <dd className="font-medium text-slate-900 dark:text-white mt-0.5 break-words">
                              {previewDraft.registrationDetails.primaryBankInfo?.accountName}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('accountNoLabel')}</dt>
                            <dd className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                              {previewDraft.registrationDetails.primaryBankInfo?.accountNo}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('whatsappLabel')}</dt>
                            <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                              {previewDraft.registrationDetails.socialMedia?.whatsapp || t('fieldNotProvided')}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('facebookLabel')}</dt>
                            <dd className="mt-0.5 break-all">
                              {toSafeHref(previewDraft.registrationDetails.socialMedia?.facebook) ? (
                                <a
                                  href={toSafeHref(previewDraft.registrationDetails.socialMedia?.facebook)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-emerald-700 dark:text-emerald-400 hover:underline font-medium"
                                >
                                  {previewDraft.registrationDetails.socialMedia?.facebook}
                                </a>
                              ) : (
                                <span className="text-slate-700 dark:text-slate-300">
                                  {previewDraft.registrationDetails.socialMedia?.facebook || t('fieldNotProvided')}
                                </span>
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-slate-500 dark:text-slate-400">{t('linkedinLabel')}</dt>
                            <dd className="mt-0.5 break-all">
                              {toSafeHref(previewDraft.registrationDetails.socialMedia?.linkedin) ? (
                                <a
                                  href={toSafeHref(previewDraft.registrationDetails.socialMedia?.linkedin)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-emerald-700 dark:text-emerald-400 hover:underline font-medium"
                                >
                                  {previewDraft.registrationDetails.socialMedia?.linkedin}
                                </a>
                              ) : (
                                <span className="text-slate-700 dark:text-slate-300">
                                  {previewDraft.registrationDetails.socialMedia?.linkedin || t('fieldNotProvided')}
                                </span>
                              )}
                            </dd>
                          </div>
                        </dl>
                      </section>

                      {/* Summary Card 03: Residential Addresses */}
                      <section className="jiran-card-teal rounded-2xl border shadow-xs overflow-hidden">
                        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-teal-200/65 dark:border-teal-900/55 bg-teal-50/55 dark:bg-teal-950/30 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-teal-600/12 dark:bg-teal-500/18 border border-teal-500/25 flex items-center justify-center text-teal-700 dark:text-teal-300 shrink-0">
                              <MapPin className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                                {t('sec3')}
                              </h3>
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('reviewSectionReadyBadge')}</span>
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleEditFromReview(3)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-600 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                            <span>{t('editThisSectionBtn')}</span>
                          </button>
                        </div>
                        <dl className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5 text-[13px]">
                          <div className="p-3.5 sm:p-4 rounded-xl bg-slate-50/75 dark:bg-slate-950/55">
                            <dt className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                              {t('presentAddress')}
                            </dt>
                            <dd className="font-medium text-slate-900 dark:text-white leading-relaxed break-words">
                              {previewDraft.registrationDetails.presentAddress}
                            </dd>
                          </div>
                          <div className="p-3.5 sm:p-4 rounded-xl bg-slate-50/75 dark:bg-slate-950/55">
                            <dt className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                              {t('permanentAddress')}
                            </dt>
                            <dd className="font-medium text-slate-900 dark:text-white leading-relaxed break-words">
                              {previewDraft.registrationDetails.permanentAddress}
                            </dd>
                          </div>
                        </dl>
                      </section>

                      {/* Summary Card 04: Identity Documents, Photo & Signature */}
                      <section className="jiran-card-amber rounded-2xl border shadow-xs overflow-hidden">
                        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-amber-200/65 dark:border-amber-900/55 bg-amber-50/55 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-amber-600/12 dark:bg-amber-500/18 border border-amber-500/25 flex items-center justify-center text-amber-700 dark:text-amber-300 shrink-0">
                              <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                                {t('sec4')}
                              </h3>
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('reviewSectionReadyBadge')}</span>
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleEditFromReview(4)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-600 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                            <span>{t('editThisSectionBtn')}</span>
                          </button>
                        </div>
                        <div className="p-4 sm:p-5 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                          <div className="p-2.5 sm:p-3 rounded-xl bg-slate-50/75 dark:bg-slate-950/55 space-y-2">
                            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                              {t('nidFrontLabel')}
                            </div>
                            <img
                              src={previewDraft.registrationDetails.nidFrontUrl}
                              alt={t('nidFrontLabel')}
                              referrerPolicy="no-referrer"
                              className="w-full h-24 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                          </div>
                          <div className="p-2.5 sm:p-3 rounded-xl bg-slate-50/75 dark:bg-slate-950/55 space-y-2">
                            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                              {t('nidBackLabel')}
                            </div>
                            <img
                              src={previewDraft.registrationDetails.nidBackUrl}
                              alt={t('nidBackLabel')}
                              referrerPolicy="no-referrer"
                              className="w-full h-24 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                          </div>
                          <div className="p-2.5 sm:p-3 rounded-xl bg-slate-50/75 dark:bg-slate-950/55 space-y-2">
                            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                              {t('memberPhoto')}
                            </div>
                            {previewDraft.registrationDetails.gender === 'female' ? (
                              <div className="h-24 rounded-lg border border-dashed border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 flex items-center justify-center px-3 text-center text-xs text-emerald-800 dark:text-emerald-300">
                                {t('femaleMemberPhotoExempt')}
                              </div>
                            ) : (
                              <img
                                src={previewDraft.registrationDetails.photoUrl}
                                alt={t('memberPhoto')}
                                referrerPolicy="no-referrer"
                                className="w-full h-24 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                              />
                            )}
                          </div>
                          <div className="p-2.5 sm:p-3 rounded-xl bg-slate-50/75 dark:bg-slate-950/55 space-y-2">
                            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                              {t('signatureLabel')}
                            </div>
                            <div className="h-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center p-2">
                              <img
                                src={previewDraft.registrationDetails.signatureUrl}
                                alt={t('signatureLabel')}
                                referrerPolicy="no-referrer"
                                className="max-w-full max-h-full object-contain"
                              />
                            </div>
                          </div>
                        </div>
                      </section>

                      {/* Summary Card 05: Nominee & Digital Agreement */}
                      <section className="jiran-card-violet rounded-2xl border shadow-xs overflow-hidden">
                        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-violet-200/65 dark:border-violet-900/55 bg-violet-50/55 dark:bg-violet-950/30 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-violet-600/12 dark:bg-violet-500/18 border border-violet-500/25 flex items-center justify-center text-violet-700 dark:text-violet-300 shrink-0">
                              <Users className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                                {t('sec5')}
                              </h3>
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('reviewSectionReadyBadge')}</span>
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleEditFromReview(5)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-600 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                            <span>{t('editThisSectionBtn')}</span>
                          </button>
                        </div>
                        {previewDraft.registrationDetails.nominees?.[0] && (
                          <div className="p-4 sm:p-5 space-y-4 sm:space-y-5">
                            {(() => {
                              const nom = previewDraft.registrationDetails.nominees![0];
                              return (
                                <>
                                  <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3.5 text-[13px]">
                                    <div>
                                      <dt className="text-xs text-slate-500 dark:text-slate-400">
                                        {t('nomineeName')}
                                      </dt>
                                      <dd className="font-semibold text-slate-900 dark:text-white mt-0.5 break-words">
                                        {nom.name}
                                        {nom.nameBn ? ` (${nom.nameBn})` : ''}
                                      </dd>
                                    </div>
                                    <div>
                                      <dt className="text-xs text-slate-500 dark:text-slate-400">{t('dob')}</dt>
                                      <dd className="font-mono font-medium text-slate-900 dark:text-white mt-0.5 tabular-nums">
                                        {isoToDdMmYyyy(nom.dateOfBirth)}
                                      </dd>
                                    </div>
                                    <div>
                                      <dt className="text-xs text-slate-500 dark:text-slate-400">{t('gender')}</dt>
                                      <dd className="font-medium text-slate-900 dark:text-white mt-0.5">
                                        {t(nom.gender)}
                                      </dd>
                                    </div>
                                    <div>
                                      <dt className="text-xs text-slate-500 dark:text-slate-400">{t('relation')}</dt>
                                      <dd className="font-medium text-slate-900 dark:text-white mt-0.5">
                                        {nom.relation} · 100%
                                      </dd>
                                    </div>
                                    <div>
                                      <dt className="text-xs text-slate-500 dark:text-slate-400">
                                        {t('occupation')}
                                      </dt>
                                      <dd className="font-medium text-slate-900 dark:text-white mt-0.5">
                                        {nom.occupation}
                                      </dd>
                                    </div>
                                    <div>
                                      <dt className="text-xs text-slate-500 dark:text-slate-400">
                                        {t('nidBirthReg')}
                                      </dt>
                                      <dd className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                                        {nom.nidOrBirthReg} (
                                        {nom.identityDocType === 'birth_reg'
                                          ? t('docTypeBirthReg')
                                          : t('docTypeNid')}
                                        )
                                      </dd>
                                    </div>
                                    <div>
                                      <dt className="text-xs text-slate-500 dark:text-slate-400">
                                        {t('nomineeMobile')}
                                      </dt>
                                      <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                                        {nom.mobile || t('fieldNotProvided')}
                                      </dd>
                                    </div>
                                    <div className="sm:col-span-2">
                                      <dt className="text-xs text-slate-500 dark:text-slate-400">
                                        {t('nomineeAddress')}
                                      </dt>
                                      <dd className="font-medium text-slate-900 dark:text-white mt-0.5 break-words">
                                        {nom.address}
                                      </dd>
                                    </div>
                                  </dl>

                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 pt-3 border-t border-slate-200/75 dark:border-slate-800/75">
                                    <div className="p-2.5 sm:p-3 rounded-xl bg-slate-50/75 dark:bg-slate-950/55 space-y-2">
                                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                                        {nom.identityDocType === 'birth_reg'
                                          ? t('birthRegFrontLabel')
                                          : t('nomineeIdentityFrontLabel')}
                                      </div>
                                      {nom.identityFrontUrl && (
                                        <img
                                          src={nom.identityFrontUrl}
                                          alt={t('nomineeIdentityFrontLabel')}
                                          referrerPolicy="no-referrer"
                                          className="w-full h-24 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                                        />
                                      )}
                                    </div>
                                    <div className="p-2.5 sm:p-3 rounded-xl bg-slate-50/75 dark:bg-slate-950/55 space-y-2">
                                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                                        {nom.identityDocType === 'birth_reg'
                                          ? t('birthRegBackLabel')
                                          : t('nomineeIdentityBackLabel')}
                                      </div>
                                      {nom.identityBackUrl ? (
                                        <img
                                          src={nom.identityBackUrl}
                                          alt={t('nomineeIdentityBackLabel')}
                                          referrerPolicy="no-referrer"
                                          className="w-full h-24 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                                        />
                                      ) : (
                                        <div className="h-24 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 flex items-center justify-center px-3 text-center text-xs text-slate-500 dark:text-slate-400">
                                          {t('fieldNotProvided')}
                                        </div>
                                      )}
                                    </div>
                                    <div className="p-2.5 sm:p-3 rounded-xl bg-slate-50/75 dark:bg-slate-950/55 space-y-2">
                                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                                        {t('nomineePhoto')}
                                      </div>
                                      {nom.gender === 'female' ? (
                                        <div className="h-24 rounded-lg border border-dashed border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 flex items-center justify-center px-3 text-center text-xs text-emerald-800 dark:text-emerald-300">
                                          {t('femalePhotoExempt')}
                                        </div>
                                      ) : nom.photoUrl ? (
                                        <img
                                          src={nom.photoUrl}
                                          alt={t('nomineePhoto')}
                                          referrerPolicy="no-referrer"
                                          className="w-full h-24 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                                        />
                                      ) : null}
                                    </div>
                                  </div>

                                  <div className="p-3 sm:p-3.5 rounded-xl border border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50/65 dark:bg-emerald-950/30 flex items-center gap-2.5 text-xs font-medium text-emerald-900 dark:text-emerald-200">
                                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                                    <span>{t('digitalAgreementTitle')}</span>
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                        )}
                      </section>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="p-3.5 sm:p-4 rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white/95 dark:bg-slate-900/92 flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {t('jumpToEditSection')}
                        </span>
                        {[
                          { stepNum: 1 as const, code: '01', label: t('sec1Nav') },
                          { stepNum: 2 as const, code: '02', label: t('sec2Nav') },
                          { stepNum: 3 as const, code: '03', label: t('sec3Nav') },
                          { stepNum: 4 as const, code: '04', label: t('sec4Nav') },
                          { stepNum: 5 as const, code: '05', label: t('sec5Nav') },
                        ].map((sec) => (
                          <button
                            key={`review-jump-${sec.stepNum}`}
                            type="button"
                            disabled={submitting}
                            onClick={() => handleEditFromReview(sec.stepNum)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300/90 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-950/80 hover:border-emerald-500 dark:hover:border-emerald-500 text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                          >
                            <Pencil className="w-3 h-3 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                            <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                              {sec.code}
                            </span>
                            <span>{sec.label}</span>
                          </button>
                        ))}
                      </div>

                      <MemberAgreementPaperPreview
                        applicantName={previewDraft.applicantName}
                        email={previewDraft.email}
                        fundName={previewDraft.fundName}
                        registrationDetails={previewDraft.registrationDetails}
                        statusNote={t('reviewDraftBadge')}
                        footerRightText={t('reviewDraftBadge')}
                      />
                    </div>
                  )}

                  {/* Bottom Final Submit Confirmation & Previous / Final Submit Action Bar */}
                  <div className="rounded-2xl border border-amber-300/90 dark:border-amber-800/80 bg-white/96 dark:bg-slate-900/95 backdrop-blur-xl p-4 sm:p-6 shadow-sm space-y-4">
                    <div className="flex items-start gap-2.5 text-[13px] text-amber-950 dark:text-amber-100">
                      <AlertTriangle
                        className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="space-y-0.5">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {t('finalWarningTitle')}
                        </p>
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                          {t('finalWarningDesc')}
                        </p>
                      </div>
                    </div>

                    <label className="flex items-start gap-2.5 p-3 sm:p-3.5 rounded-xl bg-amber-50/75 dark:bg-amber-950/35 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={finalWarningConfirmed}
                        onChange={(e) => {
                          setFinalWarningConfirmed(e.target.checked);
                          if (e.target.checked) setReviewError(null);
                        }}
                        className="mt-0.5 h-4 w-4 rounded border-amber-500 text-emerald-600 focus:ring-emerald-600/30 shrink-0 cursor-pointer"
                      />
                      <span className="text-[13px] font-medium text-slate-900 dark:text-slate-100 leading-relaxed">
                        {t('finalConfirmCheck')} <span className="text-red-500">*</span>
                      </span>
                    </label>

                    <AnimatePresence>
                      {reviewError && (
                        <motion.div
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          role="alert"
                          className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/45 text-[13px] text-rose-700 dark:text-rose-300 leading-relaxed flex items-start gap-2.5"
                        >
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{reviewError}</span>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
                      <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={handleBackToFormFromReview}
                          className="min-h-[44px] px-4 sm:px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                        >
                          <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{t('backToFormBtn')}</span>
                        </button>

                        <button
                          type="button"
                          onClick={handleScrollReviewToTop}
                          aria-label={tCommon('backToTop')}
                          className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300/90 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-950/80 hover:border-emerald-500/70 dark:hover:border-emerald-400/60 hover:text-emerald-700 dark:hover:text-emerald-300 text-slate-700 dark:text-slate-200 text-sm font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                        >
                          <ArrowUp className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{tCommon('backToTop')}</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleFinalSubmit()}
                        className="min-h-[44px] px-6 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-xs active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                      >
                        {submitting ? (
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <UserPlus className="w-4 h-4" aria-hidden="true" />
                        )}
                        <span>{submitting ? t('submittingApp') : t('finalSubmitBtn')}</span>
                      </button>
                    </div>
                  </div>
                </motion.div>
              ) : (
                <form
                  onSubmit={handleProceedToReview}
                  noValidate
                  className="space-y-6 sm:space-y-10"
                >
                {editingFromReview && (
                  <div className="p-3.5 sm:p-4 rounded-xl border border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50/90 dark:bg-emerald-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-[13px] text-emerald-900 dark:text-emerald-200">
                      <Pencil className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <p className="leading-relaxed">
                        {t('editingFromReviewNotice', { step: editReturnPart })}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleSaveAndReturnToReview}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('saveReturnToReviewBtn')}</span>
                    </button>
                  </div>
                )}

                {locale === 'bn' && (
                  <div className="p-3.5 sm:p-4 rounded-xl border border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50/80 dark:bg-emerald-950/35 flex items-start gap-3">
                    <Languages
                      className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5 text-[13px]">
                      <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                        {t('englishInputNoticeTitle')}
                      </p>
                      <p className="text-emerald-800 dark:text-emerald-300 leading-relaxed">
                        {t('englishInputNoticeDesc')}
                      </p>
                    </div>
                  </div>
                )}

              {isBootstrapSetup && (
                <div className="p-3.5 sm:p-4 rounded-xl border border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50/85 dark:bg-emerald-950/40 space-y-1">
                  <p className="text-[13px] font-semibold text-emerald-900 dark:text-emerald-200">
                    {t('bootstrapBannerTitle')}
                  </p>
                  <p className="text-[13px] text-emerald-800 dark:text-emerald-300 leading-relaxed">
                    {t('bootstrapBannerDesc')}
                  </p>
                </div>
              )}

              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    role="alert"
                    className="p-3.5 sm:p-4 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/45 text-[13px] text-rose-700 dark:text-rose-300 leading-relaxed flex items-start gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="space-y-1">
                      <p className="font-medium">{error}</p>
                      {totalRemainingIssues > 0 && (
                        <p className="text-xs opacity-90">
                          {t('stepIncompleteHint', {
                            count: totalRemainingIssues,
                          })}
                        </p>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

            {/* Section 1: Personal & Account Information */}
            <section
              id="signup-section-1"
              className={`scroll-mt-24 rounded-2xl border border-t-4 border-t-emerald-600 dark:border-t-emerald-500 bg-white/96 dark:bg-slate-900/94 backdrop-blur-xl shadow-sm overflow-hidden transition-colors ${
                stepAttempted[1] && !section1Ready
                  ? 'border-rose-300 dark:border-rose-800 ring-1 ring-rose-300/70 dark:ring-rose-800/60'
                  : 'border-slate-200/90 dark:border-slate-800/90'
              }`}
            >
              <div className="px-4 sm:px-8 py-4 sm:py-5 border-b border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/65 dark:bg-emerald-950/35 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-emerald-600/15 dark:bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-700 dark:text-emerald-300 shrink-0">
                    <UserPlus className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                      {t('sec1')}
                    </h2>
                    <p className="text-[13px] text-slate-600 dark:text-slate-400 mt-0.5">
                      {t('sec1Sub')}
                    </p>
                  </div>
                </div>
                <div className="shrink-0">
                  {section1Ready ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100/90 dark:bg-emerald-900/50 text-xs font-semibold text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('stepCompleted')}</span>
                    </span>
                  ) : stepAttempted[1] ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-xs font-semibold text-rose-700 dark:text-rose-300 whitespace-nowrap">
                      <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('partIssuesBadge', { count: step1Validation.issues.length })}</span>
                    </span>
                  ) : (
                    <span className="text-xs font-mono font-bold text-emerald-700/75 dark:text-emerald-400/80 tabular-nums">
                      01 / 05
                    </span>
                  )}
                </div>
              </div>
              <div className="p-4 sm:p-8 space-y-5 sm:space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('fullName')} <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('fullNamePh')}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      containsBanglaScript(name) || getActiveStepFieldError(1, 'name')
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  />
                  {containsBanglaScript(name) ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {t('errEnglishOnlyHint')}
                    </p>
                  ) : getActiveStepFieldError(1, 'name') ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'name')}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('fullNameBn')}
                  </label>
                  <input
                    type="text"
                    value={nameBn}
                    onChange={(e) => setNameBn(e.target.value)}
                    placeholder={t('fullNameBnPh')}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      containsLatinLetters(nameBn) || getActiveStepFieldError(1, 'nameBn')
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-300 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  />
                  {containsLatinLetters(nameBn) ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {t('errBanglaOnlyHint')}
                    </p>
                  ) : getActiveStepFieldError(1, 'nameBn') ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'nameBn')}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="signup-primary-gmail"
                    className="block text-[13px] sm:text-sm font-medium text-slate-800 dark:text-slate-200 mb-1.5"
                  >
                    {t('primaryGmailLabel')} <span className="text-red-500">*</span>
                  </label>
                  <div
                    dir="ltr"
                    className={`flex items-stretch rounded-xl border overflow-hidden bg-white dark:bg-slate-950 focus-within:ring-2 transition-colors ${
                      primaryGmailNotice?.type === 'rejected_domain' ||
                      primaryGmailNotice?.type === 'bangla' ||
                      (gmailUsername.trim().length > 0 && !isStrictGmailAddress(email))
                        ? 'border-rose-400 dark:border-rose-600 focus-within:ring-rose-500/30 focus-within:border-rose-500'
                        : isStrictGmailAddress(email)
                          ? 'border-emerald-400 dark:border-emerald-600 focus-within:ring-emerald-600/30 focus-within:border-emerald-600'
                          : 'border-slate-300 dark:border-slate-700 focus-within:ring-emerald-600/30 focus-within:border-emerald-600'
                    }`}
                  >
                    <input
                      id="signup-primary-gmail"
                      type="text"
                      inputMode="email"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                      value={gmailUsername}
                      onChange={(e) => handlePrimaryGmailChange(e.target.value)}
                      placeholder={t('primaryGmailUsernamePh')}
                      aria-label={t('primaryGmailLabel')}
                      className="flex-1 min-w-0 pl-3.5 pr-2 py-2.5 text-sm font-mono bg-transparent text-slate-900 dark:text-white focus:outline-none"
                    />
                    <span
                      className="px-3 py-2.5 text-sm font-mono font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50/90 dark:bg-emerald-950/50 border-l border-slate-200 dark:border-slate-700 select-none flex items-center shrink-0"
                      aria-hidden="true"
                    >
                      {PRIMARY_GMAIL_SUFFIX}
                    </span>
                  </div>
                  {primaryGmailNotice?.type === 'rejected_domain' &&
                  primaryGmailNotice.rejectedDomain ? (
                    <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 leading-snug">
                      {t('errPrimaryGmailOnly', { domain: primaryGmailNotice.rejectedDomain })}
                    </p>
                  ) : primaryGmailNotice?.type === 'bangla' ? (
                    <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 leading-snug">
                      {t('errEnglishOnlyHint')}
                    </p>
                  ) : primaryGmailNotice?.type === 'at_hint' ? (
                    <p className="mt-1.5 text-xs font-medium text-amber-700 dark:text-amber-300 leading-snug">
                      {t('errPrimaryGmailAtHint')}
                    </p>
                  ) : gmailUsername.trim().length > 0 && !isStrictGmailAddress(email) ? (
                    <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 leading-snug">
                      {t('errPrimaryGmailInvalid')}
                    </p>
                  ) : (
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-snug">
                      {t('primaryGmailHint')}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="signup-secondary-email"
                    className="block text-[13px] sm:text-sm font-medium text-slate-800 dark:text-slate-200 mb-1.5"
                  >
                    {t('secondaryEmailLabel')}
                  </label>
                  <input
                    id="signup-secondary-email"
                    type="email"
                    dir="ltr"
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={secondaryEmail}
                    onChange={(e) => setSecondaryEmail(e.target.value)}
                    placeholder={t('secondaryEmailPh')}
                    className={`w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 ${
                      secondaryEmail.trim().length > 0 && !secondaryEmailValidation.valid
                        ? 'border-rose-400 dark:border-rose-600 focus:ring-rose-500/30 focus:border-rose-500'
                        : secondaryEmail.trim().length > 0 && secondaryEmailValidation.valid
                          ? 'border-emerald-400 dark:border-emerald-600 focus:ring-emerald-600/30 focus:border-emerald-600'
                          : 'border-slate-300 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  />
                  {secondaryEmail.trim().length > 0 && !secondaryEmailValidation.valid ? (
                    <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 leading-snug">
                      {secondaryEmailValidation.reason === 'same_as_primary'
                        ? t('errSecondaryEmailSameAsPrimary')
                        : secondaryEmailValidation.reason === 'bangla'
                          ? t('errEnglishOnlyHint')
                          : t('errSecondaryEmailInvalid')}
                    </p>
                  ) : (
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-snug">
                      {t('secondaryEmailHint')}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="signup-mobile"
                    className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {t('mobile')} <span className="text-red-500">*</span>
                  </label>
                    <div
                      dir="ltr"
                      className={`flex items-stretch rounded-xl border overflow-hidden bg-white dark:bg-slate-950 focus-within:ring-2 transition-colors ${
                        mobileCheckState?.status === 'must_start_01' ||
                        mobileCheckState?.status === 'invalid' ||
                        mobileCheckState?.status === 'already_registered' ||
                        getActiveStepFieldError(1, 'mobile')
                          ? 'border-rose-400 dark:border-rose-700 focus-within:ring-rose-500/30 focus-within:border-rose-500'
                          : mobileCheckState?.status === 'listed'
                            ? 'border-emerald-400 dark:border-emerald-700 focus-within:ring-emerald-600/30 focus-within:border-emerald-600'
                            : 'border-slate-300 dark:border-slate-700 focus-within:ring-emerald-600/30 focus-within:border-emerald-600'
                      }`}
                    >
                      <span
                        className="px-3.5 py-2.5 text-sm font-mono font-semibold text-slate-700 dark:text-slate-200 bg-slate-100/95 dark:bg-slate-800/85 border-r border-slate-300 dark:border-slate-700 select-none flex items-center shrink-0"
                        aria-hidden="true"
                      >
                        +88
                      </span>
                      <div className="relative flex-1 min-w-0 flex items-center">
                        <input
                          id="signup-mobile"
                          type="tel"
                          inputMode="numeric"
                          autoComplete="tel-national"
                          required
                          value={mobile}
                          onChange={(e) => handleMobileInputChange(e.target.value)}
                          placeholder={t('mobilePh')}
                          aria-label={`+88 ${t('mobile')}`}
                          className="w-full pl-3.5 pr-16 py-2.5 text-sm font-mono bg-transparent text-slate-900 dark:text-white focus:outline-none"
                        />
                        <div className="absolute right-3 flex items-center gap-1.5 pointer-events-none">
                          {mobileCheckLoading ? (
                            <Loader2
                              className="w-4 h-4 animate-spin text-emerald-600 dark:text-emerald-400"
                              aria-hidden="true"
                            />
                          ) : (
                            <span
                              className={`text-xs font-mono tabular-nums ${
                                mobile.length === 11 &&
                                mobile.startsWith('01') &&
                                mobileCheckState?.status !== 'invalid'
                                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {mobile.length}/11
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  {getActiveStepFieldError(1, 'mobile') && !mobileCheckState && !mobileCheckLoading && (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'mobile')}
                    </p>
                  )}
                  {mobileCheckLoading && (
                    <div className="mt-2 p-2.5 rounded-xl bg-slate-50/90 dark:bg-slate-900/60 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
                      <Loader2
                        className="w-3.5 h-3.5 animate-spin text-emerald-600 dark:text-emerald-400 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{t('checkingNumber')}</span>
                    </div>
                  )}
                  <AnimatePresence>
                    {!mobileCheckLoading && mobileCheckState && (
                      <motion.div
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        className={`mt-2 p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
                          mobileCheckState.status === 'listed'
                            ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/85 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200'
                            : mobileCheckState.status === 'not_listed'
                              ? 'border-amber-200 dark:border-amber-800/70 bg-amber-50/85 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200'
                              : 'border-rose-200 dark:border-rose-800/70 bg-rose-50/85 dark:bg-rose-950/35 text-rose-800 dark:text-rose-300'
                        }`}
                      >
                        {mobileCheckState.status === 'listed' ? (
                          <CheckCircle2
                            className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400"
                            aria-hidden="true"
                          />
                        ) : (
                          <AlertCircle
                            className={`w-4 h-4 shrink-0 mt-0.5 ${
                              mobileCheckState.status === 'not_listed'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                        <div className="space-y-0.5 leading-relaxed">
                          {mobileCheckState.status === 'listed' && (
                            <>
                              <p className="font-semibold">
                                {t('mobileCheckListedTitle')}
                                {mobileCheckState.normalizedMobile
                                  ? ` (+88${mobileCheckState.normalizedMobile})`
                                  : ''}
                              </p>
                              <p className="text-xs opacity-90">{t('mobileCheckListedDesc')}</p>
                            </>
                          )}
                          {mobileCheckState.status === 'not_listed' && (
                            <>
                              <p className="font-semibold">
                                {t('mobileCheckNotListedTitle')}
                                {mobileCheckState.normalizedMobile
                                  ? ` (+88${mobileCheckState.normalizedMobile})`
                                  : ''}
                              </p>
                              <p className="text-xs opacity-90">{t('mobileCheckNotListedDesc')}</p>
                            </>
                          )}
                          {mobileCheckState.status === 'already_registered' && (
                            <>
                              <p className="font-semibold">
                                {t('mobileCheckAlreadyRegisteredTitle')}
                                {mobileCheckState.normalizedMobile
                                  ? ` (+88${mobileCheckState.normalizedMobile})`
                                  : ''}
                              </p>
                              <p className="text-xs opacity-90">
                                {t('mobileCheckAlreadyRegisteredDesc')}
                              </p>
                            </>
                          )}
                          {mobileCheckState.status === 'must_start_01' && (
                            <p className="font-medium">{t('mobileMustStartWith01')}</p>
                          )}
                          {mobileCheckState.status === 'invalid' && (
                            <p className="font-medium">{t('mobileInvalidFormat')}</p>
                          )}
                          {mobileCheckState.status === 'error' && (
                            <p className="font-medium">
                              {mobileCheckState.errorMessage || t('mobileCheckFailed')}
                            </p>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <div>
                  <label
                    htmlFor="signup-password"
                    className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {t('passwordMin')} <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="signup-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t('passwordCreatePh')}
                      className={`w-full pl-3.5 pr-10 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                        getActiveStepFieldError(1, 'password')
                          ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                          : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? t('hidePassword') : t('showPassword')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {getActiveStepFieldError(1, 'password') && (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'password')}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="signup-confirm-password"
                    className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {t('confirmPassword')} <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="signup-confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder={t('confirmPasswordPh')}
                      className={`w-full pl-3.5 pr-10 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                        passwordsMismatch || Boolean(getActiveStepFieldError(1, 'confirmPassword'))
                          ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                          : passwordsMatch
                            ? 'border-emerald-400 dark:border-emerald-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                            : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={showConfirmPassword ? t('hidePassword') : t('showPassword')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {passwordsMatch && (
                    <p className="mt-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{t('passwordsMatch')}</span>
                    </p>
                  )}
                  {passwordsMismatch ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400 inline-flex items-center gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{t('passwordsMismatch')}</span>
                    </p>
                  ) : getActiveStepFieldError(1, 'confirmPassword') ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'confirmPassword')}
                    </p>
                  ) : null}
                </div>

                {/* Live Password Strength Meter & Rules Checklist */}
                <div className="sm:col-span-2 lg:col-span-3 p-3.5 sm:p-4 rounded-xl bg-slate-50/85 dark:bg-slate-950/60 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {t('strengthLabel')}
                    </span>
                    {passwordStrength.level !== 'empty' && (
                      <span
                        className={`font-semibold ${
                          passwordStrength.level === 'weak'
                            ? 'text-rose-600 dark:text-rose-400'
                            : passwordStrength.level === 'fair'
                              ? 'text-amber-600 dark:text-amber-400'
                              : passwordStrength.level === 'good'
                                ? 'text-teal-700 dark:text-teal-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {passwordStrength.level === 'weak'
                          ? t('strengthWeak')
                          : passwordStrength.level === 'fair'
                            ? t('strengthFair')
                            : passwordStrength.level === 'good'
                              ? t('strengthGood')
                              : t('strengthStrong')}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                    {[1, 2, 3, 4].map((segment) => {
                      const active = passwordStrength.score >= segment;
                      const barColor = !active
                        ? 'bg-slate-200 dark:bg-slate-800'
                        : passwordStrength.level === 'weak'
                          ? 'bg-rose-500'
                          : passwordStrength.level === 'fair'
                            ? 'bg-amber-500'
                            : passwordStrength.level === 'good'
                              ? 'bg-teal-500'
                              : 'bg-emerald-600';
                      return (
                        <div
                          key={segment}
                          className={`h-1.5 rounded-full transition-colors duration-200 ${barColor}`}
                        />
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-0.5 text-xs">
                    {[
                      { ok: passwordStrength.checks.minLength, label: t('ruleMin8') },
                      { ok: passwordStrength.checks.hasUppercase, label: t('ruleUpper') },
                      { ok: passwordStrength.checks.hasLowercase, label: t('ruleLower') },
                      { ok: passwordStrength.checks.hasNumber, label: t('ruleNumber') },
                      { ok: passwordStrength.checks.hasSpecial, label: t('ruleSpecial') },
                    ].map((rule) => (
                      <span
                        key={rule.label}
                        className={`inline-flex items-center gap-1 transition-colors ${
                          rule.ok
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Check
                          className={`w-3 h-3 shrink-0 ${
                            rule.ok ? 'opacity-100' : 'opacity-35'
                          }`}
                          aria-hidden="true"
                        />
                        <span>{rule.label}</span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="pt-5 border-t border-slate-200/75 dark:border-slate-800/75 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('fatherName')} <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={fatherName}
                    onChange={(e) => setFatherName(e.target.value)}
                    placeholder={t('fatherNamePh')}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      containsBanglaScript(fatherName) || getActiveStepFieldError(1, 'fatherName')
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  />
                  {containsBanglaScript(fatherName) ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {t('errEnglishOnlyHint')}
                    </p>
                  ) : getActiveStepFieldError(1, 'fatherName') ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'fatherName')}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('fatherNameBn')}
                  </label>
                  <input
                    type="text"
                    value={fatherNameBn}
                    onChange={(e) => setFatherNameBn(e.target.value)}
                    placeholder={t('fatherNameBnPh')}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      containsLatinLetters(fatherNameBn) || getActiveStepFieldError(1, 'fatherNameBn')
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  />
                  {containsLatinLetters(fatherNameBn) ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {t('errBanglaOnlyHint')}
                    </p>
                  ) : getActiveStepFieldError(1, 'fatherNameBn') ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'fatherNameBn')}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('motherName')} <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={motherName}
                    onChange={(e) => setMotherName(e.target.value)}
                    placeholder={t('motherNamePh')}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      containsBanglaScript(motherName) || getActiveStepFieldError(1, 'motherName')
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  />
                  {containsBanglaScript(motherName) ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {t('errEnglishOnlyHint')}
                    </p>
                  ) : getActiveStepFieldError(1, 'motherName') ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'motherName')}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('motherNameBn')}
                  </label>
                  <input
                    type="text"
                    value={motherNameBn}
                    onChange={(e) => setMotherNameBn(e.target.value)}
                    placeholder={t('motherNameBnPh')}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      containsLatinLetters(motherNameBn) || getActiveStepFieldError(1, 'motherNameBn')
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  />
                  {containsLatinLetters(motherNameBn) ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {t('errBanglaOnlyHint')}
                    </p>
                  ) : getActiveStepFieldError(1, 'motherNameBn') ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'motherNameBn')}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('dob')} <span className="text-red-500">*</span>
                  </label>
                  <DateInput
                    required
                    value={dateOfBirth}
                    onChange={setDateOfBirth}
                    className={`w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      getActiveStepFieldError(1, 'dateOfBirth')
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  />
                  {getActiveStepFieldError(1, 'dateOfBirth') && (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'dateOfBirth')}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('gender')} <span className="text-red-500">*</span>
                  </label>
                  <select
                    required
                    value={gender}
                    onChange={(e) =>
                      handleApplicantGenderChange(e.target.value as '' | MemberGender)
                    }
                    className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      getActiveStepFieldError(1, 'gender')
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  >
                    <option value="">{t('selectGender')}</option>
                    <option value="male">{t('male')}</option>
                    <option value="female">{t('female')}</option>
                    <option value="other">{t('other')}</option>
                  </select>
                  {getActiveStepFieldError(1, 'gender') && (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'gender')}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('maritalStatus')} <span className="text-red-500">*</span>
                  </label>
                  <select
                    required
                    value={maritalStatus}
                    onChange={(e) => {
                      const next = e.target.value as '' | MaritalStatus;
                      setMaritalStatus(next);
                      if (next === 'single' || next === '') {
                        setSpouseName('');
                        setSpouseNameBn('');
                      }
                    }}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      getActiveStepFieldError(1, 'maritalStatus')
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  >
                    <option value="">{t('selectMaritalStatus')}</option>
                    <option value="single">{t('maritalSingle')}</option>
                    <option value="married">{t('maritalMarried')}</option>
                    <option value="widowed">{t('maritalWidowed')}</option>
                    <option value="divorced">{t('maritalDivorced')}</option>
                  </select>
                  {getActiveStepFieldError(1, 'maritalStatus') && (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'maritalStatus')}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('nid')} <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    inputMode="numeric"
                    value={nid}
                    onChange={(e) => setNid(e.target.value)}
                    placeholder={t('nidPh')}
                    className={`w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      containsBanglaScript(nid) ||
                      getActiveStepFieldError(1, 'nid') ||
                      (nid.trim().length > 0 && !isValidNidNumber(nid))
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : isValidNidNumber(nid)
                          ? 'border-emerald-400 dark:border-emerald-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                          : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  />
                  {containsBanglaScript(nid) ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {t('errEnglishOnlyHint')}
                    </p>
                  ) : getActiveStepFieldError(1, 'nid') ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(1, 'nid')}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {t('nidFormatHint')}
                    </p>
                  )}
                </div>

                {maritalStatus && maritalStatus !== 'single' && (
                  <div className="sm:col-span-2 lg:col-span-4 grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                    <div>
                      <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        {t('spouseName')}{' '}
                        {maritalStatus === 'married' ? (
                          <span className="text-red-500">*</span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400 font-normal">
                            {t('optional')}
                          </span>
                        )}
                      </label>
                      <input
                        type="text"
                        required={maritalStatus === 'married'}
                        value={spouseName}
                        onChange={(e) => setSpouseName(e.target.value)}
                        placeholder={t('spouseNamePh')}
                        className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                          containsBanglaScript(spouseName) || getActiveStepFieldError(1, 'spouseName')
                            ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                            : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                        }`}
                      />
                      {containsBanglaScript(spouseName) ? (
                        <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                          {t('errEnglishOnlyHint')}
                        </p>
                      ) : getActiveStepFieldError(1, 'spouseName') ? (
                        <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                          {getActiveStepFieldError(1, 'spouseName')}
                        </p>
                      ) : null}
                    </div>

                    <div>
                      <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        {t('spouseNameBn')}
                      </label>
                      <input
                        type="text"
                        value={spouseNameBn}
                        onChange={(e) => setSpouseNameBn(e.target.value)}
                        placeholder={t('spouseNameBnPh')}
                        className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                          containsLatinLetters(spouseNameBn) || getActiveStepFieldError(1, 'spouseNameBn')
                            ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                            : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                        }`}
                      />
                      {containsLatinLetters(spouseNameBn) ? (
                        <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                          {t('errBanglaOnlyHint')}
                        </p>
                      ) : getActiveStepFieldError(1, 'spouseNameBn') ? (
                        <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                          {getActiveStepFieldError(1, 'spouseNameBn')}
                        </p>
                      ) : null}
                    </div>
                  </div>
                )}
              </div>
              </div>
            </section>

            {/* Section 2: Employment & Bank Info */}
            <section
              id="signup-section-2"
              className={`scroll-mt-24 rounded-2xl border border-t-4 border-t-sky-600 dark:border-t-sky-500 bg-white/96 dark:bg-slate-900/94 backdrop-blur-xl shadow-sm overflow-hidden transition-colors ${
                stepAttempted[2] && !section2CardReady
                  ? 'border-rose-300 dark:border-rose-800 ring-1 ring-rose-300/70 dark:ring-rose-800/60'
                  : 'border-slate-200/90 dark:border-slate-800/90'
              }`}
            >
              <div className="px-4 sm:px-8 py-4 sm:py-5 border-b border-sky-200/70 dark:border-sky-900/50 bg-sky-50/65 dark:bg-sky-950/35 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-sky-600/15 dark:bg-sky-500/20 border border-sky-500/30 flex items-center justify-center text-sky-700 dark:text-sky-300 shrink-0">
                    <Briefcase className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                      {t('sec2')}
                    </h2>
                    <p className="text-[13px] text-slate-600 dark:text-slate-400 mt-0.5">
                      {t('sec2Sub')}
                    </p>
                  </div>
                </div>
                <div className="shrink-0">
                  {section2CardReady ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100/90 dark:bg-emerald-900/50 text-xs font-semibold text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('stepCompleted')}</span>
                    </span>
                  ) : stepAttempted[2] ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-xs font-semibold text-rose-700 dark:text-rose-300 whitespace-nowrap">
                      <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('partIssuesBadge', { count: section2CardIssues.length })}</span>
                    </span>
                  ) : (
                    <span className="text-xs font-mono font-bold text-sky-700/75 dark:text-sky-400/80 tabular-nums">
                      02 / 05
                    </span>
                  )}
                </div>
              </div>
              <div className="p-4 sm:p-8 space-y-5 sm:space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">

                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('occupation')} <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={occupation}
                    onChange={(e) => setOccupation(e.target.value)}
                    placeholder={t('occupationPh')}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      containsBanglaScript(occupation) || getActiveStepFieldError(2, 'occupation')
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  />
                  {containsBanglaScript(occupation) ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {t('errEnglishOnlyHint')}
                    </p>
                  ) : getActiveStepFieldError(2, 'occupation') ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(2, 'occupation')}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('company')} <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={companyOrganization}
                    onChange={(e) => setCompanyOrganization(e.target.value)}
                    placeholder={t('companyPh')}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                      containsBanglaScript(companyOrganization) || getActiveStepFieldError(2, 'companyOrganization')
                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                    }`}
                  />
                  {containsBanglaScript(companyOrganization) ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {t('errEnglishOnlyHint')}
                    </p>
                  ) : getActiveStepFieldError(2, 'companyOrganization') ? (
                    <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(2, 'companyOrganization')}
                    </p>
                  ) : null}
                </div>
              </div>

              {/* Primary Transaction Bank Info */}
              <div className="rounded-xl bg-emerald-50/45 dark:bg-emerald-950/20 p-3.5 sm:p-5 space-y-4">
                <div className="flex items-start gap-2.5 min-w-0 border-b border-emerald-200/60 dark:border-emerald-900/40 pb-3">
                  <div className="w-8 h-8 rounded-lg bg-emerald-600/10 dark:bg-emerald-500/15 flex items-center justify-center text-emerald-700 dark:text-emerald-400 shrink-0">
                    <Landmark className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1 text-sm font-bold text-slate-900 dark:text-slate-100">
                      <span>{t('bankSectionTitle')}</span>
                      <span className="text-red-500">*</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {t('bankSectionSub')}
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
                    <BangladeshBankBranchFields
                      bankName={bankName}
                      branchName={branchName}
                      onBankNameChange={setBankName}
                      onBranchNameChange={setBranchName}
                      required
                      idPrefix="signup"
                      resetTrigger={bankResetTrigger}
                    />
                  </div>
                  {(getActiveStepFieldError(2, 'bankName') || getActiveStepFieldError(2, 'branchName')) && (
                    <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(2, 'bankName') || getActiveStepFieldError(2, 'branchName')}
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                    <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="signup-account-name"
                        className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300"
                      >
                        {t('accountNameLabel')} <span className="text-red-500">*</span>
                      </label>
                      {name.trim() && (
                        <button
                          type="button"
                          onClick={() => setAccountName(name.trim())}
                          className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          {t('sameAsFullName')}
                        </button>
                      )}
                    </div>
                    <input
                      id="signup-account-name"
                      type="text"
                      required
                      value={accountName}
                      onChange={(e) => setAccountName(e.target.value)}
                      placeholder={t('accountNamePh')}
                      className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                        containsBanglaScript(accountName) || getActiveStepFieldError(2, 'accountName')
                          ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                          : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                      }`}
                    />
                    {containsBanglaScript(accountName) ? (
                      <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                        {t('errEnglishOnlyHint')}
                      </p>
                    ) : getActiveStepFieldError(2, 'accountName') ? (
                      <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                        {getActiveStepFieldError(2, 'accountName')}
                      </p>
                    ) : null}
                  </div>

                  <div>
                    <label
                      htmlFor="signup-account-no"
                      className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {t('accountNoLabel')} <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="signup-account-no"
                      type="text"
                      required
                      value={accountNo}
                      onChange={(e) => setAccountNo(e.target.value)}
                      placeholder={t('accountNoPh')}
                      className={`w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                        containsBanglaScript(accountNo) ||
                        getActiveStepFieldError(2, 'accountNo') ||
                        (accountNo.trim().length > 0 && !isValidBankAccountNumber(accountNo))
                          ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                          : isValidBankAccountNumber(accountNo)
                            ? 'border-emerald-400 dark:border-emerald-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                            : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                      }`}
                    />
                    {containsBanglaScript(accountNo) ? (
                      <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                        {t('errEnglishOnlyHint')}
                      </p>
                    ) : getActiveStepFieldError(2, 'accountNo') ? (
                      <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                        {getActiveStepFieldError(2, 'accountNo')}
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {t('accountNoHint')}
                      </p>
                    )}
                  </div>
                </div>
                </div>
              </div>

              {/* Optional Social Media Profiles (WhatsApp, Facebook, LinkedIn) */}
              <div className="rounded-xl bg-slate-50/70 dark:bg-slate-950/50 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowSocialSection((prev) => !prev)}
                  aria-expanded={
                    showSocialSection ||
                    Boolean(
                      getActiveStepFieldError(2, 'whatsapp') ||
                        getActiveStepFieldError(2, 'facebook') ||
                        getActiveStepFieldError(2, 'linkedin')
                    )
                  }
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-900/60 transition-colors"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Globe
                      className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
                        <span>{t('socialToggleTitle')}</span>
                        <span className="font-normal text-slate-500 dark:text-slate-400">
                          {t('optional')}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t('socialToggleSub')}
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0 whitespace-nowrap">
                    <span>{showSocialSection ? t('hideSocialBtn') : t('addSocialBtn')}</span>
                    <ChevronDown
                      className={`w-4 h-4 transition-transform duration-200 ${
                        showSocialSection ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </span>
                </button>

                <AnimatePresence initial={false}>
                  {(showSocialSection ||
                    Boolean(
                      getActiveStepFieldError(2, 'whatsapp') ||
                        getActiveStepFieldError(2, 'facebook') ||
                        getActiveStepFieldError(2, 'linkedin')
                    )) && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="overflow-hidden"
                    >
                      <div className="px-4 pb-4 pt-3 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <label
                              htmlFor="signup-whatsapp"
                              className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300"
                            >
                              {t('whatsappLabel')}
                            </label>
                            {mobile.trim() && (
                              <button
                                type="button"
                                onClick={() => setWhatsapp(mobile.trim())}
                                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                              >
                                {t('sameAsMobile')}
                              </button>
                            )}
                          </div>
                          <input
                            id="signup-whatsapp"
                            type="tel"
                            value={whatsapp}
                            onChange={(e) => setWhatsapp(e.target.value)}
                            placeholder={t('whatsappPh')}
                            className={`w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                              containsBanglaScript(whatsapp) ||
                              getActiveStepFieldError(2, 'whatsapp') ||
                              (whatsapp.trim().length > 0 && !isValidOptionalPhoneNumber(whatsapp))
                                ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                                : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                            }`}
                          />
                          {containsBanglaScript(whatsapp) ? (
                            <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                              {t('errEnglishOnlyHint')}
                            </p>
                          ) : getActiveStepFieldError(2, 'whatsapp') ? (
                            <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                              {getActiveStepFieldError(2, 'whatsapp')}
                            </p>
                          ) : null}
                        </div>

                        <div>
                          <label
                            htmlFor="signup-facebook"
                            className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            {t('facebookLabel')}
                          </label>
                          <input
                            id="signup-facebook"
                            type="text"
                            value={facebook}
                            onChange={(e) => setFacebook(e.target.value)}
                            placeholder={t('facebookPh')}
                            className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                              containsBanglaScript(facebook) ||
                              getActiveStepFieldError(2, 'facebook') ||
                              (facebook.trim().length > 0 && !isValidOptionalSocialUrl(facebook, 'facebook'))
                                ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                                : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                            }`}
                          />
                          {containsBanglaScript(facebook) ? (
                            <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                              {t('errEnglishOnlyHint')}
                            </p>
                          ) : getActiveStepFieldError(2, 'facebook') ? (
                            <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                              {getActiveStepFieldError(2, 'facebook')}
                            </p>
                          ) : null}
                        </div>

                        <div>
                          <label
                            htmlFor="signup-linkedin"
                            className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            {t('linkedinLabel')}
                          </label>
                          <input
                            id="signup-linkedin"
                            type="text"
                            value={linkedin}
                            onChange={(e) => setLinkedin(e.target.value)}
                            placeholder={t('linkedinPh')}
                            className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                              containsBanglaScript(linkedin) ||
                              getActiveStepFieldError(2, 'linkedin') ||
                              (linkedin.trim().length > 0 && !isValidOptionalSocialUrl(linkedin, 'linkedin'))
                                ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                                : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                            }`}
                          />
                          {containsBanglaScript(linkedin) ? (
                            <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                              {t('errEnglishOnlyHint')}
                            </p>
                          ) : getActiveStepFieldError(2, 'linkedin') ? (
                            <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                              {getActiveStepFieldError(2, 'linkedin')}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              </div>
            </section>

            {/* Section 3: Teletalk-Style Residential Addresses */}
            <section
              id="signup-section-3"
              className={`scroll-mt-24 rounded-2xl border border-t-4 border-t-amber-600 dark:border-t-amber-500 bg-white/96 dark:bg-slate-900/94 backdrop-blur-xl shadow-sm overflow-hidden transition-colors ${
                stepAttempted[3] && !section3Ready
                  ? 'border-rose-300 dark:border-rose-800 ring-1 ring-rose-300/70 dark:ring-rose-800/60'
                  : 'border-slate-200/90 dark:border-slate-800/90'
              }`}
            >
              <div className="px-4 sm:px-8 py-4 sm:py-5 border-b border-amber-200/70 dark:border-amber-900/50 bg-amber-50/65 dark:bg-amber-950/25 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-amber-600/15 dark:bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-700 dark:text-amber-300 shrink-0">
                    <MapPin className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                      {t('sec3')}
                    </h2>
                    <p className="text-[13px] text-slate-600 dark:text-slate-400 mt-0.5">
                      {t('sec3Sub')}
                    </p>
                  </div>
                </div>
                <div className="shrink-0">
                  {section3Ready ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100/90 dark:bg-emerald-900/50 text-xs font-semibold text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('stepCompleted')}</span>
                    </span>
                  ) : stepAttempted[3] ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-xs font-semibold text-rose-700 dark:text-rose-300 whitespace-nowrap">
                      <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('partIssuesBadge', { count: step3Validation.issues.length })}</span>
                    </span>
                  ) : (
                    <span className="text-xs font-mono font-bold text-amber-700/75 dark:text-amber-400/80 tabular-nums">
                      03 / 05
                    </span>
                  )}
                </div>
              </div>
              <div className="p-4 sm:p-8">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6">
                <div className="space-y-1.5">
                  <BangladeshAddressFields
                    title={t('presentAddress')}
                    idPrefix="present-addr"
                    value={presentAddressDetails}
                    onChange={setPresentAddressDetails}
                  />
                  {getActiveStepFieldError(3, 'presentAddress') && (
                    <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(3, 'presentAddress')}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <BangladeshAddressFields
                    title={t('permanentAddress')}
                    idPrefix="permanent-addr"
                    value={effectivePermanentAddressDetails}
                    onChange={setPermanentAddressDetails}
                    disabled={sameAsPresent}
                    headerRight={
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sameAsPresent}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setSameAsPresent(checked);
                            if (checked) {
                              setPermanentAddressDetails({ ...presentAddressDetails });
                            }
                          }}
                          className="rounded border-slate-300 dark:border-slate-600 dark:bg-slate-900 text-emerald-600 focus:ring-emerald-600"
                        />
                        <span>{t('sameAsPresent')}</span>
                      </label>
                    }
                  />
                  {getActiveStepFieldError(3, 'permanentAddress') && (
                    <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(3, 'permanentAddress')}
                    </p>
                  )}
                </div>
              </div>
              </div>
            </section>

            {/* Section 4: Identity Documents, Photo & Signature */}
            <section
              id="signup-section-4"
              className={`scroll-mt-24 rounded-2xl border border-t-4 border-t-indigo-600 dark:border-t-indigo-500 bg-white/96 dark:bg-slate-900/94 backdrop-blur-xl shadow-sm overflow-hidden transition-colors ${
                stepAttempted[4] && !section4Ready
                  ? 'border-rose-300 dark:border-rose-800 ring-1 ring-rose-300/70 dark:ring-rose-800/60'
                  : 'border-slate-200/90 dark:border-slate-800/90'
              }`}
            >
              <div className="px-4 sm:px-8 py-4 sm:py-5 border-b border-indigo-200/70 dark:border-indigo-900/50 bg-indigo-50/65 dark:bg-indigo-950/35 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-indigo-600/15 dark:bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-700 dark:text-indigo-300 shrink-0">
                    <FileCheck2 className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                      {t('sec4')}
                    </h2>
                    <p className="text-[13px] text-slate-600 dark:text-slate-400 mt-0.5">
                      {t('sec4Sub')}
                    </p>
                  </div>
                </div>
                <div className="shrink-0">
                  {section4Ready ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100/90 dark:bg-emerald-900/50 text-xs font-semibold text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('stepCompleted')}</span>
                    </span>
                  ) : stepAttempted[4] ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-xs font-semibold text-rose-700 dark:text-rose-300 whitespace-nowrap">
                      <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('partIssuesBadge', { count: step4Validation.issues.length })}</span>
                    </span>
                  ) : (
                    <span className="text-xs font-mono font-bold text-indigo-700/75 dark:text-indigo-400/80 tabular-nums">
                      04 / 05
                    </span>
                  )}
                </div>
              </div>
              <div className="p-4 sm:p-8">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                {/* Applicant NID Front & Back Side Scans (Mandatory, Max 2 MB each) */}
                <div className="sm:col-span-2 pt-1 space-y-3 min-w-0">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                      {t('applicantNidSectionTitle')} <span className="text-red-500">*</span>
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {t('applicantNidSectionHint')}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {/* NID Front Side */}
                    <div
                      className={`p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-950/55 space-y-2.5 min-w-0 ${
                        getActiveStepFieldError(4, 'nidFrontUrl')
                          ? 'ring-1 ring-rose-400 dark:ring-rose-700'
                          : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                          {t('nidFrontLabel')} <span className="text-red-500">*</span>
                        </span>
                        {nidFrontUrl && (
                          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 shrink-0">
                            <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('uploaded')}</span>
                          </span>
                        )}
                      </div>

                      {nidFrontUrl ? (
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={nidFrontUrl}
                            alt={t('nidFrontLabel')}
                            referrerPolicy="no-referrer"
                            className="w-24 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0"
                          />
                          <div className="flex flex-col gap-1 min-w-0">
                            <label className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer">
                              <span>{nidFrontUploading ? t('uploading') : t('replaceDoc')}</span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                disabled={nidFrontUploading}
                                onChange={(e) => void handleApplicantNidUpload('front', e)}
                                className="sr-only"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => setNidFrontUrl('')}
                              className="text-left text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                            >
                              {tCommon('remove')}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <label className="flex flex-col items-center justify-center gap-1.5 py-4 px-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 cursor-pointer text-center transition-colors">
                          {nidFrontUploading ? (
                            <Loader2 className="w-5 h-5 text-emerald-600 animate-spin" />
                          ) : (
                            <ImagePlus className="w-5 h-5 text-slate-400" aria-hidden="true" />
                          )}
                          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            {nidFrontUploading ? t('uploadingToCloud') : t('chooseNidFront')}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {t('maxTwoMbHint')}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            disabled={nidFrontUploading}
                            onChange={(e) => void handleApplicantNidUpload('front', e)}
                            className="sr-only"
                          />
                        </label>
                      )}
                      {getActiveStepFieldError(4, 'nidFrontUrl') && (
                        <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                          {getActiveStepFieldError(4, 'nidFrontUrl')}
                        </p>
                      )}
                    </div>

                    {/* NID Back Side */}
                    <div
                      className={`p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-950/55 space-y-2.5 min-w-0 ${
                        getActiveStepFieldError(4, 'nidBackUrl')
                          ? 'ring-1 ring-rose-400 dark:ring-rose-700'
                          : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                          {t('nidBackLabel')} <span className="text-red-500">*</span>
                        </span>
                        {nidBackUrl && (
                          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 shrink-0">
                            <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('uploaded')}</span>
                          </span>
                        )}
                      </div>

                      {nidBackUrl ? (
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={nidBackUrl}
                            alt={t('nidBackLabel')}
                            referrerPolicy="no-referrer"
                            className="w-24 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0"
                          />
                          <div className="flex flex-col gap-1 min-w-0">
                            <label className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer">
                              <span>{nidBackUploading ? t('uploading') : t('replaceDoc')}</span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                disabled={nidBackUploading}
                                onChange={(e) => void handleApplicantNidUpload('back', e)}
                                className="sr-only"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => setNidBackUrl('')}
                              className="text-left text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                            >
                              {tCommon('remove')}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <label className="flex flex-col items-center justify-center gap-1.5 py-4 px-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 cursor-pointer text-center transition-colors">
                          {nidBackUploading ? (
                            <Loader2 className="w-5 h-5 text-emerald-600 animate-spin" />
                          ) : (
                            <ImagePlus className="w-5 h-5 text-slate-400" aria-hidden="true" />
                          )}
                          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            {nidBackUploading ? t('uploadingToCloud') : t('chooseNidBack')}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {t('maxTwoMbHint')}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            disabled={nidBackUploading}
                            onChange={(e) => void handleApplicantNidUpload('back', e)}
                            className="sr-only"
                          />
                        </label>
                      )}
                      {getActiveStepFieldError(4, 'nidBackUrl') && (
                        <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                          {getActiveStepFieldError(4, 'nidBackUrl')}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Member Photo (Not required when female) */}
                <div
                  className={`p-3.5 sm:p-4 rounded-xl bg-slate-50/80 dark:bg-slate-950/55 space-y-3 ${
                    getActiveStepFieldError(4, 'photoUrl')
                      ? 'ring-1 ring-rose-400 dark:ring-rose-700'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      {t('memberPhoto')}{' '}
                      {gender === 'female' ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-normal">
                          {t('notNeededFemale')}
                        </span>
                      ) : (
                        <span className="text-red-500">*</span>
                      )}
                    </span>
                    {photoUrl && gender !== 'female' && (
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                        <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('uploaded')}</span>
                      </span>
                    )}
                  </div>

                  {gender === 'female' ? (
                    <div className="py-5 px-3 rounded-xl border border-dashed border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 text-xs text-emerald-800 dark:text-emerald-300 text-center">
                      {t('femaleMemberPhotoExempt')}
                    </div>
                  ) : photoUrl ? (
                    <div className="flex items-center gap-3">
                      <img
                        src={photoUrl}
                        alt={t('memberPhoto')}
                        referrerPolicy="no-referrer"
                        className="w-16 h-16 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                      <label className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer">
                        <span>{photoUploading ? t('uploading') : t('replacePhoto')}</span>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={photoUploading}
                          onChange={(e) => void handlePhotoUpload(e)}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  ) : (
                    <label className="flex flex-col items-center justify-center gap-2 py-5 px-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 cursor-pointer text-center transition-colors">
                      {photoUploading ? (
                        <Loader2 className="w-5 h-5 text-emerald-600 animate-spin" />
                      ) : (
                        <ImagePlus className="w-5 h-5 text-slate-400" aria-hidden="true" />
                      )}
                      <span className="text-xs text-slate-600 dark:text-slate-400">
                        {photoUploading ? t('uploadingToCloud') : t('chooseMemberPhoto')}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={photoUploading}
                        onChange={(e) => void handlePhotoUpload(e)}
                        className="sr-only"
                      />
                    </label>
                  )}
                  {getActiveStepFieldError(4, 'photoUrl') && (
                    <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      {getActiveStepFieldError(4, 'photoUrl')}
                    </p>
                  )}
                </div>

                {/* Applicant Signature 300x80 px (Required) */}
                <div
                  className={`p-3.5 sm:p-4 rounded-xl bg-slate-50/80 dark:bg-slate-950/55 space-y-3 ${
                    getActiveStepFieldError(4, 'signatureUrl')
                      ? 'ring-1 ring-rose-400 dark:ring-rose-700'
                      : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      {t('signatureLabel')} <span className="text-red-500">*</span>
                    </span>
                    {signatureUrl && (
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                        <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('signatureVerifiedBadge')}</span>
                      </span>
                    )}
                  </div>

                  {pendingSignature ? (
                    <div className="p-3.5 rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/75 dark:bg-amber-950/30 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                          <span>
                            {t('signatureDimMismatch', {
                              width: pendingSignature.width,
                              height: pendingSignature.height,
                            })}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPendingSignature(null)}
                          aria-label={tCommon('cancel')}
                          className="p-1 rounded-lg text-amber-800 dark:text-amber-300 hover:bg-amber-200/50 dark:hover:bg-amber-900/50 cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                        <div className="w-[300px] max-w-full h-[80px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden p-1 shrink-0">
                          <img
                            src={pendingSignature.previewUrl}
                            alt={t('signatureLabel')}
                            className="max-w-full max-h-full object-contain"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={signatureUploading}
                            onClick={() => void handleAutoResizeSignature()}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                          >
                            {signatureUploading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>
                              {signatureUploading ? t('uploading') : t('autoResizeUpload')}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={signatureUploading}
                            onClick={() => setPendingSignature(null)}
                            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-900 cursor-pointer"
                          >
                            {tCommon('cancel')}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : signatureUrl ? (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                      <div className="w-[300px] max-w-full h-[80px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden shrink-0">
                        <img
                          src={signatureUrl}
                          alt={t('signatureLabel')}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain"
                        />
                      </div>
                      <div className="flex flex-wrap sm:flex-col gap-2 sm:gap-1">
                        <label className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer">
                          <span>{signatureUploading ? t('uploading') : t('replaceSignature')}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/jpg"
                            disabled={signatureUploading}
                            onChange={handleSignatureSelect}
                            className="sr-only"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => setSignatureUrl('')}
                          className="text-left text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                        >
                          {tCommon('remove')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <label className="flex flex-col sm:flex-row items-center justify-center gap-3 py-4 px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 cursor-pointer text-center sm:text-left transition-colors">
                      <div className="w-[150px] h-[40px] rounded-lg border border-dashed border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 flex items-center justify-center gap-1.5 text-xs font-mono text-slate-400 shrink-0">
                        {signatureUploading ? (
                          <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                        ) : (
                          <>
                            <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>300 × 80 px</span>
                          </>
                        )}
                      </div>
                      <span className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300">
                        {signatureUploading ? t('uploadingToCloud') : t('chooseSignature')}
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/jpg"
                        disabled={signatureUploading}
                        onChange={handleSignatureSelect}
                        className="sr-only"
                      />
                    </label>
                  )}
                      {getActiveStepFieldError(4, 'signatureUrl') && (
                        <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                          {getActiveStepFieldError(4, 'signatureUrl')}
                        </p>
                      )}
                    </div>
                  </div>
                  {getActiveStepFieldError(4, 'uploads') && (
                    <div className="mt-4 p-3 rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/35 text-xs font-medium text-amber-900 dark:text-amber-200 flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                      <span>{getActiveStepFieldError(4, 'uploads')}</span>
                    </div>
                  )}
                </div>
              </section>

            {/* Section 5: Nominee Information */}
            <section
              id="signup-section-5"
              className={`scroll-mt-24 rounded-2xl border border-t-4 border-t-teal-600 dark:border-t-teal-500 bg-white/96 dark:bg-slate-900/94 backdrop-blur-xl shadow-sm overflow-hidden transition-colors ${
                stepAttempted[5] && !section5Ready
                  ? 'border-rose-300 dark:border-rose-800 ring-1 ring-rose-300/70 dark:ring-rose-800/60'
                  : 'border-slate-200/90 dark:border-slate-800/90'
              }`}
            >
              <div className="px-4 sm:px-8 py-4 sm:py-5 border-b border-teal-200/70 dark:border-teal-900/50 bg-teal-50/65 dark:bg-teal-950/35 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-teal-600/15 dark:bg-teal-500/20 border border-teal-500/30 flex items-center justify-center text-teal-700 dark:text-teal-300 shrink-0">
                    <Users className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                      {t('sec5')}
                    </h2>
                    <p className="text-[13px] text-slate-600 dark:text-slate-400 mt-0.5">
                      {t('sec5SingleSub')}
                    </p>
                  </div>
                </div>
                <div className="shrink-0">
                  {section5Ready ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100/90 dark:bg-emerald-900/50 text-xs font-semibold text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('stepCompleted')}</span>
                    </span>
                  ) : stepAttempted[5] ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-xs font-semibold text-rose-700 dark:text-rose-300 whitespace-nowrap">
                      <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('partIssuesBadge', { count: step5Validation.issues.length })}</span>
                    </span>
                  ) : (
                    <span className="text-xs font-mono font-bold text-teal-700/75 dark:text-teal-400/80 tabular-nums">
                      05 / 05
                    </span>
                  )}
                </div>
              </div>
              <div className="p-4 sm:p-8">
              <div className="space-y-4">
                <AnimatePresence initial={false}>
                  {nominees.slice(0, 1).map((nominee, idx) => (
                    <motion.div
                      key={nominee.id}
                      layout
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                      className="space-y-5"
                    >
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
                      <div>
                        <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                          {t('nomineeName')} <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={nominee.name}
                          onChange={(e) => updateNomineeField(idx, 'name', e.target.value)}
                          placeholder={t('fullNamePh')}
                          className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                            containsBanglaScript(nominee.name) ||
                            getActiveStepFieldError(5, 'nomineeName')
                              ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                              : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                          }`}
                        />
                        {containsBanglaScript(nominee.name) ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {t('errEnglishOnlyHint')}
                          </p>
                        ) : getActiveStepFieldError(5, 'nomineeName') ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {getActiveStepFieldError(5, 'nomineeName')}
                          </p>
                        ) : null}
                      </div>

                      <div>
                        <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                          {t('nomineeNameBn')}
                        </label>
                        <input
                          type="text"
                          value={nominee.nameBn}
                          onChange={(e) => updateNomineeField(idx, 'nameBn', e.target.value)}
                          placeholder={t('nomineeNameBnPh')}
                          className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                            containsLatinLetters(nominee.nameBn) ||
                            getActiveStepFieldError(5, 'nomineeNameBn')
                              ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                              : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                          }`}
                        />
                        {containsLatinLetters(nominee.nameBn) ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {t('errBanglaOnlyHint')}
                          </p>
                        ) : getActiveStepFieldError(5, 'nomineeNameBn') ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {getActiveStepFieldError(5, 'nomineeNameBn')}
                          </p>
                        ) : null}
                      </div>

                      <div>
                        <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                          {t('dob')} <span className="text-red-500">*</span>
                        </label>
                        <DateInput
                          required
                          value={nominee.dateOfBirth}
                          onChange={(val) => updateNomineeField(idx, 'dateOfBirth', val)}
                          className={`w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                            getActiveStepFieldError(5, 'nomineeDateOfBirth')
                              ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                              : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                          }`}
                        />
                        {getActiveStepFieldError(5, 'nomineeDateOfBirth') && (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {getActiveStepFieldError(5, 'nomineeDateOfBirth')}
                          </p>
                        )}
                      </div>

                      <div>
                        <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                          {t('gender')} <span className="text-red-500">*</span>
                        </label>
                        <select
                          required
                          value={nominee.gender}
                          onChange={(e) =>
                            updateNomineeField(idx, 'gender', e.target.value as '' | NomineeGender)
                          }
                          className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                            getActiveStepFieldError(5, 'nomineeGender')
                              ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                              : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                          }`}
                        >
                          <option value="">{t('selectGender')}</option>
                          <option value="male">{t('male')}</option>
                          <option value="female">{t('female')}</option>
                          <option value="other">{t('other')}</option>
                        </select>
                        {getActiveStepFieldError(5, 'nomineeGender') && (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {getActiveStepFieldError(5, 'nomineeGender')}
                          </p>
                        )}
                      </div>

                      <div>
                        <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                          {t('occupation')} <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={nominee.occupation}
                          onChange={(e) => updateNomineeField(idx, 'occupation', e.target.value)}
                          placeholder={t('nomineeOccupationPh')}
                          className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                            containsBanglaScript(nominee.occupation) ||
                            getActiveStepFieldError(5, 'nomineeOccupation')
                              ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                              : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                          }`}
                        />
                        {containsBanglaScript(nominee.occupation) ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {t('errEnglishOnlyHint')}
                          </p>
                        ) : getActiveStepFieldError(5, 'nomineeOccupation') ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {getActiveStepFieldError(5, 'nomineeOccupation')}
                          </p>
                        ) : null}
                      </div>

                      <div>
                        <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                          {t('relation')} <span className="text-red-500">*</span>
                        </label>
                        {(() => {
                          const relationOptions = getLogicalRelationOptions(nominee.gender, gender);
                          return (
                            <div className="space-y-2">
                              <select
                                required
                                disabled={!nominee.gender}
                                value={nominee.relation}
                                onChange={(e) =>
                                  updateNomineeField(idx, 'relation', e.target.value)
                                }
                                className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 disabled:opacity-60 disabled:cursor-not-allowed ${
                                  getActiveStepFieldError(5, 'nomineeRelation')
                                    ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                                    : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                                }`}
                              >
                                <option value="">
                                  {nominee.gender
                                    ? t('selectRelation')
                                    : t('selectGenderFirst')}
                                </option>
                                {relationOptions.map((relKey) => (
                                  <option key={relKey} value={relKey}>
                                    {t(`nomineeRelations.${relKey}`)}
                                  </option>
                                ))}
                                {nominee.gender && (
                                  <option value={OTHER_RELATION_VALUE}>
                                    {t('nomineeRelations.Other')}
                                  </option>
                                )}
                              </select>
                              {nominee.relation === OTHER_RELATION_VALUE && (
                                <>
                                  <input
                                    type="text"
                                    required
                                    value={nominee.customRelation}
                                    onChange={(e) =>
                                      updateNomineeField(idx, 'customRelation', e.target.value)
                                    }
                                    placeholder={t('customRelationPh')}
                                    className={`w-full px-3.5 py-2 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                                      containsBanglaScript(nominee.customRelation)
                                        ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                                        : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                                    }`}
                                  />
                                  {containsBanglaScript(nominee.customRelation) && (
                                    <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                                      {t('errEnglishOnlyHint')}
                                    </p>
                                  )}
                                </>
                              )}
                              {getActiveStepFieldError(5, 'nomineeRelation') && (
                                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                                  {getActiveStepFieldError(5, 'nomineeRelation')}
                                </p>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      <div>
                        <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                          {t('nidBirthReg')} <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={nominee.nidOrBirthReg}
                          onChange={(e) => updateNomineeField(idx, 'nidOrBirthReg', e.target.value)}
                          placeholder={t('nidBirthRegPh')}
                          className={`w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                            containsBanglaScript(nominee.nidOrBirthReg) ||
                            getActiveStepFieldError(5, 'nomineeNidOrBirthReg') ||
                            (nominee.nidOrBirthReg.trim().length > 0 &&
                              !isValidNomineeIdNumber(nominee.nidOrBirthReg, nominee.identityDocType))
                              ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                              : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                          }`}
                        />
                        {containsBanglaScript(nominee.nidOrBirthReg) ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {t('errEnglishOnlyHint')}
                          </p>
                        ) : getActiveStepFieldError(5, 'nomineeNidOrBirthReg') ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {getActiveStepFieldError(5, 'nomineeNidOrBirthReg')}
                          </p>
                        ) : nominee.nidOrBirthReg.trim().length > 0 &&
                          !isValidNomineeIdNumber(nominee.nidOrBirthReg, nominee.identityDocType) ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {t('nidFormatHint')}
                          </p>
                        ) : null}
                      </div>

                      <div>
                        <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                          {t('nomineeMobile')}{' '}
                          <span className="text-slate-500 dark:text-slate-400 font-normal">
                            {t('ifAvailable')}
                          </span>
                        </label>
                        <input
                          type="tel"
                          value={nominee.mobile}
                          onChange={(e) => updateNomineeField(idx, 'mobile', e.target.value)}
                          placeholder={t('nomineeMobilePh')}
                          className={`w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                            containsBanglaScript(nominee.mobile) ||
                            getActiveStepFieldError(5, 'nomineeMobile') ||
                            (nominee.mobile.trim().length > 0 &&
                              !isValidOptionalPhoneNumber(nominee.mobile))
                              ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                              : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                          }`}
                        />
                        {containsBanglaScript(nominee.mobile) ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {t('errEnglishOnlyHint')}
                          </p>
                        ) : getActiveStepFieldError(5, 'nomineeMobile') ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {getActiveStepFieldError(5, 'nomineeMobile')}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5 items-start">
                      <div className="lg:col-span-2 space-y-1.5">
                        <BangladeshAddressFields
                          title={t('nomineeAddress')}
                          idPrefix={`nominee-${idx}-addr`}
                          value={
                            nominee.sameAsApplicantPresent
                              ? nomineePresentAddressDetails
                              : nominee.addressDetails
                          }
                          disabled={nominee.sameAsApplicantPresent}
                          onChange={(nextAddr) => {
                            setNominees((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      addressDetails: nextAddr,
                                      address: formatBdAddress(nextAddr),
                                    }
                                  : item
                              )
                            );
                          }}
                          headerRight={
                            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={nominee.sameAsApplicantPresent}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setNominees((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? {
                                            ...item,
                                            sameAsApplicantPresent: checked,
                                            addressDetails: checked
                                              ? { ...nomineePresentAddressDetails }
                                              : item.addressDetails,
                                            address: checked
                                              ? nomineePresentAddress
                                              : formatBdAddress(item.addressDetails),
                                          }
                                        : item
                                    )
                                  );
                                }}
                                className="rounded border-slate-300 dark:border-slate-600 dark:bg-slate-900 text-emerald-600 focus:ring-emerald-600"
                              />
                              <span>{t('sameAsApplicantPresent')}</span>
                            </label>
                          }
                        />
                        {getActiveStepFieldError(5, 'nomineeAddress') && (
                          <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                            {getActiveStepFieldError(5, 'nomineeAddress')}
                          </p>
                        )}
                      </div>

                      {/* Nominee Photo (Not required when female) */}
                      <div
                        className={`lg:col-span-1 p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-950/55 space-y-2.5 ${
                          getActiveStepFieldError(5, 'nomineePhotoUrl')
                            ? 'ring-1 ring-rose-400 dark:ring-rose-700'
                            : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                            {t('nomineePhoto')}{' '}
                            {nominee.gender === 'female' ? (
                              <span className="text-emerald-700 dark:text-emerald-400 font-normal">
                                {t('notNeededFemale')}
                              </span>
                            ) : (
                              <span className="text-red-500">*</span>
                            )}
                          </span>
                          {nominee.photoUrl && nominee.gender !== 'female' && (
                            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                              <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t('uploaded')}</span>
                            </span>
                          )}
                        </div>

                        {nominee.gender === 'female' ? (
                          <div className="py-3 px-3 rounded-xl border border-dashed border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 text-xs text-emerald-800 dark:text-emerald-300 text-center">
                            {t('femalePhotoExempt')}
                          </div>
                        ) : nominee.photoUrl ? (
                          <div className="flex items-center gap-3">
                            <img
                              src={nominee.photoUrl}
                              alt={`Nominee ${idx + 1} portrait`}
                              referrerPolicy="no-referrer"
                              className="w-14 h-14 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                            <div className="flex flex-col gap-1">
                              <label className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer">
                                <span>
                                  {nominee.photoUploading ? t('uploading') : t('replacePhoto')}
                                </span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  disabled={nominee.photoUploading}
                                  onChange={(e) => void handleNomineePhotoUpload(idx, e)}
                                  className="sr-only"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => updateNomineeField(idx, 'photoUrl', '')}
                                className="text-left text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                              >
                                {tCommon('remove')}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <label className="flex flex-col items-center justify-center gap-1.5 py-3.5 px-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 cursor-pointer text-center transition-colors">
                            {nominee.photoUploading ? (
                              <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                            ) : (
                              <ImagePlus className="w-4 h-4 text-slate-400" aria-hidden="true" />
                            )}
                            <span className="text-xs text-slate-600 dark:text-slate-400">
                              {nominee.photoUploading
                                ? t('uploadingToCloud')
                                : t('chooseNomineePhoto')}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              disabled={nominee.photoUploading}
                              onChange={(e) => void handleNomineePhotoUpload(idx, e)}
                              className="sr-only"
                            />
                          </label>
                        )}
                        {getActiveStepFieldError(5, 'nomineePhotoUrl') && (
                          <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                            {getActiveStepFieldError(5, 'nomineePhotoUrl')}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Nominee Identity Document (NID Front & Back / Birth Registration, max 2 MB) */}
                    <div className="pt-5 border-t border-slate-200/80 dark:border-slate-800/80 space-y-3.5 min-w-0">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="space-y-0.5 min-w-0">
                          <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 block">
                            {t('nomineeIdentityTitle')} <span className="text-red-500">*</span>
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400 block">
                            {t('maxTwoMbHint')}
                          </span>
                        </div>

                        <div
                          role="group"
                          aria-label={t('nomineeIdentityTypeLabel')}
                          className="inline-grid grid-cols-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-950/70 p-0.5 shrink-0 max-w-full"
                        >
                          <button
                            type="button"
                            onClick={() => updateNomineeField(idx, 'identityDocType', 'nid')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer truncate ${
                              nominee.identityDocType === 'nid'
                                ? 'bg-emerald-700 text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {t('docTypeNid')}
                          </button>
                          <button
                            type="button"
                            onClick={() => updateNomineeField(idx, 'identityDocType', 'birth_reg')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer truncate ${
                              nominee.identityDocType === 'birth_reg'
                                ? 'bg-emerald-700 text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {t('docTypeBirthReg')}
                          </button>
                        </div>
                      </div>

                      {/* Female Nominee Photo Blur Guidance */}
                      <div
                        className={`p-3 rounded-xl border flex items-start gap-2.5 text-xs ${
                          nominee.gender === 'female'
                            ? 'border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200'
                            : 'border-slate-200/90 dark:border-[#163948] bg-slate-50/85 dark:bg-[#00151F]/65 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Info
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            nominee.gender === 'female'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                          aria-hidden="true"
                        />
                        <div className="space-y-0.5 min-w-0">
                          <p className="font-semibold">{t('femaleNidBlurTitle')}</p>
                          <p className="text-xs leading-relaxed opacity-90">
                            {t('femaleNidBlurInstruction')}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* Nominee Identity Front Side (Required for both NID & Birth Reg) */}
                        <div
                          className={`p-3 rounded-xl bg-slate-50/80 dark:bg-slate-950/55 space-y-2 min-w-0 ${
                            getActiveStepFieldError(5, 'nomineeIdentityFrontUrl')
                              ? 'ring-1 ring-rose-400 dark:ring-rose-700'
                              : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                              {nominee.identityDocType === 'birth_reg'
                                ? t('birthRegFrontLabel')
                                : t('nomineeIdentityFrontLabel')}{' '}
                              <span className="text-red-500">*</span>
                            </span>
                            {nominee.identityFrontUrl && (
                              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 shrink-0">
                                <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('uploaded')}</span>
                              </span>
                            )}
                          </div>

                          {nominee.identityFrontUrl ? (
                            <div className="flex items-center gap-3 min-w-0">
                              <img
                                src={nominee.identityFrontUrl}
                                alt={`Nominee ${idx + 1} identity front`}
                                referrerPolicy="no-referrer"
                                className="w-20 h-14 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0"
                              />
                              <div className="flex flex-col gap-1 min-w-0">
                                <label className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer">
                                  <span>
                                    {nominee.identityFrontUploading ? t('uploading') : t('replaceDoc')}
                                  </span>
                                  <input
                                    type="file"
                                    accept="image/png,image/jpeg,image/webp"
                                    disabled={nominee.identityFrontUploading}
                                    onChange={(e) => void handleNomineeIdentityUpload(idx, 'front', e)}
                                    className="sr-only"
                                  />
                                </label>
                                <button
                                  type="button"
                                  onClick={() => updateNomineeField(idx, 'identityFrontUrl', '')}
                                  className="text-left text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                                >
                                  {tCommon('remove')}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <label className="flex flex-col items-center justify-center gap-1.5 py-3.5 px-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 cursor-pointer text-center transition-colors">
                              {nominee.identityFrontUploading ? (
                                <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                              ) : (
                                <ImagePlus className="w-4 h-4 text-slate-400" aria-hidden="true" />
                              )}
                              <span className="text-xs text-slate-600 dark:text-slate-400">
                                {nominee.identityFrontUploading
                                  ? t('uploadingToCloud')
                                  : t('chooseDocFront')}
                              </span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                disabled={nominee.identityFrontUploading}
                                onChange={(e) => void handleNomineeIdentityUpload(idx, 'front', e)}
                                className="sr-only"
                              />
                            </label>
                          )}
                          {getActiveStepFieldError(5, 'nomineeIdentityFrontUrl') && (
                            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                              {getActiveStepFieldError(5, 'nomineeIdentityFrontUrl')}
                            </p>
                          )}
                        </div>

                        {/* Nominee Identity Back Side (Required for NID, Optional for Birth Reg) */}
                        <div
                          className={`p-3 rounded-xl bg-slate-50/80 dark:bg-slate-950/55 space-y-2 min-w-0 ${
                            getActiveStepFieldError(5, 'nomineeIdentityBackUrl')
                              ? 'ring-1 ring-rose-400 dark:ring-rose-700'
                              : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                              {nominee.identityDocType === 'birth_reg'
                                ? t('birthRegBackLabel')
                                : t('nomineeIdentityBackLabel')}{' '}
                              {nominee.identityDocType === 'nid' ? (
                                <span className="text-red-500">*</span>
                              ) : (
                                <span className="text-slate-500 dark:text-slate-400 font-normal">
                                  {t('optionalForBirthReg')}
                                </span>
                              )}
                            </span>
                            {nominee.identityBackUrl && (
                              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 shrink-0">
                                <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('uploaded')}</span>
                              </span>
                            )}
                          </div>

                          {nominee.identityBackUrl ? (
                            <div className="flex items-center gap-3 min-w-0">
                              <img
                                src={nominee.identityBackUrl}
                                alt={`Nominee ${idx + 1} identity back`}
                                referrerPolicy="no-referrer"
                                className="w-20 h-14 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0"
                              />
                              <div className="flex flex-col gap-1 min-w-0">
                                <label className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer">
                                  <span>
                                    {nominee.identityBackUploading ? t('uploading') : t('replaceDoc')}
                                  </span>
                                  <input
                                    type="file"
                                    accept="image/png,image/jpeg,image/webp"
                                    disabled={nominee.identityBackUploading}
                                    onChange={(e) => void handleNomineeIdentityUpload(idx, 'back', e)}
                                    className="sr-only"
                                  />
                                </label>
                                <button
                                  type="button"
                                  onClick={() => updateNomineeField(idx, 'identityBackUrl', '')}
                                  className="text-left text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                                >
                                  {tCommon('remove')}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <label className="flex flex-col items-center justify-center gap-1.5 py-3.5 px-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 cursor-pointer text-center transition-colors">
                              {nominee.identityBackUploading ? (
                                <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                              ) : (
                                <ImagePlus className="w-4 h-4 text-slate-400" aria-hidden="true" />
                              )}
                              <span className="text-xs text-slate-600 dark:text-slate-400">
                                {nominee.identityBackUploading
                                  ? t('uploadingToCloud')
                                  : t('chooseDocBack')}
                              </span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                disabled={nominee.identityBackUploading}
                                onChange={(e) => void handleNomineeIdentityUpload(idx, 'back', e)}
                                className="sr-only"
                              />
                            </label>
                          )}
                          {getActiveStepFieldError(5, 'nomineeIdentityBackUrl') && (
                            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                              {getActiveStepFieldError(5, 'nomineeIdentityBackUrl')}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                    {getActiveStepFieldError(5, 'nomineeUploads') && (
                      <div className="p-3 rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/35 text-xs font-medium text-amber-900 dark:text-amber-200 flex items-center gap-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                        <span>{getActiveStepFieldError(5, 'nomineeUploads')}</span>
                      </div>
                    )}
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
              </div>
            </section>

            {/* Existing Member Reference (immediately before Agreement) */}
            <section
              id="signup-section-reference"
              className={`scroll-mt-24 rounded-2xl border bg-white/96 dark:bg-slate-900/94 backdrop-blur-xl shadow-sm p-4 sm:p-7 space-y-4 transition-colors ${
                stepAttempted[2] && referenceFieldIssue
                  ? 'border-rose-400 dark:border-rose-700 ring-1 ring-rose-300/70 dark:ring-rose-800/60'
                  : 'border-slate-200/90 dark:border-slate-800/90'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-sky-600/12 dark:bg-sky-500/20 border border-sky-500/25 flex items-center justify-center text-sky-700 dark:text-sky-300 shrink-0">
                  <Users className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-0.5 min-w-0">
                  <label
                    htmlFor="signup-reference-member"
                    className="block text-base font-bold text-slate-900 dark:text-white leading-snug"
                  >
                    {t('referenceLabel')}{' '}
                    {isBootstrapSetup ? (
                      <span className="text-sm text-slate-500 dark:text-slate-400 font-normal">
                        {t('optional')}
                      </span>
                    ) : (
                      <span className="text-red-500">*</span>
                    )}
                  </label>
                  <p className="text-[13px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    {t('referenceSectionSub')}
                  </p>
                </div>
              </div>
              <div>
                <input
                  id="signup-reference-member"
                  type="text"
                  required={!isBootstrapSetup}
                  list="coop-existing-members"
                  value={referenceMemberName}
                  onChange={(e) => setReferenceMemberName(e.target.value)}
                  placeholder={isBootstrapSetup ? t('bootstrapReferencePh') : t('referencePh')}
                  className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                    containsBanglaScript(referenceMemberName) || getActiveStepFieldError(2, 'referenceMemberName')
                      ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                      : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                  }`}
                />
                {containsBanglaScript(referenceMemberName) ? (
                  <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                    {t('errEnglishOnlyHint')}
                  </p>
                ) : getActiveStepFieldError(2, 'referenceMemberName') ? (
                  <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                    {getActiveStepFieldError(2, 'referenceMemberName')}
                  </p>
                ) : null}
                <datalist id="coop-existing-members">
                  {referenceOptions.map((m) => (
                    <option key={m.memberCode} value={m.name}>
                      {m.name} ({m.memberCode})
                    </option>
                  ))}
                </datalist>
              </div>
            </section>

            {/* Official Digital Membership Agreement Declaration (Required) */}
            <div
              id="signup-section-agreement"
              className={`scroll-mt-24 p-4 sm:p-7 rounded-2xl border-2 bg-emerald-50/70 dark:bg-emerald-950/30 shadow-sm space-y-3.5 ${
                getActiveStepFieldError(5, 'agreedDigitalAgreement')
                  ? 'border-rose-400 dark:border-rose-700'
                  : 'border-emerald-400/80 dark:border-emerald-700/80'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-600/15 dark:bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-700 dark:text-emerald-300 shrink-0">
                  <FileText className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-emerald-950 dark:text-emerald-100">
                    {t('digitalAgreementTitle')}
                  </h3>
                  <p className="text-[13px] text-emerald-900/90 dark:text-emerald-300/90 leading-relaxed">
                    {t('digitalAgreementDesc')}
                  </p>
                </div>
              </div>
              <label className="flex items-start gap-2.5 pt-3 border-t border-emerald-200/80 dark:border-emerald-900/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={agreedDigitalAgreement}
                  onChange={(e) => setAgreedDigitalAgreement(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-emerald-500 text-emerald-600 focus:ring-emerald-600/30 shrink-0 cursor-pointer"
                />
                <span className="text-[13px] font-medium text-slate-900 dark:text-slate-100 leading-relaxed">
                  {t('digitalAgreementCheckbox')} <span className="text-red-500">*</span>
                </span>
              </label>
              {getActiveStepFieldError(5, 'agreedDigitalAgreement') && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {getActiveStepFieldError(5, 'agreedDigitalAgreement')}
                </p>
              )}
            </div>

            {/* Bottom Continuous Form Submission Bar */}
            <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white/96 dark:bg-slate-900/94 backdrop-blur-xl p-4 sm:px-8 sm:py-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
                <div className="inline-flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                    {t('continuousProgressBadge', { ready: completedStepsCount })}
                  </span>
                </div>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 hidden sm:inline">·</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { num: 1 as const, ready: section1Ready },
                    { num: 2 as const, ready: section2CardReady },
                    { num: 3 as const, ready: section3Ready },
                    { num: 4 as const, ready: section4Ready },
                    { num: 5 as const, ready: section5Ready },
                  ].map((part) => (
                    <button
                      key={`bottom-part-${part.num}`}
                      type="button"
                      onClick={() => scrollToSection(part.num)}
                      className={`px-2 py-1 rounded-md font-mono font-semibold tabular-nums transition-colors cursor-pointer ${
                        part.ready
                          ? 'bg-emerald-100/90 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-200/80'
                          : stepAttempted[part.num]
                            ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 hover:bg-rose-200/80'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      0{part.num}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                {editingFromReview && (
                  <button
                    type="button"
                    disabled={
                      submitting ||
                      photoUploading ||
                      nidFrontUploading ||
                      nidBackUploading ||
                      signatureUploading ||
                      anyNomineePhotoUploading ||
                      anyNomineeIdentityUploading
                    }
                    onClick={handleSaveAndReturnToReview}
                    className="min-h-[44px] px-4 sm:px-5 py-2.5 rounded-xl border border-emerald-600/80 dark:border-emerald-500/80 bg-emerald-50/80 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/45 disabled:opacity-60 text-emerald-800 dark:text-emerald-200 text-sm font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>{t('saveReturnToReviewBtn')}</span>
                  </button>
                )}

                <button
                  type="submit"
                  disabled={
                    submitting ||
                    photoUploading ||
                    nidFrontUploading ||
                    nidBackUploading ||
                    signatureUploading ||
                    anyNomineePhotoUploading ||
                    anyNomineeIdentityUploading
                  }
                  className="min-h-[44px] px-6 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-xs active:scale-[0.98] transition-all duration-150 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <span>{t('submitApp')}</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
                </form>
              )}
            </>
          )}
        </AnimatePresence>
      </motion.div>

      <ActionModal
        open={successModalOpen}
        mode="notice"
        tone="emerald"
        title={
          bootstrapActivated
            ? t('bootstrapSuccessTitle')
            : preApprovedSubmitted
              ? t('preApprovedSubmittedTitle')
              : t('submittedTitle')
        }
        description={successMessage || t('submittedFallback')}
        confirmLabel={
          bootstrapActivated
            ? t('openDashboardNow')
            : preApprovedSubmitted
              ? t('goToSignIn')
              : tCommon('okGotIt')
        }
        secondaryAction={
          submittedApplication
            ? {
                label: downloadingPdf ? t('generatingPdf') : t('downloadApplicationPdf'),
                loading: downloadingPdf,
                onClick: () => void handleDownloadSubmittedPdf(),
              }
            : undefined
        }
        onClose={() => {
          if (bootstrapActivated) {
            redirectingRef.current = true;
            setSuccessModalOpen(false);
            redirectCleanupRef.current?.();
            redirectCleanupRef.current = navigateWithHardFallback(router, '/dashboard');
          } else if (preApprovedSubmitted) {
            redirectingRef.current = true;
            setSuccessModalOpen(false);
            router.push('/login');
          } else {
            setSuccessModalOpen(false);
          }
        }}
      />

      {portalMounted &&
        createPortal(
          <AnimatePresence>
            {activationModalOpen && (activationChallenge || activationConfirmed) && (
              <motion.div
                key="signup-activation-modal-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                onClick={handleCloseActivationModal}
                className="fixed inset-0 z-[75] flex items-center justify-center pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] bg-slate-950/60 backdrop-blur-xs"
              >
                <motion.div
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="signup-activation-modal-title"
                  initial={{ opacity: 0, scale: 0.96, y: 10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 10 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-lg max-h-[92dvh] overflow-y-auto scrollbar-subtle rounded-2xl border border-slate-200/90 dark:border-[#163948] bg-white dark:bg-[#001E2B] shadow-2xl p-4 sm:p-6 space-y-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-[#00684A]/25 border border-emerald-200/80 dark:border-[#00ED64]/30 flex items-center justify-center text-emerald-700 dark:text-[#00ED64] shrink-0">
                        {activationConfirmed ? (
                          <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                        ) : (
                          <KeyRound className="w-5 h-5" aria-hidden="true" />
                        )}
                      </div>
                      <div className="space-y-1 min-w-0">
                        <div className="text-xs font-semibold text-emerald-700 dark:text-[#00ED64]">
                          {activationConfirmed
                            ? tAuth('activation.badge')
                            : t('activationModalBadge')}
                        </div>
                        <h2
                          id="signup-activation-modal-title"
                          className="text-lg font-bold tracking-tight text-slate-900 dark:text-white"
                        >
                          {activationConfirmed
                            ? tAuth('activation.confirmedTitle')
                            : t('activationModalTitle')}
                        </h2>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={activating}
                      onClick={handleCloseActivationModal}
                      aria-label={t('activationModalCloseAria')}
                      className="w-8 h-8 rounded-lg border border-slate-200/85 dark:border-[#163948] bg-white dark:bg-[#02232D] text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  {activationConfirmed ? (
                    <div className="space-y-4">
                      <p className="text-[13px] sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                        {tAuth('activation.confirmedDesc', {
                          name: activationConfirmed.name,
                          fundName: activationConfirmed.fundName,
                        })}
                      </p>

                      <dl className="-mx-4 sm:-mx-6 divide-y divide-slate-200/80 dark:divide-[#163948] border-y border-slate-200/80 dark:border-[#163948] bg-slate-50/75 dark:bg-[#00151F]/70 px-4 sm:px-6 text-[13px]">
                        <div className="py-2.5 flex items-center justify-between gap-3">
                          <dt className="text-slate-600 dark:text-slate-400">
                            {tAuth('activation.memberName')}
                          </dt>
                          <dd className="font-semibold text-slate-900 dark:text-white text-right">
                            {activationConfirmed.name}
                          </dd>
                        </div>
                        <div className="py-2.5 flex items-center justify-between gap-3">
                          <dt className="text-slate-600 dark:text-slate-400">
                            {tAuth('activation.officialMemberId')}
                          </dt>
                          <dd className="font-mono font-bold text-emerald-700 dark:text-[#00ED64] text-right">
                            {activationConfirmed.memberCode}
                          </dd>
                        </div>
                        <div className="py-2.5 flex items-center justify-between gap-3">
                          <dt className="text-slate-600 dark:text-slate-400">
                            {tAuth('activation.accountStatus')}
                          </dt>
                          <dd className="font-semibold text-emerald-700 dark:text-emerald-400 text-right">
                            {tAuth('activation.activeVerified')}
                          </dd>
                        </div>
                        <div className="py-2.5 flex items-center justify-between gap-3">
                          <dt className="text-slate-600 dark:text-slate-400">
                            {tAuth('activation.confirmationEmail')}
                          </dt>
                          <dd className="text-slate-800 dark:text-slate-200 text-right">
                            {activationConfirmed.confirmationEmailSent
                              ? tAuth('activation.emailSentTo', { email: activationConfirmed.email })
                              : tAuth('activation.emailQueued')}
                          </dd>
                        </div>
                      </dl>

                      <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-1">
                        {submittedApplication && (
                          <button
                            type="button"
                            disabled={downloadingPdf}
                            onClick={() => void handleDownloadSubmittedPdf()}
                            className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap transition-colors"
                          >
                            {downloadingPdf ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>
                              {downloadingPdf ? t('generatingPdf') : t('downloadApplicationPdf')}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            redirectingRef.current = true;
                            setActivationModalOpen(false);
                            redirectCleanupRef.current?.();
                            redirectCleanupRef.current = navigateWithHardFallback(
                              router,
                              '/dashboard'
                            );
                          }}
                          className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 text-white text-xs sm:text-sm font-semibold shadow-sm shadow-emerald-600/20 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-all"
                        >
                          <span>{t('openDashboardNow')}</span>
                          <ArrowRight className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ) : activationChallenge ? (
                    <div className="space-y-4">
                      <p className="text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                        {activationChallenge.emailSent
                          ? t('activationModalSentDesc', { email: activationChallenge.email })
                          : t('activationModalEmailFallbackDesc', {
                              email: activationChallenge.email,
                            })}
                      </p>

                      {!activationChallenge.emailSent && activationChallenge.emailReason && (
                        <div className="p-3 rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/35 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                          {activationChallenge.emailReason}
                        </div>
                      )}

                      <AnimatePresence>
                        {activationError && (
                          <motion.div
                            role="alert"
                            initial={{ opacity: 0, y: -4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            className="p-3 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 text-[13px] text-rose-700 dark:text-rose-300 leading-relaxed"
                          >
                            {activationError}
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <form onSubmit={handleActivateFromSignup} className="space-y-3.5">
                        <div>
                          <label
                            htmlFor="signup-activation-member-id"
                            className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            {t('activationModalMemberIdLabel')}{' '}
                            <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id="signup-activation-member-id"
                            type="text"
                            required
                            autoFocus
                            autoCapitalize="characters"
                            autoComplete="off"
                            spellCheck={false}
                            value={activationMemberId}
                            onChange={(e) => setActivationMemberId(e.target.value.toUpperCase())}
                            placeholder={t('activationModalMemberIdPh')}
                            className="w-full px-3.5 py-2.5 text-sm font-mono uppercase tracking-wider text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl border border-slate-300/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600 transition-colors"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="signup-activation-otp"
                            className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            {tAuth('activation.otpLabel')}{' '}
                            <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id="signup-activation-otp"
                            type="text"
                            inputMode="numeric"
                            pattern="\d{6}"
                            maxLength={6}
                            required
                            autoComplete="one-time-code"
                            value={activationOtp}
                            onChange={(e) =>
                              setActivationOtp(e.target.value.replace(/\D/g, '').slice(0, 6))
                            }
                            placeholder={tAuth('activation.otpPlaceholder')}
                            className="w-full px-3.5 py-2.5 text-base font-mono tabular-nums tracking-[0.28em] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl border border-slate-300/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600 transition-colors"
                          />
                        </div>

                        <label className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={activationAgreed}
                            onChange={(e) => setActivationAgreed(e.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-emerald-700 focus:ring-emerald-600"
                          />
                          <span className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                            <strong className="font-semibold text-slate-900 dark:text-white">
                              {tAuth('signInPage.finalAgreementTitle')}
                            </strong>{' '}
                            {tAuth('signInPage.finalAgreementBody', {
                              fundName: activationChallenge.fundName,
                            })}
                          </span>
                        </label>

                        <div className="flex flex-col gap-2 pt-1">
                          <button
                            type="submit"
                            disabled={activating}
                            className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 disabled:opacity-60 text-white text-sm font-semibold shadow-sm shadow-emerald-600/20 active:scale-[0.99] transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                          >
                            {activating ? (
                              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                            )}
                            <span>
                              {activating
                                ? tAuth('activation.verifying')
                                : tAuth('activation.submitButton')}
                            </span>
                          </button>

                          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                            {submittedApplication && (
                              <button
                                type="button"
                                disabled={downloadingPdf || activating}
                                onClick={() => void handleDownloadSubmittedPdf()}
                                className="flex-1 py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap transition-colors"
                              >
                                {downloadingPdf ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                                <span>
                                  {downloadingPdf
                                    ? t('generatingPdf')
                                    : t('downloadApplicationPdf')}
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={activating}
                              onClick={handleCloseActivationModal}
                              className="flex-1 py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60 whitespace-nowrap transition-colors"
                            >
                              {t('activationModalLaterBtn')}
                            </button>
                          </div>
                        </div>
                      </form>

                      <div className="p-3 rounded-xl bg-slate-50/85 dark:bg-slate-950/50 flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                        <Mail
                          className="w-4 h-4 text-slate-600 dark:text-slate-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <p className="leading-relaxed">{tAuth('activation.phoneHelp')}</p>
                      </div>
                    </div>
                  ) : null}
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      <IdentityDocOptimizerModal
        open={pendingIdentityDocOptimize !== null}
        file={pendingIdentityDocOptimize?.file ?? null}
        documentLabel={pendingIdentityDocOptimize?.documentLabel}
        maxBytes={MAX_IDENTITY_DOC_BYTES}
        onCancel={() => setPendingIdentityDocOptimize(null)}
        onConfirm={async (optimizedFile) => {
          if (pendingIdentityDocOptimize) {
            await pendingIdentityDocOptimize.onApply(optimizedFile);
          }
        }}
      />
    </div>
  );
}
