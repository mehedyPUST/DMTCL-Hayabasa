'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  Globe,
  ImagePlus,
  Info,
  KeyRound,
  Landmark,
  Languages,
  Loader2,
  Lock,
  PenTool,
  RefreshCw,
  Save,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import type { AppLocale } from '../../i18n/config.ts';
import { translateRoleLabel } from '../../i18n/messages.ts';
import { queryKeys } from '../../lib/queryKeys.ts';
import type {
  IdentityDocType,
  MaritalStatus,
  MemberGender,
  NomineeGender,
  NomineeInfo,
  NotificationPreferences,
  ProfileChangePayload,
  ProfileChangeRequest,
  PublicUser,
  StructuredBdAddress,
  UserRegistrationDetails,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { subscribeRealtimeEvents } from '../../utils/realtimeClient.ts';
import {
  syncFcmPushSubscription,
  unregisterFcmPushSubscription,
} from '../../utils/pushNotificationClient.ts';
import { downloadMembershipApplicationPdf } from '../../utils/applicationFormPdf.ts';
import {
  buildDigitalAgreementQrPayload,
  generateAgreementQrDataUrl,
} from '../../utils/agreementQr.ts';
import {
  areBdAddressesEqual,
  createEmptyBdAddress,
  formatBdAddress,
  hydrateStructuredBdAddress,
  isBdAddressComplete,
} from '../../utils/bangladeshLocations.ts';
import { formatDateTime, isPdfFileUrl } from '../../utils/format.ts';
import { isValidEmailSyntax, validateOptionalSecondaryEmail } from '../../utils/emailValidation.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import {
  containsBanglaScript,
  containsLatinLetters,
  isValidBanglaName,
} from '../../utils/inputLanguage.ts';
import {
  detectDefaultMobileDeviceName,
  getLocalDeviceForUser,
  removeRegisteredMobileAccount,
  saveRegisteredMobileAccount,
} from '../../utils/mobileDeviceAuth.ts';
import {
  createEmptyNomineeDraft,
  formatProfileChangeEntries,
  getLogicalRelationOptions,
  nomineeInfoToDraft,
  OTHER_RELATION_VALUE,
  type NomineeDraft,
} from '../../utils/profileChanges.ts';
import { MAX_IDENTITY_DOC_BYTES, optimizePhotoForUpload } from '../../utils/imageOptimize.ts';
import { ActionModal, type ActionModalDetailItem } from '../forms/ActionModal.tsx';
import { JiranLogo } from '../layout/JiranLogo.tsx';
import { useCoopSession } from '../layout/AppProviders.tsx';
import { BangladeshBankBranchFields } from '../forms/BangladeshBankBranchFields.tsx';
import { DateInput } from '../forms/DateInput.tsx';
import { IdentityDocOptimizerModal } from '../auth/IdentityDocOptimizerModal.tsx';
import { MemberAgreementPaperPreview } from './MemberAgreementPaperPreview.tsx';
import { NomineeDetailsList } from './NomineeDetailsList.tsx';
import { BangladeshAddressFields } from '../forms/BangladeshAddressFields.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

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

function isValidRasterImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(file.name);
}

function isValidSignatureImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/jpg') return true;
  if (mime.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp)$/i.test(file.name);
}

function AgreementQrThumbnail({
  applicantName,
  memberCode,
  status,
  submittedAt,
  registrationDetails,
  alt,
  caption,
  onClick,
}: {
  applicantName: string;
  memberCode?: string;
  status?: PublicUser['status'];
  submittedAt?: string;
  registrationDetails: UserRegistrationDetails;
  alt: string;
  caption: string;
  onClick: () => void;
}) {
  const payload = useMemo(
    () =>
      buildDigitalAgreementQrPayload({
        applicantName,
        memberCode,
        status,
        submittedAt,
        registrationDetails,
      }),
    [applicantName, memberCode, status, submittedAt, registrationDetails]
  );

  const [qrUrl, setQrUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void generateAgreementQrDataUrl(payload, 180).then((url) => {
      if (!cancelled) {
        setQrUrl(url);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [payload]);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={alt}
      title={alt}
      className="group/qr shrink-0 flex flex-col items-center gap-1 rounded-xl border border-emerald-200/90 dark:border-emerald-800/70 bg-white dark:bg-slate-900 p-1.5 shadow-2xs hover:border-emerald-400 dark:hover:border-emerald-600 transition-colors cursor-pointer"
    >
      <div className="w-14 h-14 rounded-lg bg-white p-0.5 flex items-center justify-center overflow-hidden">
        {qrUrl ? (
          <img
            src={qrUrl}
            alt={alt}
            className="w-full h-full object-contain group-hover/qr:scale-[1.03] transition-transform"
          />
        ) : (
          <div className="w-full h-full rounded bg-slate-100 animate-pulse" />
        )}
      </div>
      <span className="text-xs font-mono font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
        {caption}
      </span>
    </button>
  );
}

interface AccountProfileViewProps {
  user: PublicUser;
  onRefresh: () => Promise<void>;
}

export function AccountProfileView({ user, onRefresh }: AccountProfileViewProps) {
  const t = useTranslations('Profile');
  const tSignUp = useTranslations('Auth.signUpPage');
  const tAuth = useTranslations('Auth');
  const tCommon = useTranslations('Common');
  const locale = useLocale() as AppLocale;
  const { setUser } = useCoopSession();
  const queryClient = useQueryClient();
  const toast = useToast();

  const [profile, setProfile] = useState<PublicUser>(user);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [downloadingAppPdf, setDownloadingAppPdf] = useState(false);
  const [bankResetTrigger, setBankResetTrigger] = useState(0);
  const [photoBroken, setPhotoBroken] = useState(false);
  const [agreementBroken, setAgreementBroken] = useState(false);
  const [brokenDocUrls, setBrokenDocUrls] = useState<Record<string, boolean>>({});
  const [slotUploadErrors, setSlotUploadErrors] = useState<Record<string, string>>({});
  const markDocUrlBroken = useCallback((url?: string) => {
    const safe = toSafeHref(url);
    if (!safe) return;
    setBrokenDocUrls((prev) => (prev[safe] ? prev : { ...prev, [safe]: true }));
  }, []);
  const isDocUrlBroken = useCallback(
    (url?: string) => {
      const safe = toSafeHref(url);
      return Boolean(safe && brokenDocUrls[safe]);
    },
    [brokenDocUrls]
  );
  const setSlotError = useCallback((slot: string, message: string | null) => {
    setSlotUploadErrors((prev) => {
      if (!message) {
        if (!(slot in prev)) return prev;
        const next = { ...prev };
        delete next[slot];
        return next;
      }
      return { ...prev, [slot]: message };
    });
  }, []);
  const contactSectionRef = useRef<HTMLElement | null>(null);
  const credErrorBottomRef = useRef<HTMLDivElement | null>(null);
  const [expandedTopics, setExpandedTopics] = useState<{
    credentials: boolean;
    contact: boolean;
    password: boolean;
    mobilePin: boolean;
    totp: boolean;
    alerts: boolean;
  }>({
    credentials: false,
    contact: false,
    password: false,
    mobilePin: false,
    totp: false,
    alerts: false,
  });
  const editFormOpenRef = useRef(false);
  editFormOpenRef.current = expandedTopics.contact;
  const mediaBusyRef = useRef(false);
  const nomineesRef = useRef<NomineeDraft[]>([]);
  const activeUploadSlotsRef = useRef<Set<string>>(new Set());
  const signatureSelectSeqRef = useRef(0);

  const toggleTopic = useCallback(
    (topic: 'credentials' | 'contact' | 'password' | 'mobilePin' | 'totp' | 'alerts') => {
      setExpandedTopics((prev) => ({ ...prev, [topic]: !prev[topic] }));
    },
    []
  );

  const [referenceOptions, setReferenceOptions] = useState<
    Array<{ name: string; memberCode: string }>
  >([]);

  // Editable member credential fields (mirrors SignUpForm without password)
  const [name, setName] = useState(user.name);
  const [nameBn, setNameBn] = useState('');
  const [email, setEmail] = useState(user.email);
  const [secondaryEmail, setSecondaryEmail] = useState(user.registrationDetails?.secondaryEmail || '');
  const [mobile, setMobile] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [fatherNameBn, setFatherNameBn] = useState('');
  const [motherName, setMotherName] = useState('');
  const [motherNameBn, setMotherNameBn] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState<'' | MemberGender>('');
  const [maritalStatus, setMaritalStatus] = useState<'' | MaritalStatus>('');
  const [nid, setNid] = useState('');
  const [spouseName, setSpouseName] = useState('');
  const [spouseNameBn, setSpouseNameBn] = useState('');
  const [referenceMemberName, setReferenceMemberName] = useState('');
  const [occupation, setOccupation] = useState('');
  const [companyOrganization, setCompanyOrganization] = useState('');

  // Optional Social Media fields
  const [showSocialSection, setShowSocialSection] = useState(false);
  const [whatsapp, setWhatsapp] = useState('');
  const [facebook, setFacebook] = useState('');
  const [linkedin, setLinkedin] = useState('');

  // Primary Transaction Bank Info
  const [bankName, setBankName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNo, setAccountNo] = useState('');

  // Structured Teletalk-style Bangladesh addresses
  const [presentAddressDetails, setPresentAddressDetails] = useState<StructuredBdAddress>(() =>
    createEmptyBdAddress()
  );
  const [permanentAddressDetails, setPermanentAddressDetails] = useState<StructuredBdAddress>(() =>
    createEmptyBdAddress()
  );
  const [sameAsPresent, setSameAsPresent] = useState(false);

  // Nominees
  const [nominees, setNominees] = useState<NomineeDraft[]>(() => [
    createEmptyNomineeDraft('100', 'profile-nom-1'),
  ]);

  // Identity Photo, NID Front/Back & 300x80 Signature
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
  const [credError, setCredError] = useState<string | null>(null);

  // Password change state (instant, no approval required)
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);

  // Profile change approval requests
  const [changeRequests, setChangeRequests] = useState<ProfileChangeRequest[]>([]);

  // 2FA Step-Up Security state
  const [totpSetupData, setTotpSetupData] = useState<{
    secret: string;
    otpAuthUri: string;
    qrDataUrl: string;
  } | null>(null);
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const [totpBusy, setTotpBusy] = useState(false);

  // Mobile Device 4-Digit PIN Registration state
  const [deviceNameInput, setDeviceNameInput] = useState('');
  const [devicePin, setDevicePin] = useState('');
  const [devicePinConfirm, setDevicePinConfirm] = useState('');
  const [devicePinBusy, setDevicePinBusy] = useState(false);
  const [localDeviceId, setLocalDeviceId] = useState<string | null>(null);

  const [modal, setModal] = useState<
    | {
        mode: 'confirm';
        tone: 'emerald' | 'amber' | 'red';
        title: string;
        description: string;
        details?: ActionModalDetailItem[];
        customContent?: ReactNode;
        maxWidthClass?: string;
        secondaryAction?: {
          label: string;
          onClick: () => void;
          loading?: boolean;
        };
        confirmLabel: string;
        run: () => Promise<void>;
      }
    | {
        mode: 'notice';
        tone: 'emerald' | 'amber' | 'red' | 'slate';
        title: string;
        description: string;
        details?: ActionModalDetailItem[];
        customContent?: ReactNode;
        maxWidthClass?: string;
        secondaryAction?: {
          label: string;
          onClick: () => void;
          loading?: boolean;
        };
        confirmLabel?: string;
      }
    | null
  >(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [pendingIdentityDocOptimize, setPendingIdentityDocOptimize] = useState<{
    file: File;
    documentLabel: string;
    onApply: (optimizedFile: File) => Promise<void>;
  } | null>(null);
  const pendingIdentityDocOptimizeRef = useRef(pendingIdentityDocOptimize);
  pendingIdentityDocOptimizeRef.current = pendingIdentityDocOptimize;

  const handleOptimizerCancel = useCallback(() => {
    setPendingIdentityDocOptimize(null);
  }, []);

  const handleOptimizerConfirm = useCallback(async (optimizedFile: File) => {
    const active = pendingIdentityDocOptimizeRef.current;
    if (active) {
      await active.onApply(optimizedFile);
    }
  }, []);

  // Notification & sound preferences
  const [prefs, setPrefs] = useState<NotificationPreferences>(
    user.notificationPreferences || {
      inAppAlerts: true,
      soundEnabled: false,
      emailBallots: true,
      emailRepayments: true,
      pushAlerts: true,
    }
  );
  const [prefsBusy, setPrefsBusy] = useState(false);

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

  const anyNomineePhotoUploading = nominees.some((n) => n.photoUploading);
  const anyNomineeIdentityUploading = nominees.some(
    (n) => n.identityFrontUploading || n.identityBackUploading
  );
  nomineesRef.current = nominees;
  mediaBusyRef.current = Boolean(
    photoUploading ||
      nidFrontUploading ||
      nidBackUploading ||
      signatureUploading ||
      anyNomineePhotoUploading ||
      anyNomineeIdentityUploading ||
      pendingSignature ||
      pendingIdentityDocOptimize
  );

  const populateForm = useCallback((loaded: PublicUser) => {
    const reg = loaded.registrationDetails;
    setProfile(loaded);
    setName(loaded.name || '');
    setNameBn(reg?.nameBn || '');
    setEmail(loaded.email || '');
    setSecondaryEmail(reg?.secondaryEmail || '');
    setMobile(reg?.mobile || '');
    setFatherName(reg?.fatherName || '');
    setFatherNameBn(reg?.fatherNameBn || '');
    setMotherName(reg?.motherName || '');
    setMotherNameBn(reg?.motherNameBn || '');
    setDateOfBirth(reg?.dateOfBirth || '');
    const savedGender: '' | MemberGender = reg?.gender || '';
    setGender(savedGender);
    setMaritalStatus(reg?.maritalStatus || '');
    setNid(reg?.nid || '');
    setSpouseName(reg?.maritalStatus === 'single' ? '' : reg?.spouseName || '');
    setSpouseNameBn(reg?.maritalStatus === 'single' ? '' : reg?.spouseNameBn || '');
    setReferenceMemberName(reg?.referenceMemberName || '');
    setOccupation(reg?.occupation || '');
    setCompanyOrganization(reg?.companyOrganization || '');

    const savedWhatsapp = reg?.socialMedia?.whatsapp || '';
    const savedFacebook = reg?.socialMedia?.facebook || '';
    const savedLinkedin = reg?.socialMedia?.linkedin || '';
    setWhatsapp(savedWhatsapp);
    setFacebook(savedFacebook);
    setLinkedin(savedLinkedin);
    setShowSocialSection(Boolean(savedWhatsapp || savedFacebook || savedLinkedin));
    setBankName(reg?.primaryBankInfo?.bankName || '');
    setBranchName(reg?.primaryBankInfo?.branchName || '');
    setAccountName(reg?.primaryBankInfo?.accountName || '');
    setAccountNo(reg?.primaryBankInfo?.accountNo || '');

    const hydratedPresent = hydrateStructuredBdAddress(
      reg?.presentAddressDetails,
      reg?.presentAddress
    );
    const hydratedPermanent = hydrateStructuredBdAddress(
      reg?.permanentAddressDetails,
      reg?.permanentAddress
    );
    const matchesSameAddress =
      Object.values(hydratedPresent).some(Boolean) &&
      areBdAddressesEqual(hydratedPresent, hydratedPermanent);
    setPresentAddressDetails(hydratedPresent);
    setPermanentAddressDetails(hydratedPermanent);
    setSameAsPresent(matchesSameAddress);

    const savedPresentStr = formatBdAddress(hydratedPresent) || reg?.presentAddress || '';
    if (reg?.nominees && reg.nominees.length > 0) {
      setNominees([
        {
          ...nomineeInfoToDraft(
            reg.nominees[0],
            0,
            savedGender,
            savedPresentStr,
            hydratedPresent,
            loaded.name || ''
          ),
          sharePercentage: '100',
        },
      ]);
    } else {
      setNominees([createEmptyNomineeDraft('100', 'profile-nom-1')]);
    }

    setPhotoUrl(reg?.photoUrl || loaded.photoUrl || '');
    setNidFrontUrl(reg?.nidFrontUrl || '');
    setNidBackUrl(reg?.nidBackUrl || '');
    setSignatureUrl(reg?.signatureUrl || '');
    setPendingSignature(null);
    setCredError(null);

    if (loaded.notificationPreferences) {
      setPrefs(loaded.notificationPreferences);
    }
    setBankResetTrigger((prev) => prev + 1);
    setPhotoBroken(false);
    setAgreementBroken(false);
    setBrokenDocUrls({});
    setSlotUploadErrors({});
  }, []);

  const reportCredError = useCallback((message: string) => {
    setCredError(message);
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        credErrorBottomRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      });
    }
  }, []);

  const tRef = useRef(t);
  tRef.current = t;

  const loadProfile = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const [res, reqRes, refRes] = await Promise.all([
          api.getProfile(),
          api.getProfileChangeRequests().catch(() => ({ requests: [] as ProfileChangeRequest[] })),
          api.getReferenceMembers().catch(() => ({ members: [] as Array<{ name: string; memberCode: string }> })),
        ]);
        populateForm(res.user);
        setChangeRequests(reqRes.requests.filter((r) => r.userId === user.id));
        setReferenceOptions(refRes.members || []);
      } catch (err) {
        setModal({
          mode: 'notice',
          tone: 'red',
          title: tRef.current('loadFailedTitle'),
          description: err instanceof Error ? err.message : tRef.current('loadFailedDesc'),
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [populateForm, user.id]
  );

  useEffect(() => {
    void loadProfile(false);

    const handleBackgroundSync = async () => {
      if (!editFormOpenRef.current && !mediaBusyRef.current) {
        await loadProfile(true);
        return;
      }
      // Keep active KYC edit form inputs & uploaded documents untouched while still syncing status & reference options
      try {
        const [res, reqRes, refRes] = await Promise.all([
          api.getProfile(),
          api.getProfileChangeRequests().catch(() => ({ requests: [] as ProfileChangeRequest[] })),
          api
            .getReferenceMembers()
            .catch(() => ({ members: [] as Array<{ name: string; memberCode: string }> })),
        ]);
        setProfile(res.user);
        setChangeRequests(reqRes.requests.filter((r) => r.userId === user.id));
        setReferenceOptions(refRes.members || []);
      } catch {
        // ignore silent background sync errors
      }
    };

    const onSyncEvent = () => {
      void handleBackgroundSync();
    };
    window.addEventListener('jiran:refresh', onSyncEvent);
    const unsubscribe = subscribeRealtimeEvents({
      'profile:updated': onSyncEvent,
      'members:updated': onSyncEvent,
    });
    return () => {
      window.removeEventListener('jiran:refresh', onSyncEvent);
      unsubscribe();
    };
  }, [loadProfile, user.id]);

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

  useEffect(() => {
    const syncLocal = () => {
      const local = getLocalDeviceForUser(user.id);
      setLocalDeviceId(local?.deviceId || null);
      setDeviceNameInput((prev) => prev || local?.deviceName || detectDefaultMobileDeviceName());
    };
    syncLocal();
    window.addEventListener('jiran:mobile-devices-updated', syncLocal);
    return () => window.removeEventListener('jiran:mobile-devices-updated', syncLocal);
  }, [user.id]);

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
    e.target.value = '';
    if (!file) return;
    if (activeUploadSlotsRef.current.has('applicant-photo')) return;
    if (!isValidRasterImageFile(file)) {
      const msg = tSignUp('errInvalidImage');
      setSlotError('applicant-photo', msg);
      setCredError(msg);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      const msg = tSignUp('errFileTooLarge');
      setSlotError('applicant-photo', msg);
      setCredError(msg);
      return;
    }

    activeUploadSlotsRef.current.add('applicant-photo');
    setCredError(null);
    setSlotError('applicant-photo', null);
    setPhotoUploading(true);

    try {
      const fileToUpload = await optimizePhotoForUpload(file);
      const res = await api.uploadFile(fileToUpload, {
        name: fileToUpload.name,
        category: 'member-kyc-photo',
        subject: name.trim() || email.trim() || profile.memberCode,
      });
      setPhotoBroken(false);
      setPhotoUrl(res.url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : tSignUp('errUploadFailed');
      setSlotError('applicant-photo', msg);
      setCredError(msg);
    } finally {
      activeUploadSlotsRef.current.delete('applicant-photo');
      setPhotoUploading(false);
    }
  }

  async function uploadSignatureFile(file: File) {
    if (activeUploadSlotsRef.current.has('signature')) return;
    activeUploadSlotsRef.current.add('signature');
    setSignatureUploading(true);
    setCredError(null);
    setSlotError('signature', null);
    try {
      const res = await api.uploadFile(file, {
        name: file.name,
        category: 'member-signature',
        subject: name.trim() || email.trim() || profile.memberCode,
      });
      setSignatureUrl(res.url);
      setPendingSignature(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : tSignUp('errSignatureUploadFailed');
      setSlotError('signature', msg);
      setCredError(msg);
    } finally {
      activeUploadSlotsRef.current.delete('signature');
      setSignatureUploading(false);
    }
  }

  function handleSignatureSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!isValidSignatureImageFile(file)) {
      const msg = tSignUp('errInvalidSignature');
      setSlotError('signature', msg);
      setCredError(msg);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      const msg = tSignUp('errSignatureSize');
      setSlotError('signature', msg);
      setCredError(msg);
      return;
    }

    const seq = ++signatureSelectSeqRef.current;
    setCredError(null);
    setSlotError('signature', null);
    const previewUrl = URL.createObjectURL(file);
    const img = new window.Image();
    img.decoding = 'async';
    let settled = false;

    const cleanup = () => {
      window.clearTimeout(timeoutId);
      img.onload = null;
      img.onerror = null;
    };

    const fail = () => {
      if (settled) return;
      settled = true;
      cleanup();
      URL.revokeObjectURL(previewUrl);
      if (seq !== signatureSelectSeqRef.current) return;
      const msg = tSignUp('errInvalidSignature');
      setSlotError('signature', msg);
      setCredError(msg);
    };

    const timeoutId = window.setTimeout(fail, 12_000);

    img.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (seq !== signatureSelectSeqRef.current) {
        URL.revokeObjectURL(previewUrl);
        return;
      }
      const width = img.naturalWidth;
      const height = img.naturalHeight;
      if (!width || !height) {
        URL.revokeObjectURL(previewUrl);
        const msg = tSignUp('errInvalidSignature');
        setSlotError('signature', msg);
        setCredError(msg);
        return;
      }
      if (width === 300 && height === 80) {
        URL.revokeObjectURL(previewUrl);
        void uploadSignatureFile(file);
      } else {
        setPendingSignature({ file, previewUrl, width, height });
      }
    };
    img.onerror = fail;
    img.src = previewUrl;
  }

  async function handleAutoResizeSignature() {
    if (!pendingSignature) return;
    setSignatureUploading(true);
    setCredError(null);
    setSlotError('signature', null);

    try {
      const resizedFile = await new Promise<File>((resolve, reject) => {
        const img = new window.Image();
        img.decoding = 'async';
        let settled = false;
        let canvas: HTMLCanvasElement | null = null;
        let blobTimeoutId: number | null = null;

        const finish = (err?: Error, fileOut?: File) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(loadTimeoutId);
          if (blobTimeoutId !== null) {
            window.clearTimeout(blobTimeoutId);
            blobTimeoutId = null;
          }
          img.onload = null;
          img.onerror = null;
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
            canvas = null;
          }
          if (err) {
            reject(err);
          } else if (fileOut) {
            resolve(fileOut);
          }
        };

        const loadTimeoutId = window.setTimeout(() => {
          finish(new Error('Signature image decode timed out.'));
        }, 12_000);

        img.onload = () => {
          if (settled) return;
          window.clearTimeout(loadTimeoutId);
          if (!img.naturalWidth || !img.naturalHeight) {
            finish(new Error('Invalid signature image dimensions.'));
            return;
          }
          canvas = document.createElement('canvas');
          canvas.width = 300;
          canvas.height = 80;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            finish(new Error('Canvas context unavailable'));
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, 300, 80);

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

          blobTimeoutId = window.setTimeout(() => {
            finish(new Error('Signature image encoding timed out.'));
          }, 12_000);

          try {
            canvas.toBlob((blob) => {
              if (!blob) {
                finish(new Error('Failed to generate 300×80 signature image.'));
                return;
              }
              finish(undefined, new File([blob], 'signature-300x80.png', { type: 'image/png' }));
            }, 'image/png');
          } catch (err) {
            finish(
              err instanceof Error ? err : new Error('Failed to generate 300×80 signature image.')
            );
          }
        };
        img.onerror = () => finish(new Error('Failed to load signature preview.'));
        img.src = pendingSignature.previewUrl;
      });

      await uploadSignatureFile(resizedFile);
    } catch (err) {
      const msg = err instanceof Error ? err.message : tSignUp('errSignatureUploadFailed');
      setSlotError('signature', msg);
      setCredError(msg);
      setSignatureUploading(false);
    }
  }

  async function handleNomineePhotoUpload(index: number, e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const slotKey = `nominee-${index}-photo`;
    if (activeUploadSlotsRef.current.has(slotKey)) return;
    if (!isValidRasterImageFile(file)) {
      const msg = tSignUp('errNomineeImage');
      setSlotError(slotKey, msg);
      setCredError(msg);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      const msg = tSignUp('errNomineeSize');
      setSlotError(slotKey, msg);
      setCredError(msg);
      return;
    }

    activeUploadSlotsRef.current.add(slotKey);
    setCredError(null);
    setSlotError(slotKey, null);
    setNominees((prev) =>
      prev.map((item, i) => (i === index ? { ...item, photoUploading: true } : item))
    );

    try {
      const fileToUpload = await optimizePhotoForUpload(file);
      const nomineeName = nomineesRef.current[index]?.name.trim();
      const res = await api.uploadFile(fileToUpload, {
        name: fileToUpload.name,
        category: 'nominee-kyc-photo',
        subject: nomineeName || name.trim() || `nominee-${index + 1}`,
      });
      setNominees((prev) =>
        prev.map((item, i) =>
          i === index ? { ...item, photoUrl: res.url, photoUploading: false } : item
        )
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : tSignUp('errNomineeUploadFailed');
      setSlotError(slotKey, msg);
      setCredError(msg);
      setNominees((prev) =>
        prev.map((item, i) => (i === index ? { ...item, photoUploading: false } : item))
      );
    } finally {
      activeUploadSlotsRef.current.delete(slotKey);
    }
  }

  async function uploadApplicantNidFile(
    side: 'front' | 'back',
    file: File,
    rethrowOnError = false
  ) {
    const slotKey = `applicant-${side}`;
    setCredError(null);
    setSlotError(slotKey, null);
    if (side === 'front') {
      setNidFrontUploading(true);
    } else {
      setNidBackUploading(true);
    }

    try {
      const res = await api.uploadFile(file, {
        name: file.name,
        category: side === 'front' ? 'member-nid-front' : 'member-nid-back',
        subject: name.trim() || email.trim() || profile.memberCode,
      });
      if (side === 'front') {
        setNidFrontUrl(res.url);
      } else {
        setNidBackUrl(res.url);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : tSignUp('errUploadFailed');
      setSlotError(slotKey, msg);
      setCredError(msg);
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
    const slotKey = `applicant-${side}`;

    if (!isValidIdentityImageFile(file)) {
      const msg = tSignUp('errIdentityImageType');
      setSlotError(slotKey, msg);
      setCredError(msg);
      return;
    }
    if (file.size > MAX_IDENTITY_DOC_BYTES) {
      setCredError(null);
      setSlotError(slotKey, null);
      setPendingIdentityDocOptimize({
        file,
        documentLabel: side === 'front' ? tSignUp('nidFrontLabel') : tSignUp('nidBackLabel'),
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
    const slotKey = `nominee-${index}-${side}`;
    setCredError(null);
    setSlotError(slotKey, null);
    const uploadingField =
      side === 'front' ? 'identityFrontUploading' : 'identityBackUploading';
    const urlField = side === 'front' ? 'identityFrontUrl' : 'identityBackUrl';

    setNominees((prev) =>
      prev.map((item, i) => (i === index ? { ...item, [uploadingField]: true } : item))
    );

    try {
      const nomineeName = nomineesRef.current[index]?.name.trim();
      const res = await api.uploadFile(file, {
        name: file.name,
        category: side === 'front' ? 'nominee-identity-front' : 'nominee-identity-back',
        subject: nomineeName || name.trim() || `nominee-${index + 1}`,
      });
      setNominees((prev) =>
        prev.map((item, i) =>
          i === index ? { ...item, [urlField]: res.url, [uploadingField]: false } : item
        )
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : tSignUp('errUploadFailed');
      setSlotError(slotKey, msg);
      setCredError(msg);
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
    const slotKey = `nominee-${index}-${side}`;

    if (!isValidIdentityImageFile(file)) {
      const msg = tSignUp('errIdentityImageType');
      setSlotError(slotKey, msg);
      setCredError(msg);
      return;
    }
    if (file.size > MAX_IDENTITY_DOC_BYTES) {
      setCredError(null);
      setSlotError(slotKey, null);
      const isBirthReg = nomineesRef.current[index]?.identityDocType === 'birth_reg';
      const docLabel = isBirthReg
        ? side === 'front'
          ? tSignUp('birthRegFrontLabel')
          : tSignUp('birthRegBackLabel')
        : side === 'front'
          ? tSignUp('nomineeIdentityFrontLabel')
          : tSignUp('nomineeIdentityBackLabel');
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

  function handleSaveContactInfo(e: FormEvent) {
    e.preventDefault();
    setCredError(null);

    if (
      !name.trim() ||
      !email.trim() ||
      !mobile.trim() ||
      !fatherName.trim() ||
      !motherName.trim() ||
      !dateOfBirth.trim() ||
      !gender ||
      !maritalStatus ||
      !nid.trim() ||
      !occupation.trim() ||
      !companyOrganization.trim()
    ) {
      reportCredError(t('missingCredentialsDesc'));
      return;
    }

    if (!isValidEmailSyntax(email.trim())) {
      reportCredError(t('errPrimaryEmailInvalid'));
      return;
    }

    if (maritalStatus === 'married' && !spouseName.trim()) {
      reportCredError(tSignUp('errSpouseRequired'));
      return;
    }

    const hasAnyBankInput = Boolean(
      bankName.trim() || branchName.trim() || accountName.trim() || accountNo.trim()
    );
    const requiresCompleteBank = Boolean(
      hasAnyBankInput || profile.registrationDetails?.primaryBankInfo
    );
    if (
      requiresCompleteBank &&
      (!bankName.trim() || !branchName.trim() || !accountName.trim() || !accountNo.trim())
    ) {
      reportCredError(tSignUp('errBankInfoRequired'));
      return;
    }

    const secondaryEmailCheck = validateOptionalSecondaryEmail(secondaryEmail, email);
    if (!secondaryEmailCheck.valid) {
      reportCredError(
        secondaryEmailCheck.reason === 'same_as_primary'
          ? t('errSecondaryEmailSameAsPrimary')
          : secondaryEmailCheck.reason === 'bangla'
            ? tSignUp('errEnglishOnlyField', { field: t('labelSecondaryEmail') })
            : t('errSecondaryEmailInvalid')
      );
      return;
    }

    const englishOnlyFields: Array<{ field: string; value: string }> = [
      { field: tSignUp('fullName'), value: name },
      { field: t('labelEmail'), value: email },
      { field: t('labelSecondaryEmail'), value: secondaryEmail },
      { field: tSignUp('fatherName'), value: fatherName },
      { field: tSignUp('motherName'), value: motherName },
      { field: tSignUp('spouseName'), value: maritalStatus === 'single' ? '' : spouseName },
      { field: tSignUp('mobile'), value: mobile },
      { field: tSignUp('nid'), value: nid },
      { field: tSignUp('referenceLabel'), value: referenceMemberName },
      { field: tSignUp('occupation'), value: occupation },
      { field: tSignUp('company'), value: companyOrganization },
      { field: tSignUp('whatsappLabel'), value: whatsapp },
      { field: tSignUp('facebookLabel'), value: facebook },
      { field: tSignUp('linkedinLabel'), value: linkedin },
      { field: tSignUp('bankNameLabel'), value: bankName },
      { field: tSignUp('branchNameLabel'), value: branchName },
      { field: tSignUp('accountNameLabel'), value: accountName },
      { field: tSignUp('accountNoLabel'), value: accountNo },
      { field: tSignUp('presentAddress'), value: presentAddress },
      { field: tSignUp('permanentAddress'), value: permanentAddress },
    ];
    for (const item of englishOnlyFields) {
      if (item.value && containsBanglaScript(item.value)) {
        reportCredError(tSignUp('errEnglishOnlyField', { field: item.field }));
        return;
      }
    }

    const banglaNameFields: Array<{ field: string; value: string }> = [
      { field: tSignUp('fullNameBn'), value: nameBn },
      { field: tSignUp('fatherNameBn'), value: fatherNameBn },
      { field: tSignUp('motherNameBn'), value: motherNameBn },
      { field: tSignUp('spouseNameBn'), value: maritalStatus === 'single' ? '' : spouseNameBn },
    ];
    for (const item of banglaNameFields) {
      if (item.value.trim() && !isValidBanglaName(item.value)) {
        reportCredError(tSignUp('errBanglaNameField', { field: item.field }));
        return;
      }
    }

    if (!isBdAddressComplete(presentAddressDetails)) {
      reportCredError(tSignUp('errPresentAddressIncomplete'));
      return;
    }
    if (!isBdAddressComplete(effectivePermanentAddressDetails)) {
      reportCredError(tSignUp('errPermanentAddressIncomplete'));
      return;
    }
    if (!nidFrontUrl) {
      reportCredError(tSignUp('errApplicantNidFrontRequired'));
      return;
    }
    if (!nidBackUrl) {
      reportCredError(tSignUp('errApplicantNidBackRequired'));
      return;
    }
    if (gender !== 'female' && !photoUrl) {
      reportCredError(tSignUp('errPhotoRequired'));
      return;
    }
    if (pendingSignature) {
      reportCredError(tSignUp('errSignaturePendingConfirm'));
      return;
    }
    if (!signatureUrl) {
      reportCredError(tSignUp('errSignatureRequired'));
      return;
    }

    const preparedNominees: NomineeInfo[] = [];
    const singleNominees = nominees.slice(0, 1);

    for (let i = 0; i < singleNominees.length; i += 1) {
      const n = singleNominees[i];
      const prefix = tSignUp('primaryNominee');
      const resolvedRelation =
        n.relation === OTHER_RELATION_VALUE ? n.customRelation.trim() : n.relation.trim();
      const resolvedAddressDetails = n.sameAsApplicantPresent
        ? nomineePresentAddressDetails
        : n.addressDetails;
      const resolvedAddress = formatBdAddress(resolvedAddressDetails);

      if (
        !n.name.trim() ||
        !n.dateOfBirth.trim() ||
        !n.gender ||
        !n.occupation.trim() ||
        !resolvedRelation ||
        !n.nidOrBirthReg.trim()
      ) {
        reportCredError(tSignUp('errNomineeIncomplete', { prefix }));
        return;
      }

      if (!isBdAddressComplete(resolvedAddressDetails)) {
        reportCredError(tSignUp('errNomineeAddressIncomplete', { prefix }));
        return;
      }

      const nomineeEnglishChecks: Array<{ field: string; value: string }> = [
        { field: `${prefix} · ${tSignUp('nomineeName')}`, value: n.name },
        { field: `${prefix} · ${tSignUp('occupation')}`, value: n.occupation },
        { field: `${prefix} · ${tSignUp('relation')}`, value: resolvedRelation },
        { field: `${prefix} · ${tSignUp('nidBirthReg')}`, value: n.nidOrBirthReg },
        { field: `${prefix} · ${tSignUp('nomineeMobile')}`, value: n.mobile },
        { field: `${prefix} · ${tSignUp('nomineeAddress')}`, value: resolvedAddress },
      ];
      for (const item of nomineeEnglishChecks) {
        if (item.value && containsBanglaScript(item.value)) {
          reportCredError(tSignUp('errEnglishOnlyField', { field: item.field }));
          return;
        }
      }
      if (n.nameBn.trim() && !isValidBanglaName(n.nameBn)) {
        reportCredError(tSignUp('errBanglaNameField', { field: `${prefix} · ${tSignUp('nomineeNameBn')}` }));
        return;
      }

      if (n.gender !== 'female' && !n.photoUrl) {
        reportCredError(tSignUp('errNomineePhotoRequired', { prefix }));
        return;
      }

      const nomineeDocLabel =
        n.identityDocType === 'birth_reg' ? tSignUp('docTypeBirthReg') : tSignUp('docTypeNid');
      if (!n.identityFrontUrl) {
        reportCredError(tSignUp('errNomineeIdentityFrontRequired', { prefix, docType: nomineeDocLabel }));
        return;
      }
      if (n.identityDocType === 'nid' && !n.identityBackUrl) {
        reportCredError(tSignUp('errNomineeIdentityBackRequired', { prefix }));
        return;
      }

      preparedNominees.push({
        name: n.name.trim(),
        nameBn: n.nameBn.trim() || undefined,
        dateOfBirth: n.dateOfBirth.trim(),
        gender: n.gender,
        occupation: n.occupation.trim(),
        relation: resolvedRelation,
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

    const payload: ProfileChangePayload = {
      name: name.trim(),
      nameBn: nameBn.trim(),
      email: email.trim(),
      secondaryEmail: secondaryEmailCheck.normalized ?? '',
      fatherName: fatherName.trim(),
      fatherNameBn: fatherNameBn.trim(),
      motherName: motherName.trim(),
      motherNameBn: motherNameBn.trim(),
      gender: gender as MemberGender,
      maritalStatus: maritalStatus as MaritalStatus,
      spouseName: maritalStatus === 'single' ? '' : spouseName.trim(),
      spouseNameBn: maritalStatus === 'single' ? '' : spouseNameBn.trim(),
      dateOfBirth: dateOfBirth.trim(),
      referenceMemberName: referenceMemberName.trim(),
      mobile: mobile.trim(),
      occupation: occupation.trim(),
      companyOrganization: companyOrganization.trim(),
      nid: nid.trim(),
      presentAddress,
      permanentAddress,
      presentAddressDetails: { ...presentAddressDetails },
      permanentAddressDetails: { ...effectivePermanentAddressDetails },
      socialMedia: {
        whatsapp: whatsapp.trim() || undefined,
        facebook: facebook.trim() || undefined,
        linkedin: linkedin.trim() || undefined,
      },
      primaryBankInfo: hasAnyBankInput
        ? {
            bankName: bankName.trim(),
            branchName: branchName.trim(),
            accountName: accountName.trim(),
            accountNo: accountNo.trim(),
          }
        : undefined,
      photoUrl: gender === 'female' ? '' : photoUrl,
      nidFrontUrl,
      nidBackUrl,
      signatureUrl,
      nominees: preparedNominees,
    };

    const savedReg = profile.registrationDetails;
    const savedPresentDetails = hydrateStructuredBdAddress(
      savedReg?.presentAddressDetails,
      savedReg?.presentAddress
    );
    const savedPermanentDetails = hydrateStructuredBdAddress(
      savedReg?.permanentAddressDetails,
      savedReg?.permanentAddress
    );

    const changedFields = new Set<string>();
    if ((payload.name || '') !== (profile.name || '').trim()) changedFields.add('name');
    if ((payload.nameBn || '') !== (savedReg?.nameBn || '').trim()) changedFields.add('nameBn');
    if ((payload.email || '').toLowerCase() !== (profile.email || '').trim().toLowerCase()) {
      changedFields.add('email');
    }
    if (
      (payload.secondaryEmail || '').toLowerCase() !==
      (savedReg?.secondaryEmail || '').trim().toLowerCase()
    ) {
      changedFields.add('secondaryEmail');
    }
    if ((payload.fatherName || '') !== (savedReg?.fatherName || '').trim()) {
      changedFields.add('fatherName');
    }
    if ((payload.fatherNameBn || '') !== (savedReg?.fatherNameBn || '').trim()) {
      changedFields.add('fatherNameBn');
    }
    if ((payload.motherName || '') !== (savedReg?.motherName || '').trim()) {
      changedFields.add('motherName');
    }
    if ((payload.motherNameBn || '') !== (savedReg?.motherNameBn || '').trim()) {
      changedFields.add('motherNameBn');
    }
    if ((payload.gender || '') !== (savedReg?.gender || '')) changedFields.add('gender');
    if ((payload.maritalStatus || '') !== (savedReg?.maritalStatus || '')) {
      changedFields.add('maritalStatus');
    }
    const savedSpouse = savedReg?.maritalStatus === 'single' ? '' : (savedReg?.spouseName || '').trim();
    const savedSpouseBn =
      savedReg?.maritalStatus === 'single' ? '' : (savedReg?.spouseNameBn || '').trim();
    if ((payload.spouseName || '') !== savedSpouse) changedFields.add('spouseName');
    if ((payload.spouseNameBn || '') !== savedSpouseBn) changedFields.add('spouseNameBn');
    if ((payload.dateOfBirth || '') !== (savedReg?.dateOfBirth || '').trim()) {
      changedFields.add('dateOfBirth');
    }
    if ((payload.referenceMemberName || '') !== (savedReg?.referenceMemberName || '').trim()) {
      changedFields.add('referenceMemberName');
    }
    if ((payload.mobile || '') !== (savedReg?.mobile || '').trim()) changedFields.add('mobile');
    if ((payload.occupation || '') !== (savedReg?.occupation || '').trim()) {
      changedFields.add('occupation');
    }
    if ((payload.companyOrganization || '') !== (savedReg?.companyOrganization || '').trim()) {
      changedFields.add('companyOrganization');
    }
    if ((payload.nid || '') !== (savedReg?.nid || '').trim()) changedFields.add('nid');
    if (
      !areBdAddressesEqual(presentAddressDetails, savedPresentDetails) ||
      presentAddress !== (savedReg?.presentAddress || '').trim()
    ) {
      changedFields.add('presentAddress');
    }
    if (
      !areBdAddressesEqual(effectivePermanentAddressDetails, savedPermanentDetails) ||
      permanentAddress !== (savedReg?.permanentAddress || '').trim()
    ) {
      changedFields.add('permanentAddress');
    }
    if (
      (payload.socialMedia?.whatsapp || '') !== (savedReg?.socialMedia?.whatsapp || '').trim() ||
      (payload.socialMedia?.facebook || '') !== (savedReg?.socialMedia?.facebook || '').trim() ||
      (payload.socialMedia?.linkedin || '') !== (savedReg?.socialMedia?.linkedin || '').trim()
    ) {
      changedFields.add('socialMedia');
    }
    if (
      (payload.primaryBankInfo?.bankName || '') !== (savedReg?.primaryBankInfo?.bankName || '').trim() ||
      (payload.primaryBankInfo?.branchName || '') !== (savedReg?.primaryBankInfo?.branchName || '').trim() ||
      (payload.primaryBankInfo?.accountName || '') !== (savedReg?.primaryBankInfo?.accountName || '').trim() ||
      (payload.primaryBankInfo?.accountNo || '') !== (savedReg?.primaryBankInfo?.accountNo || '').trim()
    ) {
      changedFields.add('primaryBankInfo');
    }
    if ((payload.photoUrl || '') !== (savedReg?.photoUrl || profile.photoUrl || '').trim()) {
      changedFields.add('photoUrl');
    }
    if ((payload.nidFrontUrl || '') !== (savedReg?.nidFrontUrl || '').trim()) {
      changedFields.add('nidFrontUrl');
    }
    if ((payload.nidBackUrl || '') !== (savedReg?.nidBackUrl || '').trim()) {
      changedFields.add('nidBackUrl');
    }
    if ((payload.signatureUrl || '') !== (savedReg?.signatureUrl || '').trim()) {
      changedFields.add('signatureUrl');
    }
    const normalizeNomineeCompare = (list: NomineeInfo[] = []) =>
      list.map((item) => ({
        name: item.name.trim(),
        nameBn: (item.nameBn || '').trim(),
        dateOfBirth: item.dateOfBirth.trim(),
        gender: item.gender,
        occupation: item.occupation.trim(),
        relation: item.relation.trim(),
        sharePercentage: Number(item.sharePercentage),
        nidOrBirthReg: item.nidOrBirthReg.trim(),
        identityDocType: item.identityDocType || 'nid',
        identityFrontUrl: (item.identityFrontUrl || '').trim(),
        identityBackUrl: (item.identityBackUrl || '').trim(),
        mobile: (item.mobile || '').trim(),
        address: item.address.trim(),
        photoUrl: item.gender === 'female' ? '' : (item.photoUrl || '').trim(),
      }));
    if (
      JSON.stringify(normalizeNomineeCompare(preparedNominees)) !==
      JSON.stringify(normalizeNomineeCompare(savedReg?.nominees || []))
    ) {
      changedFields.add('nominees');
    }

    if (changedFields.size === 0) {
      reportCredError(t('noChangesDetected'));
      return;
    }

    const previewRegistrationDetails: UserRegistrationDetails = {
      nameBn: payload.nameBn || undefined,
      secondaryEmail: payload.secondaryEmail || undefined,
      fatherName: payload.fatherName || undefined,
      fatherNameBn: payload.fatherNameBn || undefined,
      motherName: payload.motherName || undefined,
      motherNameBn: payload.motherNameBn || undefined,
      gender: payload.gender,
      maritalStatus: payload.maritalStatus,
      spouseName: payload.spouseName || undefined,
      spouseNameBn: payload.spouseNameBn || undefined,
      dateOfBirth: payload.dateOfBirth || '',
      referenceMemberName: payload.referenceMemberName || '',
      mobile: payload.mobile || '',
      occupation: payload.occupation || '',
      companyOrganization: payload.companyOrganization || '',
      nid: payload.nid || '',
      presentAddress: payload.presentAddress || '',
      permanentAddress: payload.permanentAddress || '',
      presentAddressDetails: payload.presentAddressDetails,
      permanentAddressDetails: payload.permanentAddressDetails,
      socialMedia: payload.socialMedia,
      primaryBankInfo: payload.primaryBankInfo,
      photoUrl: payload.photoUrl || '',
      nidFrontUrl: payload.nidFrontUrl || undefined,
      nidBackUrl: payload.nidBackUrl || undefined,
      signatureUrl: payload.signatureUrl || undefined,
      agreementPhotoUrl: savedReg?.agreementPhotoUrl,
      nominees: preparedNominees,
      digitalAgreement: savedReg?.digitalAgreement,
    };
    const previewSubmittedAt = new Date().toISOString();

    setModal({
      mode: 'confirm',
      tone: 'emerald',
      maxWidthClass: 'max-w-4xl',
      title:
        user.role === 'admin'
          ? t('confirmSaveAdminTitle')
          : t('confirmSaveMemberTitle'),
      description:
        user.role === 'admin'
          ? t('confirmSaveAdminDesc')
          : t('confirmSaveMemberDesc'),
      customContent: (
        <MemberAgreementPaperPreview
          applicantName={payload.name || profile.name}
          email={payload.email || profile.email}
          memberCode={profile.memberCode}
          status={profile.status}
          submittedAt={previewSubmittedAt}
          registrationDetails={previewRegistrationDetails}
          changedFields={changedFields}
          statusNote={
            user.role === 'admin' ? 'Direct Admin Update' : 'Pending Admin Approval'
          }
        />
      ),
      secondaryAction: {
        label: tCommon('downloadPdf'),
        onClick: () => {
          void downloadMembershipApplicationPdf({
            applicantName: payload.name || profile.name,
            email: payload.email || profile.email,
            memberCode: profile.memberCode,
            status: profile.status,
            submittedAt: previewSubmittedAt,
            registrationDetails: previewRegistrationDetails,
            locale,
          });
        },
      },
      confirmLabel: user.role === 'admin' ? t('confirmSaveAdminBtn') : t('confirmSaveMemberBtn'),
      run: async () => {
        setSaving(true);
        try {
          const res = await api.updateProfile(payload);
          if (res.pendingApproval) {
            if (res.request) {
              const newReq = res.request;
              setChangeRequests((prev) => [
                newReq,
                ...prev.filter((r) => r.status !== 'pending'),
              ]);
            }
            populateForm(res.user);
            setModal(null);
            toast.success(
              t('updateSubmittedTitle'),
              res.message || t('updateSubmittedDesc')
            );
            if (typeof window !== 'undefined') {
              window.requestAnimationFrame(() => {
                contactSectionRef.current?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'start',
                });
              });
            }
            void Promise.all([
              loadProfile(true),
              onRefresh(),
              queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.profileChangeRequests() }),
              queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.overview() }),
              queryClient.invalidateQueries({ queryKey: queryKeys.auth.me() }),
              queryClient.invalidateQueries({ queryKey: queryKeys.members.all }),
            ]);
          } else {
            populateForm(res.user);
            setUser(res.user);
            setModal(null);
            toast.success(t('profileSavedTitle'), t('profileSavedDesc'));
            void Promise.all([
              loadProfile(true),
              onRefresh(),
              queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.profileChangeRequests() }),
              queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.overview() }),
              queryClient.invalidateQueries({ queryKey: queryKeys.auth.me() }),
              queryClient.invalidateQueries({ queryKey: queryKeys.members.all }),
            ]);
          }
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('saveFailedTitle'),
            description:
              err instanceof Error ? err.message : t('saveFailedDesc'),
          });
        } finally {
          setSaving(false);
        }
      },
    });
  }

  function handlePasswordChange(e: FormEvent) {
    e.preventDefault();
    if (newPassword.length < 8) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('passwordShortTitle'),
        description: t('passwordShortDesc'),
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('passwordMismatchTitle'),
        description: t('passwordMismatchDesc'),
      });
      return;
    }
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('confirmPasswordTitle'),
      description: t('confirmPasswordDesc'),
      confirmLabel: t('confirmPasswordBtn'),
      run: async () => {
        setPasswordBusy(true);
        try {
          const res = await api.changePassword(currentPassword, newPassword);
          setUser(res.user);
          setCurrentPassword('');
          setNewPassword('');
          setConfirmPassword('');
          setModal(null);
          toast.success(t('passwordUpdatedTitle'), t('passwordUpdatedDesc'));
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('passwordFailedTitle'),
            description: err instanceof Error ? err.message : t('passwordFailedDesc'),
          });
        } finally {
          setPasswordBusy(false);
        }
      },
    });
  }

  async function handleStart2faSetup() {
    setTotpBusy(true);
    try {
      const res = await api.setup2fa();
      setTotpSetupData(res);
      setTotpCodeInput('');
    } catch (err) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('totpSetupFailedTitle'),
        description: err instanceof Error ? err.message : t('totpSetupFailedDesc'),
      });
    } finally {
      setTotpBusy(false);
    }
  }

  function handleEnable2fa(e: FormEvent) {
    e.preventDefault();
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('confirmEnable2faTitle'),
      description: t('confirmEnable2faDesc'),
      details: [{ label: t('detailVerificationCode'), value: totpCodeInput.trim() }],
      confirmLabel: t('confirmEnable2faBtn'),
      run: async () => {
        setTotpBusy(true);
        try {
          const res = await api.enable2fa(totpCodeInput.trim());
          setUser(res.user);
          setProfile(res.user);
          setTotpSetupData(null);
          setTotpCodeInput('');
          setModal(null);
          await onRefresh();
          toast.success(t('enabled2faTitle'), t('enabled2faDesc'));
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('verifyFailedTitle'),
            description: err instanceof Error ? err.message : t('verifyFailedDesc'),
          });
        } finally {
          setTotpBusy(false);
        }
      },
    });
  }

  function handleRegisterMobileDevice(e: FormEvent) {
    e.preventDefault();
    const cleanPin = devicePin.trim();
    const cleanConfirm = devicePinConfirm.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('invalidPinTitle'),
        description: t('invalidPinDesc'),
      });
      return;
    }
    if (cleanPin !== cleanConfirm) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('pinMismatchTitle'),
        description: t('pinMismatchDesc'),
      });
      return;
    }

    const label = deviceNameInput.trim() || detectDefaultMobileDeviceName();
    const registeredList = profile.registeredDevices || [];
    const matchedServerLocal =
      localDeviceId && registeredList.some((d) => d.deviceId === localDeviceId)
        ? localDeviceId
        : undefined;

    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: matchedServerLocal ? t('confirmUpdatePinTitle') : t('confirmRegisterDeviceTitle'),
      description: matchedServerLocal
        ? t('confirmUpdatePinDesc')
        : t('confirmRegisterDeviceDesc'),
      details: [
        { label: t('detailAccount'), value: `${profile.name} (${profile.memberCode})` },
        { label: t('detailDeviceName'), value: label },
      ],
      confirmLabel: matchedServerLocal ? t('confirmUpdatePinBtn') : t('confirmRegisterDeviceBtn'),
      run: async () => {
        setDevicePinBusy(true);
        try {
          const res = await api.registerMobileDevice({
            pin: cleanPin,
            deviceName: label,
            existingDeviceId: matchedServerLocal,
          });
          saveRegisteredMobileAccount({
            userId: res.user.id,
            name: res.user.name,
            email: res.user.email,
            memberCode: res.user.memberCode,
            role: res.user.role,
            photoUrl: res.user.photoUrl,
            deviceId: res.device.deviceId,
            deviceSecret: res.deviceSecret,
            deviceName: res.device.deviceName,
            registeredAt: res.device.createdAt,
            lastUsedAt: res.device.lastUsedAt,
          });
          setLocalDeviceId(res.device.deviceId);
          setUser(res.user);
          setProfile(res.user);
          setDevicePin('');
          setDevicePinConfirm('');
          setModal(null);
          toast.success(
            matchedServerLocal ? t('pinUpdatedTitle') : t('deviceRegisteredTitle'),
            t('deviceRegisteredDesc')
          );
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('deviceRegFailedTitle'),
            description:
              err instanceof Error ? err.message : t('deviceRegFailedDesc'),
          });
        } finally {
          setDevicePinBusy(false);
        }
      },
    });
  }

  function handleRevokeMobileDevice(deviceId: string, deviceName: string) {
    setModal({
      mode: 'confirm',
      tone: 'red',
      title: t('confirmRemoveDeviceTitle'),
      description: t('confirmRemoveDeviceDesc', { deviceName }),
      details: [{ label: t('detailDevice'), value: deviceName }],
      confirmLabel: t('confirmRemoveDeviceBtn'),
      run: async () => {
        setDevicePinBusy(true);
        try {
          const res = await api.revokeMobileDevice(deviceId);
          if (localDeviceId === deviceId) {
            removeRegisteredMobileAccount(profile.id, deviceId);
            setLocalDeviceId(null);
          }
          setUser(res.user);
          setProfile(res.user);
          setModal(null);
          toast.success(
            t('deviceRemovedTitle'),
            t('deviceRemovedDesc', { deviceName })
          );
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('deviceRemoveFailedTitle'),
            description:
              err instanceof Error ? err.message : t('deviceRemoveFailedDesc'),
          });
        } finally {
          setDevicePinBusy(false);
        }
      },
    });
  }

  function handleDisable2fa(e: FormEvent) {
    e.preventDefault();
    setModal({
      mode: 'confirm',
      tone: 'red',
      title: t('confirmDisable2faTitle'),
      description: t('confirmDisable2faDesc'),
      confirmLabel: t('confirmDisable2faBtn'),
      run: async () => {
        setTotpBusy(true);
        try {
          const res = await api.disable2fa(totpCodeInput.trim());
          setUser(res.user);
          setProfile(res.user);
          setTotpCodeInput('');
          setModal(null);
          await onRefresh();
          toast.success(t('disabled2faTitle'), t('disabled2faDesc'));
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('disable2faFailedTitle'),
            description: err instanceof Error ? err.message : t('disable2faFailedDesc'),
          });
        } finally {
          setTotpBusy(false);
        }
      },
    });
  }

  async function handleTogglePref(key: keyof NotificationPreferences) {
    const currentVal = key === 'pushAlerts' ? prefs.pushAlerts !== false : Boolean(prefs[key]);
    const nextVal = !currentVal;
    const next = { ...prefs, [key]: nextVal };
    setPrefs(next);
    setPrefsBusy(true);
    try {
      const res = await api.updatePreferences({ [key]: nextVal });
      setUser(res.user);
      setProfile(res.user);
      setPrefs(res.user.notificationPreferences || next);
      if (key === 'pushAlerts') {
        if (nextVal) {
          void syncFcmPushSubscription({ requestPermission: true });
        } else {
          void unregisterFcmPushSubscription();
        }
      }
    } catch (err) {
      setPrefs(prefs);
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('prefFailedTitle'),
        description:
          err instanceof Error ? err.message : t('prefFailedDesc'),
      });
    } finally {
      setPrefsBusy(false);
    }
  }

  const reg = profile.registrationDetails;
  const portraitUrl = reg?.photoUrl || profile.photoUrl;
  const agreementUrl = reg?.agreementPhotoUrl;

  const statusMeta =
    profile.status === 'active'
      ? {
          label: t('status.active.label'),
          shortLabel: t('status.active.short'),
          description: t('status.active.desc'),
          Icon: CheckCircle2,
          toneClass: 'text-emerald-700 dark:text-emerald-400',
          boxClass:
            'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60',
        }
      : profile.status === 'pending_approval'
        ? {
            label: t('status.pending_approval.label'),
            shortLabel: t('status.pending_approval.short'),
            description: t('status.pending_approval.desc'),
            Icon: Clock,
            toneClass: 'text-amber-700 dark:text-amber-400',
            boxClass:
              'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60',
          }
        : profile.status === 'pending_activation'
          ? {
              label: t('status.pending_activation.label'),
              shortLabel: t('status.pending_activation.short'),
              description: t('status.pending_activation.desc'),
              Icon: Clock,
              toneClass: 'text-teal-700 dark:text-teal-400',
              boxClass:
                'bg-teal-50/80 dark:bg-teal-950/30 border-teal-200 dark:border-teal-900/60',
            }
          : {
              label: t('status.suspended.label'),
              shortLabel: t('status.suspended.short'),
              description: t('status.suspended.desc'),
              Icon: AlertCircle,
              toneClass: 'text-rose-700 dark:text-rose-400',
              boxClass: 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/60',
            };

  const StatusIcon = statusMeta.Icon;

  const expandableCardClass = (expanded: boolean) =>
    `bg-white dark:bg-slate-900/95 border rounded-2xl shadow-xs transition-colors duration-150 ${
      expanded
        ? 'border-slate-300/95 dark:border-slate-700'
        : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
    }`;

  const expandableHeaderBtnClass = (expanded: boolean) =>
    `w-full px-5 py-4 sm:px-6 sm:py-5 flex items-center justify-between gap-4 text-left cursor-pointer transition-colors ${
      expanded
        ? 'rounded-t-2xl hover:bg-slate-50/60 dark:hover:bg-slate-800/30'
        : 'rounded-2xl hover:bg-slate-50/70 dark:hover:bg-slate-800/35'
    }`;

  const fieldLabelClass =
    'block text-xs sm:text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1.5';
  const fieldInputBase =
    'w-full min-h-[42px] px-3.5 py-2 text-sm rounded-lg border bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 transition-colors';
  const fieldInputNormal = `${fieldInputBase} border-slate-200 dark:border-slate-700 focus:ring-emerald-600/20 focus:border-emerald-600`;
  const fieldInputError = `${fieldInputBase} border-rose-400 dark:border-rose-700 focus:ring-rose-500/25 focus:border-rose-500`;
  const subPanelClass =
    'rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/45 p-4 sm:p-5';

  if (loading) {
    return (
      <div className="space-y-6">
        <section className="jiran-card-emerald border rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-4">
            <Skeleton width={64} height={64} borderRadius={12} />
            <div className="space-y-1.5">
              <Skeleton width={200} height={20} />
              <Skeleton width={260} height={14} />
            </div>
          </div>
          <Skeleton height={56} />
        </section>
        <section className="bg-white dark:bg-slate-900/95 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 sm:p-6">
          <Skeleton height={240} />
        </section>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28 }}
      className="space-y-6"
    >
      {/* Membership Status & Identity Summary */}
      <section className="jiran-card-emerald border rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            {toSafeHref(portraitUrl) && !photoBroken ? (
              <a
                href={toSafeHref(portraitUrl)}
                target="_blank"
                rel="noopener noreferrer"
                className="w-16 h-16 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shrink-0 block"
              >
                <img
                  src={portraitUrl}
                  alt={t('portraitAlt', { name: profile.name })}
                  referrerPolicy="no-referrer"
                  onError={() => setPhotoBroken(true)}
                  className="w-full h-full object-cover"
                />
              </a>
            ) : (
              <div className="w-16 h-16 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 flex items-center justify-center text-base font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                {profile.name.slice(0, 2).toUpperCase()}
              </div>
            )}

            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
                <UserIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t('eyebrow')}</span>
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white truncate">
                {profile.name}
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                <span>{profile.memberCode}</span>
                <span aria-hidden="true">·</span>
                <span className="capitalize font-sans">{translateRoleLabel(profile.role, locale)}</span>
                <span aria-hidden="true">·</span>
                <span className="font-sans">{t('joinedPrefix', { date: formatDateTime(profile.joinedAt) })}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadProfile(true)}
            className="w-full md:w-auto justify-center min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-emerald-300 dark:hover:border-emerald-700 disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-stretch md:self-center cursor-pointer transition-all duration-150 active:scale-[0.98]"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{t('refreshProfile')}</span>
          </button>
        </div>

        {/* Current Membership Status Strip */}
        <div className={`p-3.5 sm:p-4 rounded-xl border flex items-start gap-3 ${statusMeta.boxClass}`}>
          <StatusIcon className={`w-5 h-5 shrink-0 mt-0.5 ${statusMeta.toneClass}`} aria-hidden="true" />
          <div className="space-y-0.5 min-w-0">
            <div className={`text-xs font-semibold ${statusMeta.toneClass}`}>
              {t('membershipStatusLine', {
                label: statusMeta.label,
                short: statusMeta.shortLabel,
              })}
            </div>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {statusMeta.description}
            </p>
          </div>
        </div>
      </section>

      {/* Registration KYC Details (Read-Only) + Editable Contact Info */}
      <div className="grid grid-cols-1 gap-6">
        {/* Read-Only Registration Details */}
        <section className={expandableCardClass(expandedTopics.credentials)}>
          <button
            type="button"
            onClick={() => toggleTopic('credentials')}
            aria-expanded={expandedTopics.credentials}
            className={expandableHeaderBtnClass(expandedTopics.credentials)}
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/45 border border-teal-200/80 dark:border-teal-900/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                <FileText className="w-4.5 h-4.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-mono font-medium text-teal-700 dark:text-teal-400 truncate">
                  {profile.memberCode}
                </div>
                <h3 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                  {t('credentialsTitle')}
                </h3>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <span className={`text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${statusMeta.toneClass}`}>
                <StatusIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">{statusMeta.shortLabel}</span>
              </span>
              <span className="w-8 h-8 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/80 flex items-center justify-center">
                <ChevronDown
                  aria-hidden="true"
                  className={`w-4 h-4 transition-transform duration-200 ${
                    expandedTopics.credentials
                      ? 'rotate-180 text-teal-600 dark:text-teal-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
              </span>
            </div>
          </button>

          <AnimatePresence initial={false}>
            {expandedTopics.credentials && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
              >
                <div className="px-5 pb-5 sm:px-6 sm:pb-6 pt-5 border-t border-slate-200/80 dark:border-slate-800 space-y-6">
                  {/* Structured Multi-Column KYC Specification Grid */}
                  <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4">
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {t('fieldStatus')}
                      </dt>
                      <dd className={`mt-1 text-sm font-semibold inline-flex items-center gap-1.5 ${statusMeta.toneClass}`}>
                        <StatusIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{statusMeta.label}</span>
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {t('fieldMemberCode')}
                      </dt>
                      <dd className="mt-1 text-sm font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {profile.memberCode}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {t('fieldNid')}
                      </dt>
                      <dd className="mt-1 text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white break-all">
                        {reg?.nid || t('nidNotProvided')}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {t('fieldDob')}
                      </dt>
                      <dd className="mt-1 text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                        {reg?.dateOfBirth || t('notProvided')}
                      </dd>
                    </div>
                    {reg?.nameBn && (
                      <div className="min-w-0">
                        <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          নাম (বাংলা)
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                          {reg.nameBn}
                        </dd>
                      </div>
                    )}
                    {reg?.fatherName && (
                      <div className="min-w-0">
                        <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {t('fieldFatherName')}
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                          <div>{reg.fatherName}</div>
                          {reg.fatherNameBn && (
                            <div className="text-xs font-normal text-slate-600 dark:text-slate-300 mt-0.5">
                              {reg.fatherNameBn}
                            </div>
                          )}
                        </dd>
                      </div>
                    )}
                    {reg?.motherName && (
                      <div className="min-w-0">
                        <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {t('fieldMotherName')}
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                          <div>{reg.motherName}</div>
                          {reg.motherNameBn && (
                            <div className="text-xs font-normal text-slate-600 dark:text-slate-300 mt-0.5">
                              {reg.motherNameBn}
                            </div>
                          )}
                        </dd>
                      </div>
                    )}
                    {reg?.gender && (
                      <div className="min-w-0">
                        <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {t('fieldGender')}
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                          {reg.gender === 'male'
                            ? t('genderMale')
                            : reg.gender === 'female'
                              ? t('genderFemale')
                              : t('genderOther')}
                        </dd>
                      </div>
                    )}
                    {reg?.maritalStatus && (
                      <div className="min-w-0">
                        <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {t('fieldMaritalStatus')}
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                          {reg.maritalStatus === 'single'
                            ? t('maritalSingle')
                            : reg.maritalStatus === 'married'
                              ? t('maritalMarried')
                              : reg.maritalStatus === 'widowed'
                                ? t('maritalWidowed')
                                : t('maritalDivorced')}
                        </dd>
                      </div>
                    )}
                    {(reg?.spouseName || reg?.spouseNameBn) && (
                      <div className="min-w-0">
                        <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {t('fieldSpouseName')}
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                          {reg.spouseName && <div>{reg.spouseName}</div>}
                          {reg.spouseNameBn && (
                            <div className="text-xs font-normal text-slate-600 dark:text-slate-300 mt-0.5">
                              {reg.spouseNameBn}
                            </div>
                          )}
                        </dd>
                      </div>
                    )}
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {t('fieldReferenceMember')}
                      </dt>
                      <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                        {reg?.referenceMemberName || t('referenceBootstrap')}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {t('fieldPrimaryEmail')}
                      </dt>
                      <dd className="mt-1 text-sm font-mono text-slate-900 dark:text-white break-all">
                        {profile.email}
                      </dd>
                    </div>
                    {reg?.secondaryEmail && (
                      <div className="min-w-0">
                        <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {t('fieldSecondaryEmail')}
                        </dt>
                        <dd className="mt-1 text-sm font-mono text-slate-900 dark:text-white break-all">
                          {reg.secondaryEmail}
                        </dd>
                      </div>
                    )}
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {t('fieldEncryptedMobile')}
                      </dt>
                      <dd className="mt-1 text-sm font-mono tabular-nums text-slate-900 dark:text-white">
                        {reg?.mobile || profile.phoneMasked || t('notSet')}
                      </dd>
                    </div>
                  </dl>

                  {reg?.primaryBankInfo &&
                    (reg.primaryBankInfo.bankName ||
                      reg.primaryBankInfo.branchName ||
                      reg.primaryBankInfo.accountName ||
                      reg.primaryBankInfo.accountNo) && (
                    <div className="pt-5 border-t border-slate-200/80 dark:border-slate-800 space-y-3">
                      <div className="text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                        <Landmark className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        <span>{t('primaryBankInfoTitle')}</span>
                      </div>
                      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/45 p-4">
                        <div>
                          <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            {t('bankName')}
                          </dt>
                          <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                            {reg.primaryBankInfo.bankName || '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            {t('branchName')}
                          </dt>
                          <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                            {reg.primaryBankInfo.branchName || '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            {t('accountName')}
                          </dt>
                          <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                            {reg.primaryBankInfo.accountName || '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            {t('accountNo')}
                          </dt>
                          <dd className="mt-1 text-sm font-mono tabular-nums font-semibold text-slate-900 dark:text-white break-all">
                            {reg.primaryBankInfo.accountNo || '—'}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  )}

                  {(reg?.socialMedia?.whatsapp ||
                    reg?.socialMedia?.facebook ||
                    reg?.socialMedia?.linkedin) && (
                    <div className="pt-5 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                      <div className="text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                        {t('socialProfilesTitle')}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                        {reg.socialMedia.whatsapp && (
                          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            <span className="font-sans text-slate-500 dark:text-slate-400 mr-1.5">
                              {t('whatsapp')}:
                            </span>
                            {reg.socialMedia.whatsapp}
                          </span>
                        )}
                        {toSafeHref(reg.socialMedia.facebook) && (
                          <a
                            href={toSafeHref(reg.socialMedia.facebook)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-teal-700 dark:text-teal-400 hover:underline"
                          >
                            <span>{t('facebook')}</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        )}
                        {toSafeHref(reg.socialMedia.linkedin) && (
                          <a
                            href={toSafeHref(reg.socialMedia.linkedin)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-400 hover:underline"
                          >
                            <span>{t('linkedin')}</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {((toSafeHref(agreementUrl) && !agreementBroken) ||
                    reg?.nidFrontUrl ||
                    reg?.nidBackUrl ||
                    toSafeHref(reg?.signatureUrl)) && (
                    <div className="pt-5 border-t border-slate-200/80 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {toSafeHref(agreementUrl) && !agreementBroken && (
                        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/45 p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {t('signedAgreementTitle')}
                            </span>
                            <a
                              href={toSafeHref(agreementUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 font-medium shrink-0"
                            >
                              <span>
                                {isPdfFileUrl(agreementUrl) ? t('openAgreementPdf') : t('openFullImage')}
                              </span>
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          </div>
                          {isPdfFileUrl(agreementUrl) ? (
                            <a
                              href={toSafeHref(agreementUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex items-center justify-between gap-3 hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors"
                            >
                              <div className="flex items-center gap-3 text-xs text-slate-700 dark:text-slate-300 min-w-0">
                                <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                                  <FileText className="w-4 h-4" aria-hidden="true" />
                                </div>
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 dark:text-white truncate">
                                    {t('signedAgreementPdfCardTitle')}
                                  </div>
                                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                    {agreementUrl?.toLowerCase().includes('imagekit.io')
                                      ? t('storedOnImageKit')
                                      : t('storedInVault')}
                                  </div>
                                </div>
                              </div>
                              <ExternalLink className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                            </a>
                          ) : (
                            <div className="rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 h-36">
                              <img
                                src={agreementUrl}
                                alt={t('signedAgreementAlt', { name: profile.name })}
                                referrerPolicy="no-referrer"
                                onError={() => setAgreementBroken(true)}
                                className="w-full h-full object-contain"
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {toSafeHref(reg?.signatureUrl) && (
                        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/45 p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {t('signatureTitle')}
                            </span>
                            <a
                              href={toSafeHref(reg?.signatureUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 font-medium shrink-0"
                            >
                              <span>{t('openFullImage')}</span>
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          </div>
                          <div className="w-[300px] max-w-full h-[80px] rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center p-1">
                            <img
                              src={reg?.signatureUrl}
                              alt={t('signatureAlt', { name: profile.name })}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain"
                            />
                          </div>
                        </div>
                      )}

                      {(reg?.nidFrontUrl || reg?.nidBackUrl) && (
                        <div className="lg:col-span-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/45 p-4 space-y-3">
                          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {tCommon('nominees.applicantNidDocsTitle')}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            {toSafeHref(reg.nidFrontUrl) && (
                              <a
                                href={toSafeHref(reg.nidFrontUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="group rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 space-y-2 hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors"
                              >
                                <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                                  <span>{tCommon('nominees.applicantNidFront')}</span>
                                  <ExternalLink className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
                                </div>
                                {!isDocUrlBroken(reg.nidFrontUrl) ? (
                                  <img
                                    src={reg.nidFrontUrl}
                                    alt={tCommon('nominees.applicantNidFront')}
                                    referrerPolicy="no-referrer"
                                    onError={() => markDocUrlBroken(reg.nidFrontUrl)}
                                    className="w-full h-32 rounded object-cover border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                                  />
                                ) : (
                                  <div className="w-full h-32 rounded border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                                    Preview unavailable
                                  </div>
                                )}
                              </a>
                            )}
                            {toSafeHref(reg.nidBackUrl) && (
                              <a
                                href={toSafeHref(reg.nidBackUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="group rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 space-y-2 hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors"
                              >
                                <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                                  <span>{tCommon('nominees.applicantNidBack')}</span>
                                  <ExternalLink className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
                                </div>
                                {!isDocUrlBroken(reg.nidBackUrl) ? (
                                  <img
                                    src={reg.nidBackUrl}
                                    alt={tCommon('nominees.applicantNidBack')}
                                    referrerPolicy="no-referrer"
                                    onError={() => markDocUrlBroken(reg.nidBackUrl)}
                                    className="w-full h-32 rounded object-cover border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                                  />
                                ) : (
                                  <div className="w-full h-32 rounded border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                                    Preview unavailable
                                  </div>
                                )}
                              </a>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {reg?.nominees && reg.nominees.length > 0 && (
                    <NomineeDetailsList nominees={reg.nominees} />
                  )}

                  {reg && (
                    <div className="pt-5 border-t border-slate-200/80 dark:border-slate-800">
                      <div className="p-4 sm:p-5 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/45 dark:bg-emerald-950/25 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs sm:text-[13px] font-semibold text-emerald-900 dark:text-emerald-200">
                            <JiranLogo size="xs" variant="mark" decorative className="w-5 h-5 rounded-md" />
                            <span>{t('digitalAgreementTitle')}</span>
                          </div>
                          <span className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                            {t('encryptedJsonBadge')}
                          </span>
                        </div>

                        {(() => {
                          const openAgreementPaperPreview = () => {
                            setModal({
                              mode: 'notice',
                              tone: 'slate',
                              maxWidthClass: 'max-w-4xl',
                              title: t('digitalAgreementTitle'),
                              description: t('previewAgreementModalDesc'),
                              customContent: (
                                <MemberAgreementPaperPreview
                                  applicantName={profile.name}
                                  email={profile.email}
                                  memberCode={profile.memberCode}
                                  status={profile.status}
                                  submittedAt={profile.joinedAt}
                                  registrationDetails={reg}
                                  footerRightText={t('a4FormatFooter')}
                                />
                              ),
                              secondaryAction: {
                                label: t('downloadApplicationPdf'),
                                onClick: () => {
                                  void downloadMembershipApplicationPdf({
                                    applicantName: profile.name,
                                    email: profile.email,
                                    memberCode: profile.memberCode,
                                    status: profile.status,
                                    submittedAt: profile.joinedAt,
                                    registrationDetails: reg,
                                    locale,
                                  });
                                },
                              },
                              confirmLabel: tCommon('close'),
                            });
                          };

                          return (
                            <>
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                <div className="flex-1 min-w-0">
                                  {reg.digitalAgreement ? (
                                    <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                                      <div>
                                        <dt className="text-slate-500 dark:text-slate-400">
                                          {t('agreementIdLabel')}
                                        </dt>
                                        <dd className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-white">
                                          {reg.digitalAgreement.agreementId}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt className="text-slate-500 dark:text-slate-400">
                                          {t('agreementSignedLabel')}
                                        </dt>
                                        <dd className="mt-0.5 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                          {formatDateTime(reg.digitalAgreement.signedAt)}
                                        </dd>
                                      </div>
                                      {reg.digitalAgreement.activatedAt && (
                                        <div>
                                          <dt className="text-slate-500 dark:text-slate-400">
                                            {t('agreementActivatedLabel')}
                                          </dt>
                                          <dd className="mt-0.5 font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                            {formatDateTime(reg.digitalAgreement.activatedAt)}
                                          </dd>
                                        </div>
                                      )}
                                      <div className="min-w-0">
                                        <dt className="text-slate-500 dark:text-slate-400">SHA-256</dt>
                                        <dd className="mt-0.5 font-mono text-slate-700 dark:text-slate-300 truncate">
                                          {reg.digitalAgreement.sha256Hash.slice(0, 16).toUpperCase()}…
                                        </dd>
                                      </div>
                                    </dl>
                                  ) : (
                                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                      {t('digitalAgreementDesc')}
                                    </p>
                                  )}
                                </div>

                                <AgreementQrThumbnail
                                  applicantName={profile.name}
                                  memberCode={profile.memberCode}
                                  status={profile.status}
                                  submittedAt={profile.joinedAt}
                                  registrationDetails={reg}
                                  alt={t('previewDigitalAgreement')}
                                  caption={t('qrVerifyBadge')}
                                  onClick={openAgreementPaperPreview}
                                />
                              </div>

                              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-3 border-t border-emerald-200/60 dark:border-emerald-900/50">
                                <button
                                  type="button"
                                  onClick={openAgreementPaperPreview}
                                  className="w-full sm:w-auto justify-center min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                                >
                                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>{t('previewDigitalAgreement')}</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={downloadingAppPdf}
                                  onClick={async () => {
                                    if (!reg || downloadingAppPdf) return;
                                    setDownloadingAppPdf(true);
                                    try {
                                      await downloadMembershipApplicationPdf({
                                        applicantName: profile.name,
                                        email: profile.email,
                                        memberCode: profile.memberCode,
                                        status: profile.status,
                                        submittedAt: profile.joinedAt,
                                        registrationDetails: reg,
                                        locale,
                                      });
                                    } finally {
                                      setDownloadingAppPdf(false);
                                    }
                                  }}
                                  className="w-full sm:w-auto justify-center min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors whitespace-nowrap"
                                >
                                  {downloadingAppPdf ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                  )}
                                  <span>
                                    {downloadingAppPdf ? t('generatingPdf') : t('downloadApplicationPdf')}
                                  </span>
                                </button>
                              </div>
                            </>
                          );
                        })()}
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* Editable Member Credentials Form (Matches User Registration Form without Password) */}
        <section
          ref={contactSectionRef}
          className={expandableCardClass(expandedTopics.contact)}
        >
          <button
            type="button"
            onClick={() => toggleTopic('contact')}
            aria-expanded={expandedTopics.contact}
            className={expandableHeaderBtnClass(expandedTopics.contact)}
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/45 border border-teal-200/80 dark:border-teal-900/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                <UserIcon className="w-4.5 h-4.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-mono font-medium text-teal-700 dark:text-teal-400 truncate">
                  {profile.email}
                </div>
                <h3 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                  {t('updateContactTitle')}
                </h3>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              {changeRequests.some((r) => r.status === 'pending') && (
                <Clock className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
              )}
              <span className="w-8 h-8 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/80 flex items-center justify-center">
                <ChevronDown
                  aria-hidden="true"
                  className={`w-4 h-4 transition-transform duration-200 ${
                    expandedTopics.contact
                      ? 'rotate-180 text-teal-600 dark:text-teal-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
              </span>
            </div>
          </button>

          <AnimatePresence initial={false}>
            {expandedTopics.contact && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
              >
                <div className="px-5 pb-5 sm:px-6 sm:pb-6 pt-5 border-t border-slate-200/80 dark:border-slate-800 space-y-6">
                  {user.role !== 'admin' && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {t('editsRequireApproval')}
                    </p>
                  )}

                  {locale === 'bn' && (
                    <div className="p-3.5 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-start gap-2.5">
                      <Languages
                        className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="space-y-0.5 text-xs">
                        <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                          {tSignUp('englishInputNoticeTitle')}
                        </p>
                        <p className="text-emerald-800 dark:text-emerald-300 leading-relaxed">
                          {tSignUp('englishInputNoticeDesc')}
                        </p>
                      </div>
                    </div>
                  )}

                  {(() => {
                    const pendingReq = changeRequests.find((r) => r.status === 'pending');
                    const latestReq = changeRequests[0];
                    if (pendingReq) {
                      const fieldLabels = formatProfileChangeEntries(pendingReq.requestedChanges)
                        .map((item) => item.label)
                        .join(', ');
                      return (
                        <div className="p-3.5 rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/35 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
                          <Clock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <div className="space-y-0.5">
                            <div className="font-semibold">
                              {t('pendingUpdateTitle', { date: formatDateTime(pendingReq.requestedAt) })}
                            </div>
                            <p className="leading-relaxed">
                              {t('pendingUpdateDesc', {
                                fields: fieldLabels || Object.keys(pendingReq.requestedChanges).join(', '),
                              })}
                            </p>
                          </div>
                        </div>
                      );
                    }
                    if (latestReq && latestReq.status === 'rejected') {
                      return (
                        <div className="p-3.5 rounded-xl border border-red-200/80 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/35 text-xs text-red-800 dark:text-red-300 flex items-start gap-2.5">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <div className="space-y-0.5">
                            <div className="font-semibold">
                              {t('declinedUpdateTitle', {
                                reviewer: latestReq.reviewerName || t('reviewerFallback'),
                              })}
                            </div>
                            {latestReq.reviewNote && (
                              <p className="leading-relaxed">{t('declineNote', { note: latestReq.reviewNote })}</p>
                            )}
                          </div>
                        </div>
                      );
                    }
                    return null;
                  })()}

                  <AnimatePresence>
                    {credError && (
                      <motion.div
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        role="alert"
                        className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 leading-relaxed flex items-start justify-between gap-2.5"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{credError}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCredError(null)}
                          aria-label={tCommon('close')}
                          className="p-0.5 rounded hover:bg-rose-200/50 dark:hover:bg-rose-900/50 cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <form noValidate onSubmit={handleSaveContactInfo} className="space-y-6">
                    {/* 01. Personal & Account Information (without password) */}
                    <div className="space-y-4">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                        {tSignUp('sec1')}
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        <div>
                          <label htmlFor="profile-name" className={fieldLabelClass}>
                            {tSignUp('fullName')} <span className="text-red-500">*</span>
                          </label>
                          <input
                            id="profile-name"
                            type="text"
                            required
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder={tSignUp('fullNamePh')}
                            className={containsBanglaScript(name) ? fieldInputError : fieldInputNormal}
                          />
                          {containsBanglaScript(name) && (
                            <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                              {tSignUp('errEnglishOnlyHint')}
                            </p>
                          )}
                        </div>

                        <div>
                          <label htmlFor="profile-name-bn" className={fieldLabelClass}>
                            {tSignUp('fullNameBn')}
                          </label>
                          <input
                            id="profile-name-bn"
                            type="text"
                            value={nameBn}
                            onChange={(e) => setNameBn(e.target.value)}
                            placeholder={tSignUp('fullNameBnPh')}
                            className={containsLatinLetters(nameBn) ? fieldInputError : fieldInputNormal}
                          />
                          {containsLatinLetters(nameBn) && (
                            <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                              {tSignUp('errBanglaOnlyHint')}
                            </p>
                          )}
                        </div>

                        <div>
                          <label htmlFor="profile-email" className={fieldLabelClass}>
                            {t('labelEmail')} <span className="text-red-500">*</span>
                          </label>
                          <input
                            id="profile-email"
                            type="email"
                            dir="ltr"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder={tAuth('emailPlaceholder')}
                            className={`${containsBanglaScript(email) ? fieldInputError : fieldInputNormal} font-mono`}
                          />
                        </div>

                        <div>
                          <label htmlFor="profile-secondary-email" className={fieldLabelClass}>
                            {t('labelSecondaryEmail')}
                          </label>
                          <input
                            id="profile-secondary-email"
                            type="email"
                            dir="ltr"
                            value={secondaryEmail}
                            onChange={(e) => setSecondaryEmail(e.target.value)}
                            placeholder={t('placeholderSecondaryEmail')}
                            className={`${
                              secondaryEmail.trim() &&
                              !validateOptionalSecondaryEmail(secondaryEmail, email).valid
                                ? fieldInputError
                                : fieldInputNormal
                            } font-mono`}
                          />
                          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                            {t('secondaryEmailHint')}
                          </p>
                        </div>

                        <div>
                          <label htmlFor="profile-mobile" className={fieldLabelClass}>
                            {tSignUp('mobile')} <span className="text-red-500">*</span>
                          </label>
                          <input
                            id="profile-mobile"
                            type="tel"
                            required
                            value={mobile}
                            onChange={(e) => setMobile(e.target.value)}
                            placeholder={tSignUp('mobilePh')}
                            className={`${containsBanglaScript(mobile) ? fieldInputError : fieldInputNormal} font-mono tabular-nums`}
                          />
                        </div>

                        <div>
                          <label htmlFor="profile-father-name" className={fieldLabelClass}>
                            {tSignUp('fatherName')} <span className="text-red-500">*</span>
                          </label>
                          <input
                            id="profile-father-name"
                            type="text"
                            required
                            value={fatherName}
                            onChange={(e) => setFatherName(e.target.value)}
                            placeholder={tSignUp('fatherNamePh')}
                            className={containsBanglaScript(fatherName) ? fieldInputError : fieldInputNormal}
                          />
                        </div>

                        <div>
                          <label htmlFor="profile-father-name-bn" className={fieldLabelClass}>
                            {tSignUp('fatherNameBn')}
                          </label>
                          <input
                            id="profile-father-name-bn"
                            type="text"
                            value={fatherNameBn}
                            onChange={(e) => setFatherNameBn(e.target.value)}
                            placeholder={tSignUp('fatherNameBnPh')}
                            className={containsLatinLetters(fatherNameBn) ? fieldInputError : fieldInputNormal}
                          />
                        </div>

                        <div>
                          <label htmlFor="profile-mother-name" className={fieldLabelClass}>
                            {tSignUp('motherName')} <span className="text-red-500">*</span>
                          </label>
                          <input
                            id="profile-mother-name"
                            type="text"
                            required
                            value={motherName}
                            onChange={(e) => setMotherName(e.target.value)}
                            placeholder={tSignUp('motherNamePh')}
                            className={containsBanglaScript(motherName) ? fieldInputError : fieldInputNormal}
                          />
                        </div>

                        <div>
                          <label htmlFor="profile-mother-name-bn" className={fieldLabelClass}>
                            {tSignUp('motherNameBn')}
                          </label>
                          <input
                            id="profile-mother-name-bn"
                            type="text"
                            value={motherNameBn}
                            onChange={(e) => setMotherNameBn(e.target.value)}
                            placeholder={tSignUp('motherNameBnPh')}
                            className={containsLatinLetters(motherNameBn) ? fieldInputError : fieldInputNormal}
                          />
                        </div>

                        <div>
                          <label htmlFor="profile-dob" className={fieldLabelClass}>
                            {tSignUp('dob')} <span className="text-red-500">*</span>
                          </label>
                          <DateInput
                            id="profile-dob"
                            required
                            value={dateOfBirth}
                            onChange={setDateOfBirth}
                            className={`${fieldInputNormal} font-mono tabular-nums`}
                          />
                        </div>

                        <div>
                          <label htmlFor="profile-gender" className={fieldLabelClass}>
                            {tSignUp('gender')} <span className="text-red-500">*</span>
                          </label>
                          <select
                            id="profile-gender"
                            required
                            value={gender}
                            onChange={(e) =>
                              handleApplicantGenderChange(e.target.value as '' | MemberGender)
                            }
                            className={fieldInputNormal}
                          >
                            <option value="">{tSignUp('selectGender')}</option>
                            <option value="male">{tSignUp('male')}</option>
                            <option value="female">{tSignUp('female')}</option>
                            <option value="other">{tSignUp('other')}</option>
                          </select>
                        </div>

                        <div>
                          <label htmlFor="profile-marital-status" className={fieldLabelClass}>
                            {tSignUp('maritalStatus')} <span className="text-red-500">*</span>
                          </label>
                          <select
                            id="profile-marital-status"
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
                            className={fieldInputNormal}
                          >
                            <option value="">{tSignUp('selectMaritalStatus')}</option>
                            <option value="single">{tSignUp('maritalSingle')}</option>
                            <option value="married">{tSignUp('maritalMarried')}</option>
                            <option value="widowed">{tSignUp('maritalWidowed')}</option>
                            <option value="divorced">{tSignUp('maritalDivorced')}</option>
                          </select>
                        </div>

                        <div>
                          <label htmlFor="profile-nid" className={fieldLabelClass}>
                            {tSignUp('nid')} <span className="text-red-500">*</span>
                          </label>
                          <input
                            id="profile-nid"
                            type="text"
                            required
                            value={nid}
                            onChange={(e) => setNid(e.target.value)}
                            placeholder={tSignUp('nidPh')}
                            className={`${containsBanglaScript(nid) ? fieldInputError : fieldInputNormal} font-mono tabular-nums`}
                          />
                        </div>

                        {maritalStatus && maritalStatus !== 'single' && (
                          <>
                            <div>
                              <label htmlFor="profile-spouse-name" className={fieldLabelClass}>
                                {tSignUp('spouseName')}{' '}
                                {maritalStatus === 'married' ? (
                                  <span className="text-red-500">*</span>
                                ) : (
                                  <span className="text-slate-500 dark:text-slate-400 font-normal">
                                    {tSignUp('optional')}
                                  </span>
                                )}
                              </label>
                              <input
                                id="profile-spouse-name"
                                type="text"
                                required={maritalStatus === 'married'}
                                value={spouseName}
                                onChange={(e) => setSpouseName(e.target.value)}
                                placeholder={tSignUp('spouseNamePh')}
                                className={containsBanglaScript(spouseName) ? fieldInputError : fieldInputNormal}
                              />
                            </div>

                            <div>
                              <label htmlFor="profile-spouse-name-bn" className={fieldLabelClass}>
                                {tSignUp('spouseNameBn')}
                              </label>
                              <input
                                id="profile-spouse-name-bn"
                                type="text"
                                value={spouseNameBn}
                                onChange={(e) => setSpouseNameBn(e.target.value)}
                                placeholder={tSignUp('spouseNameBnPh')}
                                className={containsLatinLetters(spouseNameBn) ? fieldInputError : fieldInputNormal}
                              />
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    {/* 02. Reference & Employment + Social Media */}
                    <div className="space-y-4 pt-6 border-t border-slate-200/80 dark:border-slate-800">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                        {tSignUp('sec2')}
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label htmlFor="profile-reference" className={fieldLabelClass}>
                            {tSignUp('referenceLabel')}
                          </label>
                          <input
                            id="profile-reference"
                            type="text"
                            list="profile-existing-members"
                            value={referenceMemberName}
                            onChange={(e) => setReferenceMemberName(e.target.value)}
                            placeholder={tSignUp('referencePh')}
                            className={containsBanglaScript(referenceMemberName) ? fieldInputError : fieldInputNormal}
                          />
                          <datalist id="profile-existing-members">
                            {referenceOptions.map((m) => (
                              <option key={m.memberCode} value={m.name}>
                                {m.name} ({m.memberCode})
                              </option>
                            ))}
                          </datalist>
                        </div>

                        <div>
                          <label htmlFor="profile-occupation" className={fieldLabelClass}>
                            {tSignUp('occupation')} <span className="text-red-500">*</span>
                          </label>
                          <input
                            id="profile-occupation"
                            type="text"
                            required
                            value={occupation}
                            onChange={(e) => setOccupation(e.target.value)}
                            placeholder={tSignUp('occupationPh')}
                            className={containsBanglaScript(occupation) ? fieldInputError : fieldInputNormal}
                          />
                        </div>

                        <div>
                          <label htmlFor="profile-company" className={fieldLabelClass}>
                            {tSignUp('company')} <span className="text-red-500">*</span>
                          </label>
                          <input
                            id="profile-company"
                            type="text"
                            required
                            value={companyOrganization}
                            onChange={(e) => setCompanyOrganization(e.target.value)}
                            placeholder={tSignUp('companyPh')}
                            className={containsBanglaScript(companyOrganization) ? fieldInputError : fieldInputNormal}
                          />
                        </div>
                      </div>

                      <div className={`${subPanelClass} space-y-4`}>
                        <div className="flex items-start gap-2.5 min-w-0">
                          <Landmark
                            className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-1 text-xs font-semibold text-slate-800 dark:text-slate-100">
                              <span>{tSignUp('bankSectionTitle')}</span>
                              {(Boolean(profile.registrationDetails?.primaryBankInfo) ||
                                Boolean(bankName.trim() || branchName.trim() || accountName.trim() || accountNo.trim())) && (
                                <span className="text-red-500">*</span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {tSignUp('bankSectionSub')}
                            </p>
                          </div>
                        </div>

                        <div className="space-y-4">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <BangladeshBankBranchFields
                              bankName={bankName}
                              branchName={branchName}
                              onBankNameChange={setBankName}
                              onBranchNameChange={setBranchName}
                              required={Boolean(
                                profile.registrationDetails?.primaryBankInfo ||
                                  bankName.trim() ||
                                  branchName.trim() ||
                                  accountName.trim() ||
                                  accountNo.trim()
                              )}
                              idPrefix="profile"
                              compact
                              resetTrigger={bankResetTrigger}
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <label
                                  htmlFor="profile-account-name"
                                  className="block text-xs sm:text-[13px] font-medium text-slate-700 dark:text-slate-300"
                                >
                                  {tSignUp('accountNameLabel')}
                                </label>
                                {name.trim() && (
                                  <button
                                    type="button"
                                    onClick={() => setAccountName(name.trim())}
                                    className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                                  >
                                    {tSignUp('sameAsFullName')}
                                  </button>
                                )}
                              </div>
                              <input
                                id="profile-account-name"
                                type="text"
                                required={Boolean(
                                  profile.registrationDetails?.primaryBankInfo ||
                                    bankName.trim() ||
                                    branchName.trim() ||
                                    accountName.trim() ||
                                    accountNo.trim()
                                )}
                                value={accountName}
                                onChange={(e) => setAccountName(e.target.value)}
                                placeholder={tSignUp('accountNamePh')}
                                className={containsBanglaScript(accountName) ? fieldInputError : fieldInputNormal}
                              />
                              {containsBanglaScript(accountName) && (
                                <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                                  {tSignUp('errEnglishOnlyHint')}
                                </p>
                              )}
                            </div>

                            <div>
                              <label htmlFor="profile-account-no" className={fieldLabelClass}>
                                {tSignUp('accountNoLabel')}
                              </label>
                              <input
                                id="profile-account-no"
                                type="text"
                                required={Boolean(
                                  profile.registrationDetails?.primaryBankInfo ||
                                    bankName.trim() ||
                                    branchName.trim() ||
                                    accountName.trim() ||
                                    accountNo.trim()
                                )}
                                value={accountNo}
                                onChange={(e) => setAccountNo(e.target.value)}
                                placeholder={tSignUp('accountNoPh')}
                                className={`${containsBanglaScript(accountNo) ? fieldInputError : fieldInputNormal} font-mono tabular-nums`}
                              />
                              {containsBanglaScript(accountNo) && (
                                <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                                  {tSignUp('errEnglishOnlyHint')}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/45 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowSocialSection((prev) => !prev)}
                          aria-expanded={showSocialSection}
                          className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-900/60 transition-colors"
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <Globe
                              className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                                <span>{tSignUp('socialToggleTitle')}</span>
                                <span className="font-normal text-slate-500 dark:text-slate-400">
                                  {tSignUp('optional')}
                                </span>
                              </div>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                {tSignUp('socialToggleSub')}
                              </p>
                            </div>
                          </div>
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0 whitespace-nowrap">
                            <span>{showSocialSection ? tSignUp('hideSocialBtn') : tSignUp('addSocialBtn')}</span>
                            <ChevronDown
                              className={`w-4 h-4 transition-transform duration-200 ${
                                showSocialSection ? 'rotate-180' : ''
                              }`}
                              aria-hidden="true"
                            />
                          </span>
                        </button>

                        <AnimatePresence initial={false}>
                          {showSocialSection && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: 'auto', opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.2 }}
                              className="overflow-hidden"
                            >
                              <div className="px-4 pb-4 pt-3.5 border-t border-slate-200/80 dark:border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div>
                                  <div className="flex items-center justify-between gap-2 mb-1.5">
                                    <label
                                      htmlFor="profile-whatsapp"
                                      className="block text-xs sm:text-[13px] font-medium text-slate-700 dark:text-slate-300"
                                    >
                                      {tSignUp('whatsappLabel')}
                                    </label>
                                    {mobile.trim() && (
                                      <button
                                        type="button"
                                        onClick={() => setWhatsapp(mobile.trim())}
                                        className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                                      >
                                        {tSignUp('sameAsMobile')}
                                      </button>
                                    )}
                                  </div>
                                  <input
                                    id="profile-whatsapp"
                                    type="tel"
                                    value={whatsapp}
                                    onChange={(e) => setWhatsapp(e.target.value)}
                                    placeholder={tSignUp('whatsappPh')}
                                    className={`${fieldInputNormal} font-mono tabular-nums`}
                                  />
                                </div>

                                <div>
                                  <label htmlFor="profile-facebook" className={fieldLabelClass}>
                                    {tSignUp('facebookLabel')}
                                  </label>
                                  <input
                                    id="profile-facebook"
                                    type="text"
                                    value={facebook}
                                    onChange={(e) => setFacebook(e.target.value)}
                                    placeholder={tSignUp('facebookPh')}
                                    className={fieldInputNormal}
                                  />
                                </div>

                                <div>
                                  <label htmlFor="profile-linkedin" className={fieldLabelClass}>
                                    {tSignUp('linkedinLabel')}
                                  </label>
                                  <input
                                    id="profile-linkedin"
                                    type="text"
                                    value={linkedin}
                                    onChange={(e) => setLinkedin(e.target.value)}
                                    placeholder={tSignUp('linkedinPh')}
                                    className={fieldInputNormal}
                                  />
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>

                    {/* 03. Residential Addresses */}
                    <div className="space-y-4 pt-6 border-t border-slate-200/80 dark:border-slate-800">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                        {tSignUp('sec3')}
                      </h4>
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <BangladeshAddressFields
                          title={tSignUp('presentAddress')}
                          idPrefix="profile-present-addr"
                          value={presentAddressDetails}
                          onChange={setPresentAddressDetails}
                        />
                        <BangladeshAddressFields
                          title={tSignUp('permanentAddress')}
                          idPrefix="profile-permanent-addr"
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
                              <span>{tSignUp('sameAsPresent')}</span>
                            </label>
                          }
                        />
                      </div>
                    </div>

                    {/* 04. Nominee Information */}
                    <div className="space-y-4 pt-6 border-t border-slate-200/80 dark:border-slate-800">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                            <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                              {t('sec4NomineeInfo')}
                            </h4>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            {t('sec4NomineeSub')}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-4">
                        {nominees.slice(0, 1).map((nominee, idx) => (
                          <div
                            key={nominee.id}
                            className={`${subPanelClass} space-y-4`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-3">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                                  {tSignUp('primaryNominee')}
                                </span>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                              <div>
                                <label className={fieldLabelClass}>
                                  {tSignUp('nomineeName')} <span className="text-red-500">*</span>
                                </label>
                                <input
                                  type="text"
                                  required
                                  value={nominee.name}
                                  onChange={(e) => updateNomineeField(idx, 'name', e.target.value)}
                                  placeholder={tSignUp('fullNamePh')}
                                  className={fieldInputNormal}
                                />
                              </div>

                              <div>
                                <label className={fieldLabelClass}>
                                  {tSignUp('nomineeNameBn')}
                                </label>
                                <input
                                  type="text"
                                  value={nominee.nameBn}
                                  onChange={(e) => updateNomineeField(idx, 'nameBn', e.target.value)}
                                  placeholder={tSignUp('nomineeNameBnPh')}
                                  className={fieldInputNormal}
                                />
                              </div>

                              <div>
                                <label className={fieldLabelClass}>
                                  {tSignUp('dob')} <span className="text-red-500">*</span>
                                </label>
                                <DateInput
                                  required
                                  value={nominee.dateOfBirth}
                                  onChange={(val) => updateNomineeField(idx, 'dateOfBirth', val)}
                                  className={`${fieldInputNormal} font-mono tabular-nums`}
                                />
                              </div>

                              <div>
                                <label className={fieldLabelClass}>
                                  {tSignUp('gender')} <span className="text-red-500">*</span>
                                </label>
                                <select
                                  required
                                  value={nominee.gender}
                                  onChange={(e) =>
                                    updateNomineeField(idx, 'gender', e.target.value as '' | NomineeGender)
                                  }
                                  className={fieldInputNormal}
                                >
                                  <option value="">{tSignUp('selectGender')}</option>
                                  <option value="male">{tSignUp('male')}</option>
                                  <option value="female">{tSignUp('female')}</option>
                                  <option value="other">{tSignUp('other')}</option>
                                </select>
                              </div>

                              <div>
                                <label className={fieldLabelClass}>
                                  {tSignUp('occupation')} <span className="text-red-500">*</span>
                                </label>
                                <input
                                  type="text"
                                  required
                                  value={nominee.occupation}
                                  onChange={(e) => updateNomineeField(idx, 'occupation', e.target.value)}
                                  placeholder={tSignUp('nomineeOccupationPh')}
                                  className={fieldInputNormal}
                                />
                              </div>

                              <div>
                                <label className={fieldLabelClass}>
                                  {tSignUp('relation')} <span className="text-red-500">*</span>
                                </label>
                                {(() => {
                                  const relationOptions = getLogicalRelationOptions(nominee.gender, gender);
                                  return (
                                    <div className="space-y-1.5">
                                      <select
                                        required
                                        disabled={!nominee.gender}
                                        value={nominee.relation}
                                        onChange={(e) =>
                                          updateNomineeField(idx, 'relation', e.target.value)
                                        }
                                        className={`${fieldInputNormal} disabled:opacity-60`}
                                      >
                                        <option value="">
                                          {nominee.gender
                                            ? tSignUp('selectRelation')
                                            : tSignUp('selectGenderFirst')}
                                        </option>
                                        {relationOptions.map((relKey) => (
                                          <option key={relKey} value={relKey}>
                                            {tSignUp(`nomineeRelations.${relKey}`)}
                                          </option>
                                        ))}
                                        {nominee.gender && (
                                          <option value={OTHER_RELATION_VALUE}>
                                            {tSignUp('nomineeRelations.Other')}
                                          </option>
                                        )}
                                      </select>
                                      {nominee.relation === OTHER_RELATION_VALUE && (
                                        <input
                                          type="text"
                                          required
                                          value={nominee.customRelation}
                                          onChange={(e) =>
                                            updateNomineeField(idx, 'customRelation', e.target.value)
                                          }
                                          placeholder={tSignUp('customRelationPh')}
                                          className={fieldInputNormal}
                                        />
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>

                              <div>
                                <label className={fieldLabelClass}>
                                  {tSignUp('nidBirthReg')} <span className="text-red-500">*</span>
                                </label>
                                <input
                                  type="text"
                                  required
                                  value={nominee.nidOrBirthReg}
                                  onChange={(e) =>
                                    updateNomineeField(idx, 'nidOrBirthReg', e.target.value)
                                  }
                                  placeholder={tSignUp('nidBirthRegPh')}
                                  className={`${fieldInputNormal} font-mono tabular-nums`}
                                />
                              </div>

                              <div>
                                <label className={fieldLabelClass}>
                                  {tSignUp('nomineeMobile')}{' '}
                                  <span className="text-slate-500 dark:text-slate-400 font-normal">
                                    {tSignUp('ifAvailable')}
                                  </span>
                                </label>
                                <input
                                  type="tel"
                                  value={nominee.mobile}
                                  onChange={(e) => updateNomineeField(idx, 'mobile', e.target.value)}
                                  placeholder={tSignUp('nomineeMobilePh')}
                                  className={`${fieldInputNormal} font-mono tabular-nums`}
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
                              <div className="lg:col-span-2">
                                <BangladeshAddressFields
                                  title={tSignUp('nomineeAddress')}
                                  idPrefix={`profile-nominee-${idx}-addr`}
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
                                      <span>{tSignUp('sameAsApplicantPresent')}</span>
                                    </label>
                                  }
                                />
                              </div>

                              <div className="lg:col-span-1 p-3.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                                    {tSignUp('nomineePhoto')}{' '}
                                    {nominee.gender === 'female' ? (
                                      <span className="text-emerald-700 dark:text-emerald-400 font-normal">
                                        {tSignUp('notNeededFemale')}
                                      </span>
                                    ) : (
                                      <span className="text-red-500">*</span>
                                    )}
                                  </span>
                                  {nominee.photoUrl && nominee.gender !== 'female' && (
                                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                                      <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>{tSignUp('uploaded')}</span>
                                    </span>
                                  )}
                                </div>

                                {nominee.gender === 'female' ? (
                                  <div className="py-3 px-3 rounded-lg border border-dashed border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 text-xs text-emerald-800 dark:text-emerald-300 text-center">
                                    {tSignUp('femalePhotoExempt')}
                                  </div>
                                ) : nominee.photoUrl ? (
                                  <div className="flex items-center gap-3 min-w-0">
                                    <div className="relative w-12 h-12 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0 flex items-center justify-center">
                                      {!isDocUrlBroken(nominee.photoUrl) ? (
                                        <img
                                          src={nominee.photoUrl}
                                          alt={`Nominee ${idx + 1} portrait`}
                                          referrerPolicy="no-referrer"
                                          onError={() => markDocUrlBroken(nominee.photoUrl)}
                                          className={`w-full h-full object-cover ${nominee.photoUploading ? 'opacity-40' : ''}`}
                                        />
                                      ) : (
                                        <AlertCircle className="w-4 h-4 text-amber-500" aria-hidden="true" />
                                      )}
                                      {nominee.photoUploading && (
                                        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/25">
                                          <Loader2 className="w-4 h-4 text-white animate-spin" aria-hidden="true" />
                                        </div>
                                      )}
                                    </div>
                                    <div className="flex flex-col gap-1 min-w-0">
                                      <label
                                        className={`relative overflow-hidden text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline ${
                                          nominee.photoUploading ? 'pointer-events-none opacity-50' : 'cursor-pointer'
                                        }`}
                                      >
                                        <span>
                                          {nominee.photoUploading ? tSignUp('uploading') : tSignUp('replacePhoto')}
                                        </span>
                                        <input
                                          type="file"
                                          accept="image/*"
                                          disabled={nominee.photoUploading}
                                          onChange={(e) => void handleNomineePhotoUpload(idx, e)}
                                          className="sr-only"
                                        />
                                      </label>
                                      <div className="flex items-center gap-3">
                                        {toSafeHref(nominee.photoUrl) && (
                                          <a
                                            href={toSafeHref(nominee.photoUrl)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline"
                                          >
                                            <span>Open</span>
                                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                          </a>
                                        )}
                                        <button
                                          type="button"
                                          disabled={nominee.photoUploading}
                                          onClick={() => {
                                            setSlotError(`nominee-${idx}-photo`, null);
                                            updateNomineeField(idx, 'photoUrl', '');
                                          }}
                                          className="text-left text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                          {tCommon('remove')}
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                ) : (
                                  <label
                                    className={`relative overflow-hidden flex flex-col items-center justify-center gap-1.5 py-3 px-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-center transition-colors ${
                                      nominee.photoUploading ? 'pointer-events-none opacity-75' : 'cursor-pointer'
                                    }`}
                                  >
                                    {nominee.photoUploading ? (
                                      <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                                    ) : (
                                      <ImagePlus className="w-4 h-4 text-slate-400" aria-hidden="true" />
                                    )}
                                    <span className="text-xs text-slate-600 dark:text-slate-400">
                                      {nominee.photoUploading
                                        ? tSignUp('uploadingToCloud')
                                        : tSignUp('chooseNomineePhoto')}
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
                                {slotUploadErrors[`nominee-${idx}-photo`] && (
                                  <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                                    {slotUploadErrors[`nominee-${idx}-photo`]}
                                  </p>
                                )}
                              </div>
                            </div>

                            {/* Nominee Identity Document (NID Front & Back / Birth Registration, max 2 MB) */}
                            <div className="pt-3.5 border-t border-slate-200/80 dark:border-slate-800 space-y-3 min-w-0">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div className="space-y-0.5 min-w-0">
                                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 block">
                                    {tSignUp('nomineeIdentityTitle')} <span className="text-red-500">*</span>
                                  </span>
                                  <span className="text-xs text-slate-500 dark:text-slate-400 block">
                                    {tSignUp('maxTwoMbHint')}
                                  </span>
                                </div>

                                <div
                                  role="group"
                                  aria-label={tSignUp('nomineeIdentityTypeLabel')}
                                  className="inline-grid grid-cols-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 shrink-0 max-w-full"
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateNomineeField(idx, 'identityDocType', 'nid' as IdentityDocType)
                                    }
                                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer truncate ${
                                      nominee.identityDocType === 'nid'
                                        ? 'bg-emerald-700 text-white shadow-xs'
                                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                                    }`}
                                  >
                                    {tSignUp('docTypeNid')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateNomineeField(
                                        idx,
                                        'identityDocType',
                                        'birth_reg' as IdentityDocType
                                      )
                                    }
                                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer truncate ${
                                      nominee.identityDocType === 'birth_reg'
                                        ? 'bg-emerald-700 text-white shadow-xs'
                                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                                    }`}
                                  >
                                    {tSignUp('docTypeBirthReg')}
                                  </button>
                                </div>
                              </div>

                              <div
                                className={`p-3 rounded-lg border flex items-start gap-2 text-xs ${
                                  nominee.gender === 'female'
                                    ? 'border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                                    : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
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
                                  <p className="font-semibold">{tSignUp('femaleNidBlurTitle')}</p>
                                  <p className="text-xs leading-relaxed opacity-90">
                                    {tSignUp('femaleNidBlurInstruction')}
                                  </p>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <div className="p-3.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5 min-w-0">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                                      {nominee.identityDocType === 'birth_reg'
                                        ? tSignUp('birthRegFrontLabel')
                                        : tSignUp('nomineeIdentityFrontLabel')}{' '}
                                      <span className="text-red-500">*</span>
                                    </span>
                                    {nominee.identityFrontUrl && (
                                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 shrink-0">
                                        <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                                        <span>{tSignUp('uploaded')}</span>
                                      </span>
                                    )}
                                  </div>

                                  {nominee.identityFrontUrl ? (
                                    <div className="flex items-center gap-3 min-w-0">
                                      <div className="relative w-16 h-12 rounded-md overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0 flex items-center justify-center">
                                        {!isDocUrlBroken(nominee.identityFrontUrl) ? (
                                          <img
                                            src={nominee.identityFrontUrl}
                                            alt={`Nominee ${idx + 1} identity front`}
                                            referrerPolicy="no-referrer"
                                            onError={() => markDocUrlBroken(nominee.identityFrontUrl)}
                                            className={`w-full h-full object-cover ${nominee.identityFrontUploading ? 'opacity-40' : ''}`}
                                          />
                                        ) : (
                                          <AlertCircle className="w-4 h-4 text-amber-500" aria-hidden="true" />
                                        )}
                                        {nominee.identityFrontUploading && (
                                          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/25">
                                            <Loader2 className="w-4 h-4 text-white animate-spin" aria-hidden="true" />
                                          </div>
                                        )}
                                      </div>
                                      <div className="flex flex-col gap-1 min-w-0">
                                        <label
                                          className={`relative overflow-hidden text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline ${
                                            nominee.identityFrontUploading ? 'pointer-events-none opacity-50' : 'cursor-pointer'
                                          }`}
                                        >
                                          <span>
                                            {nominee.identityFrontUploading
                                              ? tSignUp('uploading')
                                              : tSignUp('replaceDoc')}
                                          </span>
                                          <input
                                            type="file"
                                            accept="image/png,image/jpeg,image/webp"
                                            disabled={nominee.identityFrontUploading}
                                            onChange={(e) =>
                                              void handleNomineeIdentityUpload(idx, 'front', e)
                                            }
                                            className="sr-only"
                                          />
                                        </label>
                                        <div className="flex items-center gap-3">
                                          {toSafeHref(nominee.identityFrontUrl) && (
                                            <a
                                              href={toSafeHref(nominee.identityFrontUrl)}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline"
                                            >
                                              <span>Open</span>
                                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                            </a>
                                          )}
                                          <button
                                            type="button"
                                            disabled={nominee.identityFrontUploading}
                                            onClick={() => {
                                              setSlotError(`nominee-${idx}-front`, null);
                                              updateNomineeField(idx, 'identityFrontUrl', '');
                                            }}
                                            className="text-left text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                          >
                                            {tCommon('remove')}
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  ) : (
                                    <label
                                      className={`relative overflow-hidden flex flex-col items-center justify-center gap-1 py-3 px-2.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-center transition-colors ${
                                        nominee.identityFrontUploading ? 'pointer-events-none opacity-75' : 'cursor-pointer'
                                      }`}
                                    >
                                      {nominee.identityFrontUploading ? (
                                        <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                                      ) : (
                                        <ImagePlus
                                          className="w-4 h-4 text-slate-400"
                                          aria-hidden="true"
                                        />
                                      )}
                                      <span className="text-xs text-slate-600 dark:text-slate-400">
                                        {nominee.identityFrontUploading
                                          ? tSignUp('uploadingToCloud')
                                          : tSignUp('chooseDocFront')}
                                      </span>
                                      <input
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp"
                                        disabled={nominee.identityFrontUploading}
                                        onChange={(e) =>
                                          void handleNomineeIdentityUpload(idx, 'front', e)
                                        }
                                        className="sr-only"
                                      />
                                    </label>
                                  )}
                                  {slotUploadErrors[`nominee-${idx}-front`] && (
                                    <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                                      {slotUploadErrors[`nominee-${idx}-front`]}
                                    </p>
                                  )}
                                </div>

                                <div className="p-3.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5 min-w-0">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                                      {nominee.identityDocType === 'birth_reg'
                                        ? tSignUp('birthRegBackLabel')
                                        : tSignUp('nomineeIdentityBackLabel')}{' '}
                                      {nominee.identityDocType === 'nid' ? (
                                        <span className="text-red-500">*</span>
                                      ) : (
                                        <span className="text-slate-500 dark:text-slate-400 font-normal">
                                          {tSignUp('optionalForBirthReg')}
                                        </span>
                                      )}
                                    </span>
                                    {nominee.identityBackUrl && (
                                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 shrink-0">
                                        <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                                        <span>{tSignUp('uploaded')}</span>
                                      </span>
                                    )}
                                  </div>

                                  {nominee.identityBackUrl ? (
                                    <div className="flex items-center gap-3 min-w-0">
                                      <div className="relative w-16 h-12 rounded-md overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0 flex items-center justify-center">
                                        {!isDocUrlBroken(nominee.identityBackUrl) ? (
                                          <img
                                            src={nominee.identityBackUrl}
                                            alt={`Nominee ${idx + 1} identity back`}
                                            referrerPolicy="no-referrer"
                                            onError={() => markDocUrlBroken(nominee.identityBackUrl)}
                                            className={`w-full h-full object-cover ${nominee.identityBackUploading ? 'opacity-40' : ''}`}
                                          />
                                        ) : (
                                          <AlertCircle className="w-4 h-4 text-amber-500" aria-hidden="true" />
                                        )}
                                        {nominee.identityBackUploading && (
                                          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/25">
                                            <Loader2 className="w-4 h-4 text-white animate-spin" aria-hidden="true" />
                                          </div>
                                        )}
                                      </div>
                                      <div className="flex flex-col gap-1 min-w-0">
                                        <label
                                          className={`relative overflow-hidden text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline ${
                                            nominee.identityBackUploading ? 'pointer-events-none opacity-50' : 'cursor-pointer'
                                          }`}
                                        >
                                          <span>
                                            {nominee.identityBackUploading
                                              ? tSignUp('uploading')
                                              : tSignUp('replaceDoc')}
                                          </span>
                                          <input
                                            type="file"
                                            accept="image/png,image/jpeg,image/webp"
                                            disabled={nominee.identityBackUploading}
                                            onChange={(e) =>
                                              void handleNomineeIdentityUpload(idx, 'back', e)
                                            }
                                            className="sr-only"
                                          />
                                        </label>
                                        <div className="flex items-center gap-3">
                                          {toSafeHref(nominee.identityBackUrl) && (
                                            <a
                                              href={toSafeHref(nominee.identityBackUrl)}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline"
                                            >
                                              <span>Open</span>
                                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                            </a>
                                          )}
                                          <button
                                            type="button"
                                            disabled={nominee.identityBackUploading}
                                            onClick={() => {
                                              setSlotError(`nominee-${idx}-back`, null);
                                              updateNomineeField(idx, 'identityBackUrl', '');
                                            }}
                                            className="text-left text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                          >
                                            {tCommon('remove')}
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  ) : (
                                    <label
                                      className={`relative overflow-hidden flex flex-col items-center justify-center gap-1 py-3 px-2.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-center transition-colors ${
                                        nominee.identityBackUploading ? 'pointer-events-none opacity-75' : 'cursor-pointer'
                                      }`}
                                    >
                                      {nominee.identityBackUploading ? (
                                        <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                                      ) : (
                                        <ImagePlus
                                          className="w-4 h-4 text-slate-400"
                                          aria-hidden="true"
                                        />
                                      )}
                                      <span className="text-xs text-slate-600 dark:text-slate-400">
                                        {nominee.identityBackUploading
                                          ? tSignUp('uploadingToCloud')
                                          : tSignUp('chooseDocBack')}
                                      </span>
                                      <input
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp"
                                        disabled={nominee.identityBackUploading}
                                        onChange={(e) =>
                                          void handleNomineeIdentityUpload(idx, 'back', e)
                                        }
                                        className="sr-only"
                                      />
                                    </label>
                                  )}
                                  {slotUploadErrors[`nominee-${idx}-back`] && (
                                    <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                                      {slotUploadErrors[`nominee-${idx}-back`]}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* 05. Identity Documents, Photo & Signature (300x80 px) */}
                    <div className="space-y-4 pt-6 border-t border-slate-200/80 dark:border-slate-800">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                        {t('sec5IdentityMedia')}
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {/* Applicant NID Front & Back Side Scans (Mandatory, Max 2 MB each) */}
                        <div className={`sm:col-span-2 ${subPanelClass} space-y-3.5 min-w-0`}>
                          <div className="space-y-0.5">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 block">
                              {tSignUp('applicantNidSectionTitle')} <span className="text-red-500">*</span>
                            </span>
                            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                              {tSignUp('applicantNidSectionHint')}
                            </p>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            {/* NID Front */}
                            <div className="p-3.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {tSignUp('nidFrontLabel')} <span className="text-red-500">*</span>
                                </span>
                                {nidFrontUrl && (
                                  <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 shrink-0">
                                    <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>{tSignUp('uploaded')}</span>
                                  </span>
                                )}
                              </div>

                              {nidFrontUrl ? (
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="relative w-20 h-14 rounded-md overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0 flex items-center justify-center">
                                    {!isDocUrlBroken(nidFrontUrl) ? (
                                      <img
                                        src={nidFrontUrl}
                                        alt={tSignUp('nidFrontLabel')}
                                        referrerPolicy="no-referrer"
                                        onError={() => markDocUrlBroken(nidFrontUrl)}
                                        className={`w-full h-full object-cover ${nidFrontUploading ? 'opacity-40' : ''}`}
                                      />
                                    ) : (
                                      <AlertCircle className="w-4 h-4 text-amber-500" aria-hidden="true" />
                                    )}
                                    {nidFrontUploading && (
                                      <div className="absolute inset-0 flex items-center justify-center bg-slate-950/25">
                                        <Loader2 className="w-4 h-4 text-white animate-spin" aria-hidden="true" />
                                      </div>
                                    )}
                                  </div>
                                  <div className="flex flex-col gap-1 min-w-0">
                                    <label
                                      className={`relative overflow-hidden text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline ${
                                        nidFrontUploading ? 'pointer-events-none opacity-50' : 'cursor-pointer'
                                      }`}
                                    >
                                      <span>
                                        {nidFrontUploading ? tSignUp('uploading') : tSignUp('replaceDoc')}
                                      </span>
                                      <input
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp"
                                        disabled={nidFrontUploading}
                                        onChange={(e) => void handleApplicantNidUpload('front', e)}
                                        className="sr-only"
                                      />
                                    </label>
                                    <div className="flex items-center gap-3">
                                      {toSafeHref(nidFrontUrl) && (
                                        <a
                                          href={toSafeHref(nidFrontUrl)}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline"
                                        >
                                          <span>Open</span>
                                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                        </a>
                                      )}
                                      <button
                                        type="button"
                                        disabled={nidFrontUploading}
                                        onClick={() => {
                                          setSlotError('applicant-front', null);
                                          setNidFrontUrl('');
                                        }}
                                        className="text-left text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                      >
                                        {tCommon('remove')}
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <label
                                  className={`relative overflow-hidden flex flex-col items-center justify-center gap-1.5 py-3.5 px-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-center transition-colors ${
                                    nidFrontUploading ? 'pointer-events-none opacity-75' : 'cursor-pointer'
                                  }`}
                                >
                                  {nidFrontUploading ? (
                                    <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                                  ) : (
                                    <ImagePlus className="w-4 h-4 text-slate-400" aria-hidden="true" />
                                  )}
                                  <span className="text-xs text-slate-600 dark:text-slate-400">
                                    {nidFrontUploading
                                      ? tSignUp('uploadingToCloud')
                                      : tSignUp('chooseNidFront')}
                                  </span>
                                  <span className="text-xs text-slate-500 dark:text-slate-400">
                                    {tSignUp('maxTwoMbHint')}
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
                              {slotUploadErrors['applicant-front'] && (
                                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                                  {slotUploadErrors['applicant-front']}
                                </p>
                              )}
                            </div>

                            {/* NID Back */}
                            <div className="p-3.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {tSignUp('nidBackLabel')} <span className="text-red-500">*</span>
                                </span>
                                {nidBackUrl && (
                                  <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 shrink-0">
                                    <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>{tSignUp('uploaded')}</span>
                                  </span>
                                )}
                              </div>

                              {nidBackUrl ? (
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="relative w-20 h-14 rounded-md overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0 flex items-center justify-center">
                                    {!isDocUrlBroken(nidBackUrl) ? (
                                      <img
                                        src={nidBackUrl}
                                        alt={tSignUp('nidBackLabel')}
                                        referrerPolicy="no-referrer"
                                        onError={() => markDocUrlBroken(nidBackUrl)}
                                        className={`w-full h-full object-cover ${nidBackUploading ? 'opacity-40' : ''}`}
                                      />
                                    ) : (
                                      <AlertCircle className="w-4 h-4 text-amber-500" aria-hidden="true" />
                                    )}
                                    {nidBackUploading && (
                                      <div className="absolute inset-0 flex items-center justify-center bg-slate-950/25">
                                        <Loader2 className="w-4 h-4 text-white animate-spin" aria-hidden="true" />
                                      </div>
                                    )}
                                  </div>
                                  <div className="flex flex-col gap-1 min-w-0">
                                    <label
                                      className={`relative overflow-hidden text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline ${
                                        nidBackUploading ? 'pointer-events-none opacity-50' : 'cursor-pointer'
                                      }`}
                                    >
                                      <span>
                                        {nidBackUploading ? tSignUp('uploading') : tSignUp('replaceDoc')}
                                      </span>
                                      <input
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp"
                                        disabled={nidBackUploading}
                                        onChange={(e) => void handleApplicantNidUpload('back', e)}
                                        className="sr-only"
                                      />
                                    </label>
                                    <div className="flex items-center gap-3">
                                      {toSafeHref(nidBackUrl) && (
                                        <a
                                          href={toSafeHref(nidBackUrl)}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline"
                                        >
                                          <span>Open</span>
                                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                        </a>
                                      )}
                                      <button
                                        type="button"
                                        disabled={nidBackUploading}
                                        onClick={() => {
                                          setSlotError('applicant-back', null);
                                          setNidBackUrl('');
                                        }}
                                        className="text-left text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                      >
                                        {tCommon('remove')}
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <label
                                  className={`relative overflow-hidden flex flex-col items-center justify-center gap-1.5 py-3.5 px-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-center transition-colors ${
                                    nidBackUploading ? 'pointer-events-none opacity-75' : 'cursor-pointer'
                                  }`}
                                >
                                  {nidBackUploading ? (
                                    <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                                  ) : (
                                    <ImagePlus className="w-4 h-4 text-slate-400" aria-hidden="true" />
                                  )}
                                  <span className="text-xs text-slate-600 dark:text-slate-400">
                                    {nidBackUploading
                                      ? tSignUp('uploadingToCloud')
                                      : tSignUp('chooseNidBack')}
                                  </span>
                                  <span className="text-xs text-slate-500 dark:text-slate-400">
                                    {tSignUp('maxTwoMbHint')}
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
                              {slotUploadErrors['applicant-back'] && (
                                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                                  {slotUploadErrors['applicant-back']}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Member Photo (Not required when female) */}
                        <div className={`${subPanelClass} space-y-2.5`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                              {tSignUp('memberPhoto')}{' '}
                              {gender === 'female' ? (
                                <span className="text-emerald-700 dark:text-emerald-400 font-normal">
                                  {tSignUp('notNeededFemale')}
                                </span>
                              ) : (
                                <span className="text-red-500">*</span>
                              )}
                            </span>
                            {photoUrl && gender !== 'female' && (
                              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                                <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{tSignUp('uploaded')}</span>
                              </span>
                            )}
                          </div>

                          {gender === 'female' ? (
                            <div className="py-4 px-3 rounded-lg border border-dashed border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 text-xs text-emerald-800 dark:text-emerald-300 text-center">
                              {tSignUp('femaleMemberPhotoExempt')}
                            </div>
                          ) : photoUrl ? (
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="relative w-14 h-14 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0 flex items-center justify-center">
                                {!isDocUrlBroken(photoUrl) ? (
                                  <img
                                    src={photoUrl}
                                    alt={tSignUp('memberPhoto')}
                                    referrerPolicy="no-referrer"
                                    onError={() => markDocUrlBroken(photoUrl)}
                                    className={`w-full h-full object-cover ${photoUploading ? 'opacity-40' : ''}`}
                                  />
                                ) : (
                                  <AlertCircle className="w-4 h-4 text-amber-500" aria-hidden="true" />
                                )}
                                {photoUploading && (
                                  <div className="absolute inset-0 flex items-center justify-center bg-slate-950/25">
                                    <Loader2 className="w-4 h-4 text-white animate-spin" aria-hidden="true" />
                                  </div>
                                )}
                              </div>
                              <div className="flex flex-col gap-1 min-w-0">
                                <label
                                  className={`relative overflow-hidden text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline ${
                                    photoUploading ? 'pointer-events-none opacity-50' : 'cursor-pointer'
                                  }`}
                                >
                                  <span>{photoUploading ? tSignUp('uploading') : tSignUp('replacePhoto')}</span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    disabled={photoUploading}
                                    onChange={(e) => void handlePhotoUpload(e)}
                                    className="sr-only"
                                  />
                                </label>
                                {toSafeHref(photoUrl) && (
                                  <a
                                    href={toSafeHref(photoUrl)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline"
                                  >
                                    <span>Open</span>
                                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                  </a>
                                )}
                              </div>
                            </div>
                          ) : (
                            <label
                              className={`relative overflow-hidden flex flex-col items-center justify-center gap-1.5 py-4 px-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-center transition-colors ${
                                photoUploading ? 'pointer-events-none opacity-75' : 'cursor-pointer'
                              }`}
                            >
                              {photoUploading ? (
                                <Loader2 className="w-5 h-5 text-emerald-600 animate-spin" />
                              ) : (
                                <ImagePlus className="w-5 h-5 text-slate-400" aria-hidden="true" />
                              )}
                              <span className="text-xs text-slate-600 dark:text-slate-400">
                                {photoUploading ? tSignUp('uploadingToCloud') : tSignUp('chooseMemberPhoto')}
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
                          {slotUploadErrors['applicant-photo'] && (
                            <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                              {slotUploadErrors['applicant-photo']}
                            </p>
                          )}
                        </div>

                        {/* Signature 300x80 px */}
                        <div className={`${subPanelClass} space-y-2.5`}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                              {tSignUp('signatureLabel')} <span className="text-red-500">*</span>
                            </span>
                            {signatureUrl && (
                              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                                <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{tSignUp('signatureVerifiedBadge')}</span>
                              </span>
                            )}
                          </div>

                          {pendingSignature ? (
                            <div className="p-3 rounded-lg border border-amber-300/80 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/30 space-y-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                                  <span>
                                    {tSignUp('signatureDimMismatch', {
                                      width: pendingSignature.width,
                                      height: pendingSignature.height,
                                    })}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setPendingSignature(null)}
                                  aria-label={tCommon('cancel')}
                                  className="p-1 rounded text-amber-800 dark:text-amber-300 hover:bg-amber-200/50 dark:hover:bg-amber-900/50 cursor-pointer shrink-0"
                                >
                                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              </div>
                              <div className="w-[300px] max-w-full h-[80px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden p-1">
                                <img
                                  src={pendingSignature.previewUrl}
                                  alt={tSignUp('signatureLabel')}
                                  className="max-w-full max-h-full object-contain"
                                />
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={signatureUploading}
                                  onClick={() => void handleAutoResizeSignature()}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  {signatureUploading ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                                  )}
                                  <span>
                                    {signatureUploading ? tSignUp('uploading') : tSignUp('autoResizeUpload')}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={signatureUploading}
                                  onClick={() => setPendingSignature(null)}
                                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                                >
                                  {tCommon('cancel')}
                                </button>
                              </div>
                            </div>
                          ) : signatureUrl ? (
                            <div className="flex flex-col gap-2.5">
                              <div className="relative w-[300px] max-w-full h-[80px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden">
                                {!isDocUrlBroken(signatureUrl) ? (
                                  <img
                                    src={signatureUrl}
                                    alt={tSignUp('signatureLabel')}
                                    referrerPolicy="no-referrer"
                                    onError={() => markDocUrlBroken(signatureUrl)}
                                    className={`w-full h-full object-contain ${signatureUploading ? 'opacity-40' : ''}`}
                                  />
                                ) : (
                                  <span className="text-xs text-amber-600">Preview unavailable</span>
                                )}
                                {signatureUploading && (
                                  <div className="absolute inset-0 flex items-center justify-center bg-slate-950/20">
                                    <Loader2 className="w-5 h-5 text-white animate-spin" aria-hidden="true" />
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-3">
                                <label
                                  className={`relative overflow-hidden text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline ${
                                    signatureUploading ? 'pointer-events-none opacity-50' : 'cursor-pointer'
                                  }`}
                                >
                                  <span>{signatureUploading ? tSignUp('uploading') : tSignUp('replaceSignature')}</span>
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
                                  disabled={signatureUploading}
                                  onClick={() => {
                                    setSlotError('signature', null);
                                    setSignatureUrl('');
                                  }}
                                  className="text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  {tCommon('remove')}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <label
                              className={`relative overflow-hidden flex flex-col items-center justify-center gap-2 py-3.5 px-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-center transition-colors ${
                                signatureUploading ? 'pointer-events-none opacity-75' : 'cursor-pointer'
                              }`}
                            >
                              <div className="w-[150px] h-[36px] rounded border border-dashed border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 flex items-center justify-center gap-1.5 text-xs font-mono text-slate-400">
                                {signatureUploading ? (
                                  <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                                ) : (
                                  <>
                                    <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>300 × 80 px</span>
                                  </>
                                )}
                              </div>
                              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                                {signatureUploading ? tSignUp('uploadingToCloud') : tSignUp('chooseSignature')}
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
                          {slotUploadErrors['signature'] && (
                            <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                              {slotUploadErrors['signature']}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    {credError && (
                      <div
                        ref={credErrorBottomRef}
                        role="alert"
                        className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 leading-relaxed flex items-start justify-between gap-2.5"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{credError}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCredError(null)}
                          aria-label={tCommon('close')}
                          className="p-0.5 rounded hover:bg-rose-200/50 dark:hover:bg-rose-900/50 cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}

                    <div className="pt-5 border-t border-slate-200/80 dark:border-slate-800 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          populateForm(profile);
                        }}
                        className="w-full sm:w-auto justify-center min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap inline-flex items-center"
                      >
                        {t('resetChanges')}
                      </button>

                      <button
                        type="submit"
                        disabled={
                          saving ||
                          photoUploading ||
                          nidFrontUploading ||
                          nidBackUploading ||
                          signatureUploading ||
                          anyNomineePhotoUploading ||
                          anyNomineeIdentityUploading
                        }
                        className="w-full sm:w-auto justify-center min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium shadow-xs inline-flex items-center gap-1.5 transition-all duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{saving ? t('savingProfile') : t('saveContactInfo')}</span>
                      </button>
                    </div>
                  </form>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      </div>

      {/* Instant Password Change (No Approval Needed) */}
      <section className={expandableCardClass(expandedTopics.password)}>
        <button
          type="button"
          onClick={() => toggleTopic('password')}
          aria-expanded={expandedTopics.password}
          className={expandableHeaderBtnClass(expandedTopics.password)}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-900/55 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Lock className="w-4.5 h-4.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-amber-700 dark:text-amber-400">
                {t('passwordEyebrow')}
              </div>
              <h3 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                {t('passwordHeading')}
              </h3>
            </div>
          </div>
          <span className="w-8 h-8 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/80 flex items-center justify-center shrink-0">
            <ChevronDown
              aria-hidden="true"
              className={`w-4 h-4 transition-transform duration-200 ${
                expandedTopics.password
                  ? 'rotate-180 text-amber-600 dark:text-amber-400'
                  : 'text-slate-400 dark:text-slate-500'
              }`}
            />
          </span>
        </button>

        <AnimatePresence initial={false}>
          {expandedTopics.password && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="px-5 pb-5 sm:px-6 sm:pb-6 pt-5 border-t border-slate-200/80 dark:border-slate-800">
                <form onSubmit={handlePasswordChange} className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label htmlFor="current-password" className={fieldLabelClass}>
                        {t('labelCurrentPassword')}
                      </label>
                      <input
                        id="current-password"
                        type="password"
                        required
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        placeholder={t('placeholderCurrentPassword')}
                        className={fieldInputNormal}
                      />
                    </div>
                    <div>
                      <label htmlFor="new-password" className={fieldLabelClass}>
                        {t('labelNewPassword')}
                      </label>
                      <input
                        id="new-password"
                        type="password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={t('placeholderNewPassword')}
                        className={fieldInputNormal}
                      />
                    </div>
                    <div>
                      <label htmlFor="confirm-password" className={fieldLabelClass}>
                        {t('labelConfirmPassword')}
                      </label>
                      <input
                        id="confirm-password"
                        type="password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder={t('placeholderConfirmPassword')}
                        className={fieldInputNormal}
                      />
                    </div>
                  </div>
                  <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3">
                    <button
                      type="submit"
                      disabled={passwordBusy}
                      className="w-full sm:w-auto justify-center min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium shadow-xs active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center"
                    >
                      {passwordBusy ? t('updatingPassword') : t('updatePasswordNow')}
                    </button>
                  </div>
                </form>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {/* Mobile Device Registration & 4-Digit PIN Login */}
      {(() => {
        const devices = profile.registeredDevices || [];
        const thisDeviceEntry = localDeviceId
          ? devices.find((d) => d.deviceId === localDeviceId) || null
          : null;
        return (
          <section className={expandableCardClass(expandedTopics.mobilePin)}>
            <button
              type="button"
              onClick={() => toggleTopic('mobilePin')}
              aria-expanded={expandedTopics.mobilePin}
              className={expandableHeaderBtnClass(expandedTopics.mobilePin)}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/45 border border-emerald-200/80 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4.5 h-4.5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    {t('mobileEyebrow')}
                  </div>
                  <h3 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                    {t('mobileHeading')}
                  </h3>
                </div>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <span
                  className={`text-xs font-mono tabular-nums font-semibold ${
                    thisDeviceEntry
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {thisDeviceEntry
                    ? t('thisDeviceActiveBadge')
                    : t('registeredCountBadge', { count: devices.length })}
                </span>
                <span className="w-8 h-8 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/80 flex items-center justify-center">
                  <ChevronDown
                    aria-hidden="true"
                    className={`w-4 h-4 transition-transform duration-200 ${
                      expandedTopics.mobilePin
                        ? 'rotate-180 text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  />
                </span>
              </div>
            </button>

            <AnimatePresence initial={false}>
              {expandedTopics.mobilePin && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <div className="px-5 pb-5 sm:px-6 sm:pb-6 pt-5 border-t border-slate-200/80 dark:border-slate-800 space-y-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {t('mobileSubheading')}
                    </p>

                    <form onSubmit={handleRegisterMobileDevice} className="space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label htmlFor="mobile-device-label" className={fieldLabelClass}>
                            {t('labelDeviceLabel')}
                          </label>
                          <input
                            id="mobile-device-label"
                            type="text"
                            maxLength={60}
                            value={deviceNameInput}
                            onChange={(e) => setDeviceNameInput(e.target.value)}
                            placeholder={t('placeholderDeviceLabel')}
                            className={fieldInputNormal}
                          />
                        </div>
                        <div>
                          <label htmlFor="mobile-device-pin" className={fieldLabelClass}>
                            {thisDeviceEntry ? t('labelNewPin') : t('labelPin')}
                          </label>
                          <input
                            id="mobile-device-pin"
                            type="password"
                            inputMode="numeric"
                            pattern="\d{4}"
                            maxLength={4}
                            required
                            value={devicePin}
                            onChange={(e) => setDevicePin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                            placeholder="••••"
                            className={`${fieldInputNormal} font-mono tracking-widest tabular-nums`}
                          />
                        </div>
                        <div>
                          <label htmlFor="mobile-device-pin-confirm" className={fieldLabelClass}>
                            {t('labelConfirmPin')}
                          </label>
                          <input
                            id="mobile-device-pin-confirm"
                            type="password"
                            inputMode="numeric"
                            pattern="\d{4}"
                            maxLength={4}
                            required
                            value={devicePinConfirm}
                            onChange={(e) =>
                              setDevicePinConfirm(e.target.value.replace(/\D/g, '').slice(0, 4))
                            }
                            placeholder="••••"
                            className={`${fieldInputNormal} font-mono tracking-widest tabular-nums`}
                          />
                        </div>
                      </div>
                      <div className="flex justify-end pt-1">
                        <button
                          type="submit"
                          disabled={devicePinBusy}
                          className="w-full sm:w-auto justify-center min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium shadow-xs active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center"
                        >
                          {devicePinBusy
                            ? t('savingPin')
                            : thisDeviceEntry
                              ? t('confirmUpdatePinBtn')
                              : t('confirmRegisterDeviceBtn')}
                        </button>
                      </div>
                    </form>

                    {devices.length > 0 && (
                      <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-2.5 text-xs">
                        {devices.map((dev) => {
                          const isCurrent = dev.deviceId === localDeviceId;
                          return (
                            <div
                              key={dev.deviceId}
                              className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/45 px-4 py-3 flex items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-8 h-8 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-500 dark:text-slate-400 shrink-0">
                                  <Smartphone className="w-4 h-4" aria-hidden="true" />
                                </div>
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-900 dark:text-white flex items-center gap-2">
                                    <span className="truncate">{dev.deviceName}</span>
                                    {isCurrent && (
                                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                                        {t('thisDeviceTag')}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                                    {t('lastUsed', { date: formatDateTime(dev.lastUsedAt) })}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={devicePinBusy}
                                onClick={() => handleRevokeMobileDevice(dev.deviceId, dev.deviceName)}
                                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white hover:border-rose-600 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{tCommon('remove')}</span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        );
      })()}

      {/* Step-Up Two-Factor Authentication & Alert Preferences */}
      <div className="grid grid-cols-1 gap-6">
        <section className={expandableCardClass(expandedTopics.totp)}>
          <button
            type="button"
            onClick={() => toggleTopic('totp')}
            aria-expanded={expandedTopics.totp}
            className={expandableHeaderBtnClass(expandedTopics.totp)}
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/45 border border-teal-200/80 dark:border-teal-900/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                <KeyRound className="w-4.5 h-4.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium text-teal-700 dark:text-teal-400">
                  {t('totpEyebrow')}
                </div>
                <h3 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                  {t('totpHeading')}
                </h3>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <span
                className={`text-xs font-mono tabular-nums font-semibold ${
                  profile.totpEnabled
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {profile.totpEnabled ? t('totpEnabledBadge') : t('totpOffBadge')}
              </span>
              <span className="w-8 h-8 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/80 flex items-center justify-center">
                <ChevronDown
                  aria-hidden="true"
                  className={`w-4 h-4 transition-transform duration-200 ${
                    expandedTopics.totp
                      ? 'rotate-180 text-teal-600 dark:text-teal-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
              </span>
            </div>
          </button>

          <AnimatePresence initial={false}>
            {expandedTopics.totp && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
              >
                <div className="px-5 pb-5 sm:px-6 sm:pb-6 pt-5 border-t border-slate-200/80 dark:border-slate-800">
                  <AnimatePresence mode="wait" initial={false}>
                    {profile.totpEnabled ? (
                      <motion.form
                        key="totp-enabled"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.2 }}
                        onSubmit={handleDisable2fa}
                        className="space-y-4"
                      >
                        <div className="p-3.5 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/75 dark:bg-emerald-950/30 flex items-center gap-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{t('totpActiveNotice')}</span>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="\d{6}"
                            maxLength={6}
                            required
                            value={totpCodeInput}
                            onChange={(e) => setTotpCodeInput(e.target.value)}
                            placeholder={t('placeholder6Digit')}
                            className={`${fieldInputNormal} sm:w-44 font-mono tracking-widest tabular-nums`}
                          />
                          <button
                            type="submit"
                            disabled={totpBusy}
                            className="w-full sm:w-auto justify-center min-h-[42px] px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white hover:border-rose-600 text-xs font-medium cursor-pointer disabled:opacity-50 inline-flex items-center whitespace-nowrap transition-colors"
                          >
                            {totpBusy ? t('disabling2fa') : t('confirmDisable2faBtn')}
                          </button>
                        </div>
                      </motion.form>
                    ) : !totpSetupData ? (
                      <motion.div
                        key="totp-start"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className={`${subPanelClass} flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4`}
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="text-sm font-semibold text-slate-900 dark:text-white">
                            {t('totpHeading')}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                            {t('totpEyebrow')} · {t('totpOffBadge')}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={totpBusy}
                          onClick={() => void handleStart2faSetup()}
                          className="w-full sm:w-auto justify-center min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium shadow-xs cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                        >
                          <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{totpBusy ? t('generatingSecret') : t('enable2faBtn')}</span>
                        </button>
                      </motion.div>
                    ) : (
                      <motion.form
                        key="totp-verify"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.22 }}
                        onSubmit={handleEnable2fa}
                        className={`${subPanelClass} space-y-4`}
                      >
                        <div className="flex flex-col sm:flex-row items-start gap-5">
                          <img
                            src={totpSetupData.qrDataUrl}
                            alt={t('qrAlt')}
                            referrerPolicy="no-referrer"
                            className="w-32 h-32 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1.5 shrink-0"
                          />
                          <div className="space-y-2.5 text-xs min-w-0">
                            <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                              {t('qrInstructions')}
                            </p>
                            <div className="font-mono text-xs px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white break-all select-all">
                              {totpSetupData.secret}
                            </div>
                          </div>
                        </div>

                        <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-3">
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="\d{6}"
                            maxLength={6}
                            required
                            value={totpCodeInput}
                            onChange={(e) => setTotpCodeInput(e.target.value)}
                            placeholder={t('placeholderEnter6Digit')}
                            className={`${fieldInputNormal} sm:w-44 font-mono tracking-widest tabular-nums`}
                          />
                          <button
                            type="submit"
                            disabled={totpBusy}
                            className="w-full sm:w-auto justify-center min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium shadow-xs active:scale-[0.98] transition-all duration-150 cursor-pointer disabled:opacity-50 inline-flex items-center whitespace-nowrap"
                          >
                            {totpBusy ? t('verifying2fa') : t('verifyActivate2fa')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setTotpSetupData(null);
                              setTotpCodeInput('');
                            }}
                            className="w-full sm:w-auto justify-center min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors inline-flex items-center whitespace-nowrap"
                          >
                            {tCommon('cancel')}
                          </button>
                        </div>
                      </motion.form>
                    )}
                  </AnimatePresence>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        <section className={expandableCardClass(expandedTopics.alerts)}>
          <button
            type="button"
            onClick={() => toggleTopic('alerts')}
            aria-expanded={expandedTopics.alerts}
            className={expandableHeaderBtnClass(expandedTopics.alerts)}
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/45 border border-emerald-200/80 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Bell className="w-4.5 h-4.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  {t('alertsEyebrow')}
                </div>
                <h3 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                  {t('alertsHeading')}
                </h3>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              {prefsBusy && (
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {tCommon('saving')}
                </span>
              )}
              <span className="w-8 h-8 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/80 flex items-center justify-center">
                <ChevronDown
                  aria-hidden="true"
                  className={`w-4 h-4 transition-transform duration-200 ${
                    expandedTopics.alerts
                      ? 'rotate-180 text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
              </span>
            </div>
          </button>

          <AnimatePresence initial={false}>
            {expandedTopics.alerts && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
              >
                <div className="px-5 pb-5 sm:px-6 sm:pb-6 pt-5 border-t border-slate-200/80 dark:border-slate-800 space-y-4">
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {t('alertsSubheading')}
                  </p>

                  <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs sm:text-[13px]">
                    {(
                      [
                        {
                          key: 'pushAlerts',
                          title: t('prefRows.pushAlerts.title'),
                          desc: t('prefRows.pushAlerts.desc'),
                        },
                        {
                          key: 'inAppAlerts',
                          title: t('prefRows.inAppAlerts.title'),
                          desc: t('prefRows.inAppAlerts.desc'),
                        },
                        {
                          key: 'soundEnabled',
                          title: t('prefRows.soundEnabled.title'),
                          desc: t('prefRows.soundEnabled.desc'),
                        },
                        {
                          key: 'emailBallots',
                          title: t('prefRows.emailBallots.title'),
                          desc: t('prefRows.emailBallots.desc'),
                        },
                        {
                          key: 'emailRepayments',
                          title: t('prefRows.emailRepayments.title'),
                          desc: t('prefRows.emailRepayments.desc'),
                        },
                      ] as const
                    ).map((row) => (
                      <label
                        key={row.key}
                        className="py-3.5 px-3 -mx-3 rounded-xl hover:bg-slate-50/80 dark:hover:bg-slate-800/40 flex items-center justify-between gap-4 cursor-pointer transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-white">{row.title}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                            {row.desc}
                          </div>
                        </div>
                        <span className="relative inline-flex items-center shrink-0">
                          <input
                            type="checkbox"
                            checked={
                              row.key === 'pushAlerts'
                                ? prefs.pushAlerts !== false
                                : Boolean(prefs[row.key])
                            }
                            onChange={() => void handleTogglePref(row.key)}
                            className="sr-only peer"
                          />
                          <span
                            aria-hidden="true"
                            className="relative inline-flex h-6 w-11 shrink-0 rounded-full border border-slate-300 dark:border-slate-700 bg-slate-200 dark:bg-slate-800 transition-colors peer-checked:bg-emerald-600 peer-checked:border-emerald-600 peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-600/30 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:h-4.5 after:w-4.5 after:rounded-full after:bg-white after:shadow-xs after:transition-transform peer-checked:after:translate-x-5"
                          />
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      </div>

      <ActionModal
        open={modal !== null}
        mode={modal?.mode || 'notice'}
        tone={modal?.tone || 'emerald'}
        title={modal?.title || ''}
        description={modal?.description || ''}
        details={modal?.details}
        customContent={modal?.customContent}
        maxWidthClass={modal?.maxWidthClass}
        secondaryAction={modal?.secondaryAction}
        confirmLabel={
          modal?.confirmLabel || (modal?.mode === 'confirm' ? undefined : tCommon('okGotIt'))
        }
        busy={modalBusy}
        onConfirm={
          modal?.mode === 'confirm'
            ? async () => {
                setModalBusy(true);
                try {
                  await modal.run();
                } finally {
                  setModalBusy(false);
                }
              }
            : undefined
        }
        onClose={() => {
          if (!modalBusy) setModal(null);
        }}
      />

      <IdentityDocOptimizerModal
        open={pendingIdentityDocOptimize !== null}
        file={pendingIdentityDocOptimize?.file ?? null}
        documentLabel={pendingIdentityDocOptimize?.documentLabel}
        maxBytes={MAX_IDENTITY_DOC_BYTES}
        onCancel={handleOptimizerCancel}
        onConfirm={handleOptimizerConfirm}
      />
    </motion.div>
  );
}
