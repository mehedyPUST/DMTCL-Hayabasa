import type {
  AdminSystemStatus,
  AiRewriteContext,
  AiRewriteResult,
  AiRewriteTone,
  AuditLogEntry,
  CentralAccountConfig,
  CommitteesOverviewPayload,
  CommitteeKey,
  ConstitutionDocumentInfo,
  Saving,
  SavingRateReviewDecision,
  SavingRateReviewRecord,
  CoopMeeting,
  CoopNotice,
  DashboardOverview,
  DecisionPoll,
  DigitalAgreementRecord,
  EligibilityCheck,
  EmailNotification,
  EmailQueueCategory,
  EmailQueueStats,
  EmailQueueStatus,
  EmailTemplateCollection,
  EmailTemplateFormat,
  EmailTemplateKey,
  FaqCategory,
  FaqItem,
  FcmPushPlatform,
  FundConfig,
  FundSourceAllocationBreakdown,
  FundSourceKey,
  HalalProject,
  QardHasanRequest,
  QardHasanUrgencyLevel,
  MaritalStatus,
  MediaSyncReport,
  MemberGender,
  MemberPrimaryBankInfo,
  MemberPublicProfile,
  MemberSocialMedia,
  MemberSummary,
  MobileMemberOverviewIconsConfig,
  MonthlyLiquidityPlanSummary,
  MonthlyPaymentOrdersReport,
  MonthlySheetData,
  NomineeInfo,
  NoticePriority,
  NotificationPreferences,
  P2pAssigneePaymentDetails,
  P2pAssigneeResponseStatus,
  P2pAssignmentPaymentType,
  P2pAssignmentStatus,
  P2pMemberDuesSummary,
  P2pPaymentAssignment,
  P2pTargetQardHasanOption,
  PasswordResetRequest,
  PreApprovedPhoneRecord,
  ProfileChangePayload,
  ProfileChangeRequest,
  PublicUser,
  PushNotificationStatusResponse,
  PushTestResponse,
  ReceiptAiExtraction,
  RegisteredDeviceSummary,
  SessionRole,
  SettlementChannel,
  SignedQardHasanApplicationDocument,
  StructuredBdAddress,
  UploadDocumentCategory,
  UserRole,
  UserStatus,
} from '../types/cooperative.ts';

type TotpChallengeHandler = (message: string) => Promise<string | null>;
let totpChallengeHandler: TotpChallengeHandler | null = null;

export function registerTotpChallengeHandler(handler: TotpChallengeHandler | null): void {
  totpChallengeHandler = handler;
}

function getClientLocaleHeader(): 'en' | 'bn' {
  if (typeof window === 'undefined') return 'bn';
  try {
    const saved = window.localStorage.getItem('jiran_locale');
    if (saved === 'bn' || saved === 'en') return saved;
  } catch {
    // ignore storage access errors
  }
  return document.documentElement?.lang === 'en' ? 'en' : 'bn';
}

export const SESSION_TOKEN_STORAGE_KEY = 'jiran_session_token_v1';
export const LOGOUT_MARKER_STORAGE_KEY = 'jiran_session_logged_out_v1';
export const AUTH_BROADCAST_CHANNEL = 'jiran_auth_channel';
const GOOGLE_ONBOARDING_KEY = 'jiran_google_onboarding';
let memorySessionToken: string | null = null;
let sessionTokenEpoch = 0;
let activeRoleSwitchCount = 0;
let lastRoleSwitchCompletedAt = 0;
let roleSwitchBarrierResolve: (() => void) | null = null;
let roleSwitchBarrierPromise: Promise<void> | null = null;
let pendingSessionCheck: Promise<boolean> | null = null;

export function isRoleSwitchTransitionActive(): boolean {
  if (activeRoleSwitchCount > 0) return true;
  return lastRoleSwitchCompletedAt > 0 && Date.now() - lastRoleSwitchCompletedAt < ROLE_SWITCH_GRACE_MS;
}

function beginRoleSwitchTransition(): void {
  activeRoleSwitchCount += 1;
  if (!roleSwitchBarrierPromise) {
    roleSwitchBarrierPromise = new Promise<void>((resolve) => {
      roleSwitchBarrierResolve = resolve;
    });
  }
}

function endRoleSwitchTransition(markCompleted: boolean): void {
  activeRoleSwitchCount = Math.max(0, activeRoleSwitchCount - 1);
  if (markCompleted) {
    lastRoleSwitchCompletedAt = Date.now();
  }
  if (activeRoleSwitchCount === 0 && roleSwitchBarrierResolve) {
    const resolve = roleSwitchBarrierResolve;
    roleSwitchBarrierResolve = null;
    roleSwitchBarrierPromise = null;
    resolve();
  }
}

export function getClientSessionToken(): string | null {
  if (typeof window === 'undefined') return null;
  // Read localStorage first so cross-tab logins/logouts take precedence over per-tab sessionStorage.
  let localStorageReadable = false;
  try {
    const fromLocal = window.localStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
    localStorageReadable = true;
    if (fromLocal && fromLocal.trim()) {
      const clean = fromLocal.trim();
      memorySessionToken = clean;
      try {
        window.sessionStorage.setItem(SESSION_TOKEN_STORAGE_KEY, clean);
      } catch {
        // ignore storage errors
      }
      return memorySessionToken;
    }
    // If localStorage explicitly records a logout (or cleared token across tabs),
    // never resurrect a stale token lingering in per-tab sessionStorage or memory.
    const loggedOutMarker = window.localStorage.getItem(LOGOUT_MARKER_STORAGE_KEY);
    if (loggedOutMarker) {
      memorySessionToken = null;
      try {
        window.sessionStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
      } catch {
        // ignore storage errors
      }
      return null;
    }
  } catch {
    // localStorage unavailable (e.g., third-party iframe restriction) — fall through to sessionStorage
  }
  if (!localStorageReadable) {
    try {
      const fromSession = window.sessionStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
      if (fromSession && fromSession.trim()) {
        memorySessionToken = fromSession.trim();
        return memorySessionToken;
      }
    } catch {
      // ignore storage errors
    }
    return memorySessionToken;
  }
  // localStorage is readable and has no session token and no logout marker:
  // allow sessionStorage/memory fallback only when localStorage write was unavailable (quota),
  // otherwise keep consistent with empty storage.
  try {
    const fromSession = window.sessionStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
    if (fromSession && fromSession.trim()) {
      memorySessionToken = fromSession.trim();
      return memorySessionToken;
    }
  } catch {
    // ignore storage errors
  }
  return memorySessionToken;
}

export function syncClientSessionTokenFromStorage(token: string | null): void {
  if (typeof window === 'undefined') return;
  const clean = token && token.trim() ? token.trim() : null;
  if (clean !== memorySessionToken) {
    sessionTokenEpoch += 1;
  }
  memorySessionToken = clean;
  try {
    if (clean) {
      window.sessionStorage.setItem(SESSION_TOKEN_STORAGE_KEY, clean);
    } else {
      window.sessionStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
      window.sessionStorage.removeItem(GOOGLE_ONBOARDING_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function setClientSessionToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  const clean = token && token.trim() ? token.trim() : null;
  if (clean !== memorySessionToken) {
    sessionTokenEpoch += 1;
  }
  memorySessionToken = clean;
  try {
    if (clean) {
      window.sessionStorage.setItem(SESSION_TOKEN_STORAGE_KEY, clean);
    } else {
      window.sessionStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
      window.sessionStorage.removeItem(GOOGLE_ONBOARDING_KEY);
    }
  } catch {
    // ignore storage errors
  }
  try {
    if (clean) {
      window.localStorage.removeItem(LOGOUT_MARKER_STORAGE_KEY);
      window.localStorage.setItem(SESSION_TOKEN_STORAGE_KEY, clean);
    } else {
      window.localStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
      window.localStorage.removeItem(GOOGLE_ONBOARDING_KEY);
      window.localStorage.setItem(LOGOUT_MARKER_STORAGE_KEY, String(Date.now()));
    }
  } catch {
    // ignore storage errors
  }
}

export function clearClientSessionToken(): void {
  setClientSessionToken(null);
}

const API_REQUEST_TIMEOUT_MS = 20_000;
const ROLE_SWITCH_TIMEOUT_MS = 45_000;
const ROLE_SWITCH_GRACE_MS = 5_000;
const SESSION_CONFIRM_TIMEOUT_MS = 15_000;

function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): { promise: Promise<Response>; cancel: () => void } {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  const promise = fetch(url, {
    ...init,
    signal: controller.signal,
  }).finally(() => {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  });

  return {
    promise,
    cancel: () => controller.abort(),
  };
}

async function probeSessionUserWithoutLogout(): Promise<{
  status: number;
  user: PublicUser | null;
}> {
  if (typeof window === 'undefined') return { status: 0, user: null };
  try {
    const activeToken = getClientSessionToken();
    const { promise } = fetchWithTimeout(
      '/api/auth/me',
      {
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'x-jiran-locale': getClientLocaleHeader(),
          ...(activeToken ? { 'X-Jiran-Session': activeToken } : {}),
        },
      },
      SESSION_CONFIRM_TIMEOUT_MS
    );
    const res = await promise;
    if (res.ok) {
      const data = (await res.json()) as { user?: PublicUser };
      return { status: res.status, user: data?.user || null };
    }
    return { status: res.status, user: null };
  } catch {
    return { status: 0, user: null };
  }
}

async function confirmSessionInvalidOnServer(
  tokenUsedForRequest: string | null,
  epochUsedForRequest: number
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (pendingSessionCheck) return pendingSessionCheck;

  pendingSessionCheck = (async () => {
    try {
      // Wait for any active role switch to finish so we never evaluate a token that is mid-rotation.
      if (roleSwitchBarrierPromise) {
        await roleSwitchBarrierPromise;
      }
      if (
        isRoleSwitchTransitionActive() ||
        epochUsedForRequest !== sessionTokenEpoch ||
        getClientSessionToken() !== tokenUsedForRequest
      ) {
        return false;
      }
      const activeToken = getClientSessionToken();
      const { promise } = fetchWithTimeout(
        '/api/auth/me',
        {
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'x-jiran-locale': getClientLocaleHeader(),
            ...(activeToken ? { 'X-Jiran-Session': activeToken } : {}),
          },
        },
        SESSION_CONFIRM_TIMEOUT_MS
      );
      const res = await promise;
      // Only confirm unauthorized when /api/auth/me explicitly returns 401
      // and no fresh login or role switch swapped the token while verifying.
      return (
        res.status === 401 &&
        !isRoleSwitchTransitionActive() &&
        epochUsedForRequest === sessionTokenEpoch &&
        getClientSessionToken() === tokenUsedForRequest
      );
    } catch {
      // Network/transient failure must never log out a live session
      return false;
    } finally {
      pendingSessionCheck = null;
    }
  })();

  return pendingSessionCheck;
}

async function apiRequest<T>(
  path: string,
  init?: RequestInit,
  hasRetriedTotp = false,
  timeoutMs: number = API_REQUEST_TIMEOUT_MS
): Promise<T> {
  const sessionToken = getClientSessionToken();
  const tokenUsedForRequest = sessionToken;
  const epochUsedForRequest = sessionTokenEpoch;
  let res: Response;
  try {
    const { promise } = fetchWithTimeout(
      path,
      {
        credentials: 'include',
        cache: 'no-store',
        ...init,
        headers: {
          'Content-Type': 'application/json',
          'x-jiran-locale': getClientLocaleHeader(),
          ...(sessionToken ? { 'X-Jiran-Session': sessionToken } : {}),
          ...(init?.headers || {}),
        },
      },
      timeoutMs
    );
    res = await promise;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError' && !init?.signal?.aborted) {
      const timeoutErr = new Error('Request timed out. Please check your connection and try again.') as Error & {
        code?: string;
        status?: number;
      };
      timeoutErr.code = 'REQUEST_TIMEOUT';
      timeoutErr.status = 408;
      throw timeoutErr;
    }
    throw err;
  }

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let code = '';
    try {
      const data = (await res.json()) as { error?: string; code?: string };
      if (data?.error) message = data.error;
      if (data?.code) code = data.code;
    } catch {
      // ignore non-json
    }

    if (res.status === 403 && code === 'TOTP_REQUIRED' && !hasRetriedTotp && totpChallengeHandler) {
      const totpCode = await totpChallengeHandler(message);
      if (!totpCode) {
        throw new Error('Two-factor authentication cancelled.');
      }
      return apiRequest<T>(
        path,
        {
          ...init,
          headers: {
            ...(init?.headers || {}),
            'X-TOTP-Code': totpCode,
          },
        },
        true,
        timeoutMs
      );
    }

    const isWorkspaceOAuthRoute = path.startsWith('/api/workspace/');
    const isRoleSwitchRoute = path === '/api/auth/switch-role';
    if (
      res.status === 401 &&
      typeof window !== 'undefined' &&
      !isWorkspaceOAuthRoute &&
      !isRoleSwitchRoute &&
      path !== '/api/auth/login' &&
      path !== '/api/auth/google' &&
      path !== '/api/auth/activate-membership' &&
      path !== '/api/auth/pin-login' &&
      path !== '/api/auth/register' &&
      path !== '/api/auth/logout'
    ) {
      const currentToken = getClientSessionToken();
      const staleTokenResponse =
        epochUsedForRequest !== sessionTokenEpoch || currentToken !== tokenUsedForRequest;
      if (!staleTokenResponse && !isRoleSwitchTransitionActive()) {
        if (path === '/api/auth/me') {
          clearClientSessionToken();
        } else {
          const confirmedInvalid = await confirmSessionInvalidOnServer(
            tokenUsedForRequest,
            epochUsedForRequest
          );
          if (
            confirmedInvalid &&
            !isRoleSwitchTransitionActive() &&
            epochUsedForRequest === sessionTokenEpoch &&
            getClientSessionToken() === tokenUsedForRequest
          ) {
            clearClientSessionToken();
            window.dispatchEvent(new CustomEvent('jiran:unauthorized'));
          }
        }
      }
    }

    const errObj = new Error(message) as Error & { code?: string; status?: number };
    errObj.status = res.status;
    if (code) errObj.code = code;
    throw errObj;
  }

  return (await res.json()) as T;
}

export interface SheetTabBlueprint {
  sheetName: string;
  rows: (string | number)[][];
}

export interface GoogleSheetTabMeta {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

export interface GoogleSheetInspectResponse {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  sheets: GoogleSheetTabMeta[];
  previewTab: string;
  previewRows: string[][];
}

export interface GoogleSheetConnectResponse {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  sheets: GoogleSheetTabMeta[];
  config: FundConfig;
}

export interface RegisterMemberPayload {
  name: string;
  nameBn?: string;
  email: string;
  secondaryEmail?: string;
  password: string;
  fatherName: string;
  fatherNameBn?: string;
  motherName: string;
  motherNameBn?: string;
  gender: MemberGender;
  maritalStatus: MaritalStatus;
  spouseName?: string;
  spouseNameBn?: string;
  dateOfBirth: string;
  referenceMemberName: string;
  mobile: string;
  occupation: string;
  companyOrganization: string;
  nid: string;
  presentAddress: string;
  permanentAddress: string;
  presentAddressDetails?: StructuredBdAddress;
  permanentAddressDetails?: StructuredBdAddress;
  socialMedia?: MemberSocialMedia;
  primaryBankInfo?: MemberPrimaryBankInfo;
  photoUrl: string;
  nidFrontUrl?: string;
  nidBackUrl?: string;
  signatureUrl?: string;
  agreementPhotoUrl?: string;
  nominees: NomineeInfo[];
}

export const api = {
  getMe: () => apiRequest<{ user: PublicUser }>('/api/auth/me'),
  switchRole: async (role: SessionRole) => {
    beginRoleSwitchTransition();
    let switchCompleted = false;
    const tokenAtStart = getClientSessionToken();
    const maxAttempts = 2;
    try {
      let lastError: unknown;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          const res = await apiRequest<{ user: PublicUser; sessionToken?: string }>(
            '/api/auth/switch-role',
            {
              method: 'POST',
              body: JSON.stringify({ role }),
            },
            false,
            ROLE_SWITCH_TIMEOUT_MS
          );
          if (res.sessionToken) {
            setClientSessionToken(res.sessionToken);
          }
          switchCompleted = true;
          return res;
        } catch (err) {
          lastError = err;
          const typedErr = err as { status?: number; code?: string; name?: string } | null;
          const status = typedErr?.status;
          const code = typedErr?.code;
          // Validation/permission failures should surface immediately without retrying.
          if (status === 400 || status === 403) {
            throw err;
          }

          // Recover cleanly if the server completed the switch before the response reached the client
          // (or another tab rotated the session token mid-flight).
          const probe = await probeSessionUserWithoutLogout();
          if (probe.user) {
            if (probe.user.activeSessionRole === role) {
              switchCompleted = true;
              return { user: probe.user };
            }
          }

          const tokenChangedExternally = getClientSessionToken() !== tokenAtStart;
          const isRetryableFailure =
            code === 'REQUEST_TIMEOUT' ||
            status === 408 ||
            status === 429 ||
            status === 500 ||
            status === 502 ||
            status === 503 ||
            status === 504 ||
            !status ||
            (status === 401 && (Boolean(probe.user) || tokenChangedExternally));

          if (isRetryableFailure && attempt < maxAttempts) {
            await new Promise<void>((resolve) => {
              globalThis.setTimeout(resolve, 600);
            });
            continue;
          }

          // Never trigger a spurious logout if the session is still alive on the server.
          if (probe.user) {
            throw err;
          }
          throw err;
        }
      }
      throw lastError ?? new Error('Failed to switch session role.');
    } finally {
      endRoleSwitchTransition(switchCompleted);
    }
  },
  getProfile: () => apiRequest<{ user: PublicUser }>('/api/profile'),
  updateProfile: async (payload: ProfileChangePayload) => {
    const res = await apiRequest<{
      pendingApproval?: boolean;
      user: PublicUser;
      sessionToken?: string;
      request?: ProfileChangeRequest;
      message?: string;
    }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (res.sessionToken) {
      setClientSessionToken(res.sessionToken);
    }
    return res;
  },
  changePassword: async (currentPassword: string, newPassword: string) => {
    const res = await apiRequest<{ ok: boolean; user: PublicUser; sessionToken?: string }>(
      '/api/profile/password',
      {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      }
    );
    if (res.sessionToken) {
      setClientSessionToken(res.sessionToken);
    }
    return res;
  },
  getProfileChangeRequests: () =>
    apiRequest<{ requests: ProfileChangeRequest[] }>('/api/profile/change-requests'),
  reviewProfileChangeRequest: (
    id: string,
    decision: 'approved' | 'rejected',
    reviewNote?: string
  ) =>
    apiRequest<{ request: ProfileChangeRequest }>(`/api/profile/change-requests/${id}/review`, {
      method: 'PATCH',
      body: JSON.stringify({ decision, reviewNote }),
    }),
  login: async (email: string, password: string) => {
    const res = await apiRequest<
      | { user: PublicUser; sessionToken?: string; activationRequired?: false }
      | {
          activationRequired: true;
          activationToken: string;
          applicant: {
            id: string;
            name: string;
            email: string;
            fundName: string;
          };
          message: string;
        }
    >('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if ('user' in res && res.sessionToken) {
      setClientSessionToken(res.sessionToken);
    }
    return res;
  },
  loginWithGoogle: async (idToken: string) => {
    const res = await apiRequest<
      | { user: PublicUser; sessionToken?: string; activationRequired?: false }
      | {
          activationRequired: true;
          activationToken: string;
          applicant: {
            id: string;
            name: string;
            email: string;
            fundName: string;
          };
          message: string;
        }
    >('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
    if ('user' in res && res.sessionToken) {
      setClientSessionToken(res.sessionToken);
    }
    return res;
  },
  activateMembership: async (payload: {
    activationToken: string;
    memberCode: string;
    otp: string;
    agreedToTerms: boolean;
  }) => {
    const res = await apiRequest<{
      activated: true;
      user: PublicUser;
      sessionToken?: string;
      activatedAt: string;
      confirmationEmailSent: boolean;
      confirmationEmailReason?: string;
    }>('/api/auth/activate-membership', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.sessionToken) {
      setClientSessionToken(res.sessionToken);
    }
    return res;
  },
  pinLogin: async (payload: {
    userId: string;
    deviceId: string;
    deviceSecret: string;
    pin: string;
  }) => {
    const res = await apiRequest<{ user: PublicUser; sessionToken?: string }>(
      '/api/auth/pin-login',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    if (res.sessionToken) {
      setClientSessionToken(res.sessionToken);
    }
    return res;
  },
  registerMobileDevice: (payload: {
    pin: string;
    deviceName?: string;
    existingDeviceId?: string;
  }) =>
    apiRequest<{
      device: RegisteredDeviceSummary;
      deviceSecret: string;
      user: PublicUser;
    }>('/api/auth/devices/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  revokeMobileDevice: (deviceId: string) =>
    apiRequest<{ ok: boolean; user: PublicUser }>(
      `/api/auth/devices/${encodeURIComponent(deviceId)}`,
      {
        method: 'DELETE',
      }
    ),
  forgotPassword: (email: string) =>
    apiRequest<{
      ok: boolean;
      step: 'otp_sent';
      message: string;
      expiresMinutes?: number;
      cooldownSeconds?: number;
    }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPasswordWithOtp: (payload: {
    email: string;
    otp: string;
    newPassword: string;
  }) =>
    apiRequest<{ ok: boolean; message: string }>('/api/auth/reset-password-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getBootstrapStatus: () =>
    apiRequest<{
      hasMembers: boolean;
      activeMembersCount: number;
      storageEngine: string;
      storageReason?: string;
      connectionErrorCode?: string;
    }>('/api/auth/bootstrap-status'),
  getReferenceMembers: () =>
    apiRequest<{
      members: Array<{ name: string; memberCode: string }>;
      hasMembers?: boolean;
    }>('/api/auth/references'),
  uploadFile: async (
    file: File,
    options?:
      | string
      | {
          name?: string;
          category?: UploadDocumentCategory;
          subject?: string;
          folderOwner?: string;
        }
  ): Promise<{
    url: string;
    provider: string;
    fileId?: string;
    mimeType?: string;
    filename?: string;
    originalName?: string;
    category?: UploadDocumentCategory;
  }> => {
    const opts = typeof options === 'string' ? { name: options } : options || {};
    const DIRECT_IMAGEKIT_THRESHOLD_BYTES = 2.5 * 1024 * 1024;

    const readFileAsDataUrlWithTimeout = (target: File, timeoutMs = 10_000) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        let settled = false;
        const finish = (cb: () => void) => {
          if (settled) return;
          settled = true;
          globalThis.clearTimeout(timer);
          reader.onload = null;
          reader.onerror = null;
          reader.onabort = null;
          cb();
        };
        const timer = globalThis.setTimeout(() => {
          try {
            reader.abort();
          } catch {
            // ignore abort error
          }
          finish(() => reject(new Error('Timed out while reading the selected file. Please try again.')));
        }, timeoutMs);
        reader.onload = () => finish(() => resolve(String(reader.result || '')));
        reader.onerror = () => finish(() => reject(new Error('Failed to read selected file.')));
        reader.onabort = () => finish(() => reject(new Error('File read was interrupted. Please try again.')));
        try {
          reader.readAsDataURL(target);
        } catch {
          finish(() => reject(new Error('Failed to read selected file.')));
        }
      });

    let directUploadAttempted = false;
    let directUploadLastError: Error | null = null;

    const tryDirectImageKitUpload = async (throwOnError = false) => {
      directUploadAttempted = true;
      const auth = await apiRequest<{
        available: boolean;
        uploadUrl?: string;
        publicKey?: string;
        folder?: string;
        fileName?: string;
        token?: string;
        expire?: number;
        signature?: string;
        category?: UploadDocumentCategory;
      }>(
        '/api/upload/imagekit-auth',
        {
          method: 'POST',
          body: JSON.stringify({
            name: opts.name || file.name,
            category: opts.category,
            subject: opts.subject,
            folderOwner: opts.folderOwner,
            mimeType: file.type || undefined,
          }),
        },
        false,
        8_000
      );

      if (
        !auth.available ||
        !auth.uploadUrl ||
        !auth.publicKey ||
        !auth.folder ||
        !auth.fileName ||
        !auth.token ||
        !auth.expire ||
        !auth.signature
      ) {
        return null;
      }

      const form = new FormData();
      form.append('file', file);
      form.append('fileName', auth.fileName);
      form.append('folder', auth.folder);
      form.append('publicKey', auth.publicKey);
      form.append('token', auth.token);
      form.append('expire', String(auth.expire));
      form.append('signature', auth.signature);
      form.append('useUniqueFileName', 'false');

      let ikRes: Response;
      try {
        const { promise } = fetchWithTimeout(
          auth.uploadUrl,
          {
            method: 'POST',
            body: form,
          },
          20_000
        );
        ikRes = await promise;
      } catch (err) {
        const msg =
          err instanceof Error && err.name === 'AbortError'
            ? 'Image upload timed out. Please check your connection and try again.'
            : err instanceof Error
              ? err.message
              : 'Direct cloud upload failed.';
        directUploadLastError = new Error(msg);
        if (throwOnError) {
          throw directUploadLastError;
        }
        return null;
      }

      if (!ikRes.ok) {
        const ikText = await ikRes.text().catch(() => '');
        directUploadLastError = new Error(
          `ImageKit.io direct upload failed (${ikRes.status}): ${ikText.slice(0, 160)}`
        );
        if (throwOnError) {
          throw directUploadLastError;
        }
        return null;
      }

      const ikJson = (await ikRes.json()) as {
        fileId?: string;
        url?: string;
        name?: string;
        filePath?: string;
      };
      if (!ikJson.url) {
        directUploadLastError = new Error('ImageKit.io direct upload did not return a file URL.');
        if (throwOnError) {
          throw directUploadLastError;
        }
        return null;
      }

      return {
        url: ikJson.url,
        provider: 'imagekit',
        fileId: ikJson.fileId || undefined,
        mimeType: file.type || undefined,
        filename: auth.fileName,
        originalName: opts.name || file.name,
        category: auth.category || opts.category,
      };
    };

    if (file.size > DIRECT_IMAGEKIT_THRESHOLD_BYTES) {
      try {
        const direct = await tryDirectImageKitUpload(false);
        if (direct) return direct;
      } catch (err) {
        directUploadLastError = err instanceof Error ? err : new Error('Direct upload failed.');
        // Fall through to standard server proxy upload
      }
    }

    const fileBase64 = await readFileAsDataUrlWithTimeout(file);

    try {
      return await apiRequest<{
        url: string;
        provider: string;
        fileId?: string;
        mimeType?: string;
        filename?: string;
        originalName?: string;
        category?: UploadDocumentCategory;
      }>(
        '/api/upload',
        {
          method: 'POST',
          body: JSON.stringify({
            fileBase64,
            name: opts.name || file.name,
            category: opts.category,
            subject: opts.subject,
            folderOwner: opts.folderOwner,
            mimeType: file.type || undefined,
          }),
        },
        false,
        25_000
      );
    } catch (err) {
      if ((err as { status?: number })?.status === 413) {
        if (!directUploadAttempted) {
          const direct = await tryDirectImageKitUpload(true);
          if (direct) return direct;
        } else if (directUploadLastError) {
          throw directUploadLastError;
        }
      }
      throw err;
    }
  },
  getConstitution: () => apiRequest<ConstitutionDocumentInfo>('/api/constitution'),
  uploadConstitutionPdf: async (
    file: File,
    title?: string
  ): Promise<{
    config: FundConfig;
    constitutionPdfUrl: string;
    constitutionPdfName: string;
    provider: string;
  }> => {
    const DIRECT_IMAGEKIT_THRESHOLD_BYTES = 2.5 * 1024 * 1024;
    const resolvedTitle = title?.trim() || file.name;

    const uploadViaDirectImageKit = async () => {
      const uploaded = await api.uploadFile(file, {
        name: file.name,
        category: 'cooperative-constitution',
        subject: resolvedTitle,
      });
      if (uploaded.provider !== 'imagekit' || !uploaded.url) {
        return null;
      }
      return apiRequest<{
        config: FundConfig;
        constitutionPdfUrl: string;
        constitutionPdfName: string;
        provider: string;
      }>('/api/admin/constitution', {
        method: 'POST',
        body: JSON.stringify({
          constitutionPdfUrl: uploaded.url,
          constitutionPdfName: uploaded.filename || file.name,
          constitutionPdfFileId: uploaded.fileId || undefined,
          name: file.name,
          title: resolvedTitle,
        }),
      });
    };

    if (file.size > DIRECT_IMAGEKIT_THRESHOLD_BYTES) {
      const directResult = await uploadViaDirectImageKit().catch(() => null);
      if (directResult) return directResult;
    }

    const fileBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read selected PDF file.'));
      reader.readAsDataURL(file);
    });
    try {
      return await apiRequest<{
        config: FundConfig;
        constitutionPdfUrl: string;
        constitutionPdfName: string;
        provider: string;
      }>('/api/admin/constitution', {
        method: 'POST',
        body: JSON.stringify({
          fileBase64,
          name: file.name,
          title: resolvedTitle,
        }),
      });
    } catch (err) {
      if ((err as { status?: number })?.status === 413) {
        const directResult = await uploadViaDirectImageKit();
        if (directResult) return directResult;
      }
      throw err;
    }
  },
  removeConstitutionPdf: () =>
    apiRequest<{ config: FundConfig }>('/api/admin/constitution', {
      method: 'DELETE',
    }),
  setup2fa: () =>
    apiRequest<{ secret: string; otpAuthUri: string; qrDataUrl: string }>('/api/auth/2fa/setup', {
      method: 'POST',
    }),
  enable2fa: (code: string) =>
    apiRequest<{ user: PublicUser }>('/api/auth/2fa/enable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  disable2fa: (code: string) =>
    apiRequest<{ user: PublicUser }>('/api/auth/2fa/disable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  updatePreferences: (
    prefs: Partial<NotificationPreferences> & {
      mobileOverviewIcons?: MobileMemberOverviewIconsConfig | null;
      themePreference?: 'light' | 'dark' | 'classic';
    }
  ) =>
    apiRequest<{ user: PublicUser }>('/api/profile/preferences', {
      method: 'PATCH',
      body: JSON.stringify(prefs),
    }),
  verifyReceiptWithGemini: async (file: File): Promise<{ extraction: ReceiptAiExtraction }> => {
    const imageBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read selected receipt image.'));
      reader.readAsDataURL(file);
    });
    return apiRequest<{ extraction: ReceiptAiExtraction }>('/api/receipts/verify', {
      method: 'POST',
      body: JSON.stringify({ imageBase64 }),
    });
  },
  checkPreApprovedMobile: (mobile: string) =>
    apiRequest<{
      validFormat: boolean;
      normalizedMobile: string | null;
      listed: boolean;
      alreadyRegistered?: boolean;
    }>('/api/auth/check-preapproved-mobile', {
      method: 'POST',
      body: JSON.stringify({ mobile }),
    }),
  register: async (payload: RegisterMemberPayload) => {
    const res = await apiRequest<{
      pendingApproval?: boolean;
      pendingActivation?: boolean;
      preApprovedPhone?: boolean;
      emailSent?: boolean;
      emailReason?: string;
      activationToken?: string;
      fundName?: string;
      bootstrapAdmin?: boolean;
      message?: string;
      user: PublicUser;
      digitalAgreement?: DigitalAgreementRecord;
      sessionToken?: string;
    }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.sessionToken) {
      setClientSessionToken(res.sessionToken);
    }
    return res;
  },
  logout: async (explicitToken?: string | null) => {
    const tokenToRevoke = explicitToken ?? getClientSessionToken();
    try {
      return await apiRequest<{ ok: boolean }>(
        '/api/auth/logout',
        {
          method: 'POST',
          keepalive: true,
          headers: tokenToRevoke ? { 'X-Jiran-Session': tokenToRevoke } : undefined,
          body: JSON.stringify(tokenToRevoke ? { sessionToken: tokenToRevoke } : {}),
        },
        false,
        4_000
      );
    } finally {
      clearClientSessionToken();
    }
  },

  getDashboard: () => apiRequest<DashboardOverview>('/api/dashboard'),

  getP2pTargets: () =>
    apiRequest<{ targets: P2pTargetQardHasanOption[] }>('/api/p2p/targets'),

  getP2pAssignments: (params?: {
    paymentType?: P2pAssignmentPaymentType;
    status?: P2pAssignmentStatus;
  }) => {
    const query = new URLSearchParams();
    if (params?.paymentType) query.set('paymentType', params.paymentType);
    if (params?.status) query.set('status', params.status);
    const qs = query.toString();
    return apiRequest<{ assignments: P2pPaymentAssignment[] }>(
      `/api/p2p-assignments${qs ? `?${qs}` : ''}`
    );
  },
  getP2pPayerDues: (month?: string) => {
    const qs = month ? `?month=${encodeURIComponent(month)}` : '';
    return apiRequest<{
      relevantMonth: string;
      currentMonthKey: string;
      members: P2pMemberDuesSummary[];
    }>(`/api/p2p-assignments/payer-dues${qs}`);
  },
  createP2pAssignment: (
    payload:
      | {
          paymentType: P2pAssignmentPaymentType;
          payerUserId: string;
          targetQardHasanId: string;
          assignedAmount: number;
          billingMonth?: string;
          billingMonths?: string[];
          installmentNumber?: number;
          installmentNumbers?: number[];
          consolidated?: boolean;
          dueDate?: string;
          note?: string;
          relevantMonth?: string;
        }
      | {
          mode: 'both';
          payerUserId: string;
          targetQardHasanId: string;
          savingAmount: number;
          installmentAmount: number;
          billingMonth?: string;
          billingMonths?: string[];
          savingConsolidated?: boolean;
          installmentNumber?: number;
          installmentNumbers?: number[];
          installmentConsolidated?: boolean;
          dueDate?: string;
          note?: string;
          relevantMonth?: string;
        }
      | {
          payerUserId: string;
          targetQardHasanId: string;
          allocations: Array<{
            paymentType: P2pAssignmentPaymentType;
            assignedAmount: number;
            billingMonth?: string;
            billingMonths?: string[];
            installmentNumber?: number;
            installmentNumbers?: number[];
            consolidated?: boolean;
            dueDate?: string;
          }>;
          note?: string;
          relevantMonth?: string;
        }
  ) =>
    apiRequest<{
      assignment: P2pPaymentAssignment;
      assignments?: P2pPaymentAssignment[];
      payerDues?: P2pMemberDuesSummary | null;
    }>('/api/p2p-assignments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  cancelP2pAssignment: (id: string, reason?: string) =>
    apiRequest<{ assignment: P2pPaymentAssignment }>(
      `/api/p2p-assignments/${encodeURIComponent(id)}/cancel`,
      {
        method: 'PATCH',
        body: JSON.stringify({ reason }),
      }
    ),
  respondToP2pAssignment: (
    id: string,
    payload: {
      responseStatus: P2pAssigneeResponseStatus;
      message?: string;
      needsReassignment?: boolean;
      applyToBatch?: boolean;
      paymentDetails?: Omit<P2pAssigneePaymentDetails, 'submittedAt'>;
    }
  ) =>
    apiRequest<{
      assignment: P2pPaymentAssignment;
      assignments: P2pPaymentAssignment[];
    }>(`/api/p2p-assignments/${encodeURIComponent(id)}/respond`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getSavings: () => apiRequest<{ savings: Saving[] }>('/api/savings'),
  submitSaving: (payload: {
    billingMonth: string;
    billingMonths?: string[];
    amount: number;
    channel: 'bank' | 'mfs';
    providerName: string;
    referenceId: string;
    senderAccount: string;
    senderAccountHolder?: string;
    notes?: string;
    receiptPhotoUrl?: string;
    receiptAiSummary?: string;
    settlementChannel?: SettlementChannel;
    p2pTargetQardHasanId?: string;
    p2pAssignmentId?: string;
  }) =>
    apiRequest<{ saving: Saving; savings?: Saving[] }>('/api/savings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  reviewSaving: (id: string, decision: 'approved' | 'rejected', reviewNote?: string) =>
    apiRequest<{ saving: Saving }>(`/api/savings/${id}/review`, {
      method: 'PATCH',
      body: JSON.stringify({ decision, reviewNote }),
    }),
  acknowledgeP2pSaving: (
    id: string,
    decision: 'acknowledge' | 'dispute',
    note?: string
  ) =>
    apiRequest<{ saving: Saving }>(`/api/savings/${id}/p2p-acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ decision, note }),
    }),

  getEligibility: () => apiRequest<{ eligibility: EligibilityCheck }>('/api/qard-hasan/eligibility'),
  getQardHasans: () => apiRequest<{ qardHasans: QardHasanRequest[] }>('/api/qard-hasan'),
  requestQardHasan: (payload: {
    amount: number;
    installmentMonths: number;
    purpose: string;
    urgencyLevel?: QardHasanUrgencyLevel;
    emergencyContext?: string;
    channel: 'bank' | 'mfs';
    provider: string;
    disbursementAccount: string;
    bankBranch?: string;
    bankAccountName?: string;
    authMethod?: 'pin' | 'password' | 'auto';
    authSecret: string;
  }) =>
    apiRequest<{ qardHasan: QardHasanRequest }>('/api/qard-hasan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  resubmitQardHasan: (
    id: string,
    payload: {
      amount: number;
      installmentMonths: number;
      purpose: string;
      urgencyLevel?: QardHasanUrgencyLevel;
      emergencyContext?: string;
      channel: 'bank' | 'mfs';
      provider: string;
      disbursementAccount: string;
      bankBranch?: string;
      bankAccountName?: string;
      resubmissionNote?: string;
      authMethod?: 'pin' | 'password' | 'auto';
      authSecret: string;
    }
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/resubmit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  shuraReviewQardHasan: (
    id: string,
    payload: { decision: 'approve' | 'decline'; reason?: string }
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/shura-review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  appealQardHasan: (id: string, appealNote: string) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/appeal`, {
      method: 'POST',
      body: JSON.stringify({ appealNote }),
    }),
  acknowledgeDismissQardHasan: (id: string, note?: string) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/acknowledge-dismiss`, {
      method: 'POST',
      body: JSON.stringify(note ? { note } : {}),
    }),
  updateQardHasanPriority: (
    id: string,
    payload: { urgencyLevel: QardHasanUrgencyLevel; note?: string }
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/priority`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  accountsPriorityDeferQardHasans: (payload?: { qardHasanIds?: string[]; note?: string }) =>
    apiRequest<{
      deferredQardHasans: QardHasanRequest[];
      monthlyLiquidityPlan: MonthlyLiquidityPlanSummary;
    }>('/api/qard-hasan/accounts-priority-defer', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  accountsReturnQardHasansToShura: (payload?: { qardHasanIds?: string[]; note?: string }) =>
    apiRequest<{
      returnedQardHasans: QardHasanRequest[];
      monthKey: string;
      collectionGoal: number;
      totalDemand: number;
      overage: number;
    }>('/api/qard-hasan/accounts-return-to-shura', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  shuraPriorityActionQardHasan: (
    id: string,
    payload: {
      action: 'waitlist_next_month' | 'mark_central_cheque' | 'keep_this_month';
      note?: string;
      deferToMonth?: string;
    }
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/shura-priority-action`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  bankChequeDisburseQardHasan: (
    id: string,
    payload: {
      chequeNumber: string;
      bankName?: string;
      chequeDate?: string;
      receiptPhotoUrl?: string;
      notes?: string;
    }
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/bank-cheque-disburse`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  accountsDecisionQardHasan: (
    id: string,
    payload: {
      action: 'approve_allocate' | 'defer_next_month' | 'reactivate_deferred';
      settlementChannel?: SettlementChannel;
      fundingSource?: FundSourceKey;
      fundingBreakdown?: Partial<FundSourceAllocationBreakdown>;
      deferToMonth?: string;
      note?: string;
    }
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/accounts-decision`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  accountsDisburseQardHasan: (
    id: string,
    payload: {
      channel?: 'bank' | 'mfs';
      provider?: string;
      transactionNumber?: string;
      receiptPhotoUrl?: string;
      notes?: string;
      settlementChannel?: SettlementChannel;
      fundingSource?: FundSourceKey;
      fundingBreakdown?: Partial<FundSourceAllocationBreakdown>;
    }
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/accounts-disburse`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSignedQardHasanDocument: (id: string) =>
    apiRequest<{ document: SignedQardHasanApplicationDocument }>(`/api/qard-hasan/${id}/signed-document`),
  withdrawQardHasan: (id: string) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/withdraw`, {
      method: 'POST',
    }),
  initiateQardHasanVote: (id: string, payload?: { durationHours?: number }) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/initiate-vote`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  extendQardHasanVoteDeadline: (id: string, additionalHours: number) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/extend-vote-deadline`, {
      method: 'POST',
      body: JSON.stringify({ additionalHours }),
    }),
  revealQardHasanVote: (id: string) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/reveal-vote`, {
      method: 'POST',
    }),
  voteQardHasan: (
    id: string,
    decision: 'approve' | 'reject' | 'upvote' | 'downvote',
    comment?: string
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/vote`, {
      method: 'POST',
      body: JSON.stringify({ decision, comment }),
    }),
  adminReviewQardHasan: (id: string, decision: 'approve' | 'reject', reviewNote?: string) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/admin-review`, {
      method: 'PATCH',
      body: JSON.stringify({ decision, reviewNote }),
    }),
  disburseQardHasan: (id: string, payload?: { transactionNumber?: string }) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${id}/disburse`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  submitConsolidatedInstallments: (
    qardHasanId: string,
    payload: {
      installmentNumbers?: number[];
      amount?: number;
      channel: 'bank' | 'mfs';
      providerName: string;
      referenceId: string;
      senderAccount: string;
      notes?: string;
      receiptPhotoUrl?: string;
      settlementChannel?: SettlementChannel;
      p2pTargetQardHasanId?: string;
      p2pAssignmentId?: string;
    }
  ) =>
    apiRequest<{
      qardHasan: QardHasanRequest;
      batchGroupId?: string;
      coveredAllocations?: Array<{ installmentNumber: number; amount: number; dueDate?: string }>;
    }>(`/api/qard-hasan/${qardHasanId}/installments/submit-consolidated`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitInstallmentRepayment: (
    qardHasanId: string,
    installmentNumber: number,
    payload: {
      amount?: number;
      channel: 'bank' | 'mfs';
      providerName: string;
      referenceId: string;
      senderAccount: string;
      notes?: string;
      receiptPhotoUrl?: string;
      settlementChannel?: SettlementChannel;
      p2pTargetQardHasanId?: string;
      p2pAssignmentId?: string;
    }
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(
      `/api/qard-hasan/${qardHasanId}/installments/${installmentNumber}/submit`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  acknowledgeP2pInstallment: (
    qardHasanId: string,
    installmentNumber: number,
    decision: 'acknowledge' | 'dispute',
    note?: string,
    submissionId?: string
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(
      `/api/qard-hasan/${qardHasanId}/installments/${installmentNumber}/p2p-acknowledge`,
      {
        method: 'POST',
        body: JSON.stringify({
          decision,
          note,
          ...(submissionId ? { submissionId } : {}),
        }),
      }
    ),
  verifyInstallmentRepayment: (
    qardHasanId: string,
    installmentNumber: number,
    decision: 'approve' | 'reject',
    reviewNote?: string,
    submissionId?: string
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(
      `/api/qard-hasan/${qardHasanId}/installments/${installmentNumber}/verify`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          decision,
          reviewNote,
          ...(submissionId ? { submissionId } : {}),
        }),
      }
    ),
  requestQardHasanReschedule: (qardHasanId: string, payload: { requestedMonths: number; reason: string }) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${qardHasanId}/reschedule`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  reviewQardHasanReschedule: (
    qardHasanId: string,
    decision: 'approve' | 'reject',
    reviewNote?: string
  ) =>
    apiRequest<{ qardHasan: QardHasanRequest }>(`/api/qard-hasan/${qardHasanId}/reschedule/review`, {
      method: 'PATCH',
      body: JSON.stringify({ decision, reviewNote }),
    }),

  getHalalProjects: () => apiRequest<{ projects: HalalProject[] }>('/api/halal-projects'),
  createHalalProject: (payload: {
    title: string;
    sector: string;
    shariahStructure: 'Mudarabah' | 'Musharakah' | 'Murabahah';
    targetAllocation: number;
    projectedAnnualReturn: string;
    riskTier: 'Conservative' | 'Balanced' | 'Growth';
    shariahScholarNote: string;
  }) =>
    apiRequest<{ project: HalalProject }>('/api/halal-projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  voteHalalProject: (id: string, decision: 'yes' | 'no', comment?: string) =>
    apiRequest<{ project: HalalProject }>(`/api/halal-projects/${id}/vote`, {
      method: 'POST',
      body: JSON.stringify({ decision, comment }),
    }),
  revealHalalProjectVote: (id: string) =>
    apiRequest<{ project: HalalProject }>(`/api/halal-projects/${id}/reveal`, {
      method: 'POST',
    }),
  distributeHalalProfit: (
    id: string,
    payload: { periodLabel: string; realizedProfit: number; coopSharePct: number }
  ) =>
    apiRequest<{ project: HalalProject }>(`/api/halal-projects/${id}/distribute`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getActiveMembers: () =>
    apiRequest<{ members: import('../types/cooperative.ts').ActiveMemberDirectoryItem[] }>(
      '/api/members/active'
    ),
  getMemberProfile: (memberId: string) =>
    apiRequest<{ profile: MemberPublicProfile }>(
      `/api/members/${encodeURIComponent(memberId)}/profile`
    ),
  getMemberKyc: (memberId: string) =>
    apiRequest<{ kyc: import('../types/cooperative.ts').MemberKycDossier }>(
      `/api/members/${encodeURIComponent(memberId)}/kyc`
    ),
  getCommittees: () =>
    apiRequest<{ committees: CommitteesOverviewPayload }>('/api/committees'),
  createCommitteeTerm: (payload: {
    title?: string;
    startDate?: string;
    endDate?: string;
    endDateMode?: 'auto' | 'custom';
    notes?: string;
    shuraMemberIds?: string[];
    accountsMemberIds?: string[];
    bankHolderMemberIds?: string[];
    smsReceiverMemberId?: string | null;
    archivePrevious?: boolean;
  }) =>
    apiRequest<{ committees: CommitteesOverviewPayload }>('/api/admin/committees', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCommitteeTerm: (
    id: string,
    payload: {
      title?: string;
      startDate?: string;
      endDate?: string;
      endDateMode?: 'auto' | 'custom';
      notes?: string;
      shuraMemberIds?: string[];
      accountsMemberIds?: string[];
      bankHolderMemberIds?: string[];
      smsReceiverMemberId?: string | null;
    }
  ) =>
    apiRequest<{ committees: CommitteesOverviewPayload }>(
      `/api/admin/committees/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),
  removeCommitteeMember: (termId: string, committeeKey: CommitteeKey, memberId: string) =>
    apiRequest<{ committees: CommitteesOverviewPayload }>(
      `/api/admin/committees/${encodeURIComponent(termId)}/${encodeURIComponent(committeeKey)}/members/${encodeURIComponent(memberId)}`,
      {
        method: 'DELETE',
      }
    ),
  renewCommitteeTerm: (
    id: string,
    payload?: {
      title?: string;
      startDate?: string;
      endDate?: string;
      endDateMode?: 'auto' | 'custom';
      notes?: string;
      shuraMemberIds?: string[];
      accountsMemberIds?: string[];
      bankHolderMemberIds?: string[];
      smsReceiverMemberId?: string | null;
    }
  ) =>
    apiRequest<{ committees: CommitteesOverviewPayload }>(
      `/api/admin/committees/${encodeURIComponent(id)}/renew`,
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      }
    ),
  getPendingRegistrations: () =>
    apiRequest<{ registrations: MemberSummary[]; suggestedNextMemberCode?: string }>(
      '/api/admin/registrations/pending'
    ),
  issueMemberActivation: (id: string, payload?: { memberCode?: string }) =>
    apiRequest<{
      members: MemberSummary[];
      registrations: MemberSummary[];
      suggestedNextMemberCode?: string;
      memberCode: string;
      issuedAt: string;
      emailSent: boolean;
      emailReason?: string;
    }>(`/api/admin/members/${encodeURIComponent(id)}/issue-activation`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  resendActivationEmail: (id: string) =>
    apiRequest<{
      emailSent: boolean;
      emailReason?: string;
      memberCode: string;
      members: MemberSummary[];
      registrations: MemberSummary[];
    }>(`/api/admin/members/${encodeURIComponent(id)}/resend-activation-email`, {
      method: 'POST',
    }),
  getMembers: () => apiRequest<{ members: MemberSummary[] }>('/api/admin/members'),
  createMember: (payload: {
    name: string;
    email: string;
    secondaryEmail?: string;
    password: string;
    role: UserRole;
    roles?: UserRole[];
    status: UserStatus;
    mobile?: string;
    occupation?: string;
    companyOrganization?: string;
    presentAddress?: string;
    permanentAddress?: string;
    nid?: string;
    dateOfBirth?: string;
  }) =>
    apiRequest<{
      members: MemberSummary[];
      createdMemberCode?: string;
      createdUser?: { id: string; memberCode: string };
    }>('/api/admin/members', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMember: async (
    id: string,
    payload: {
      role?: UserRole;
      roles?: UserRole[];
      status?: UserStatus;
      name?: string;
      memberCode?: string;
      email?: string;
      secondaryEmail?: string;
      password?: string;
      mobile?: string;
      occupation?: string;
      companyOrganization?: string;
      presentAddress?: string;
      permanentAddress?: string;
    }
  ) => {
    const res = await apiRequest<{
      members: MemberSummary[];
      approvedNow?: boolean;
      emailSent?: boolean;
      emailReason?: string;
      sessionToken?: string;
      memberCodeChanged?: boolean;
      previousMemberCode?: string;
      assignedMemberCode?: string;
      releasedMemberCode?: string;
      convertedToAdminOnly?: boolean;
      convertedFromAdminOnly?: boolean;
      memberCodeEmailSent?: boolean;
      memberCodeEmailReason?: string;
    }>(`/api/admin/members/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (res.sessionToken) {
      setClientSessionToken(res.sessionToken);
    }
    return res;
  },
  requestDeleteMemberOtp: (id: string) =>
    apiRequest<{
      ok: boolean;
      maskedEmail: string;
      expiresMinutes: number;
      cooldownSeconds: number;
    }>(`/api/admin/members/${id}/delete-otp`, {
      method: 'POST',
    }),
  declinePendingMember: (id: string, emailOtp: string) =>
    apiRequest<{ members: MemberSummary[] }>(`/api/admin/members/${id}`, {
      method: 'DELETE',
      headers: {
        'X-Delete-Member-Otp': emailOtp.trim(),
      },
      body: JSON.stringify({ emailOtp: emailOtp.trim() }),
    }),
  deleteMember: (id: string, emailOtp: string) =>
    apiRequest<{ members: MemberSummary[] }>(`/api/admin/members/${id}`, {
      method: 'DELETE',
      headers: {
        'X-Delete-Member-Otp': emailOtp.trim(),
      },
      body: JSON.stringify({ emailOtp: emailOtp.trim() }),
    }),
  updateConfig: (
    payload: Omit<Partial<FundConfig>, 'emailTemplates' | 'mobileMemberOverviewIcons' | 'centralAccount'> & {
      emailTemplates?:
        | EmailTemplateCollection
        | Partial<Record<EmailTemplateKey, Partial<EmailTemplateFormat> | null>>
        | null;
      mobileMemberOverviewIcons?: MobileMemberOverviewIconsConfig | null;
      centralAccount?: CentralAccountConfig | null;
      monthlySavingNote?: string;
    }
  ) =>
    apiRequest<{ config: FundConfig }>('/api/admin/fund-config', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  recordSavingRateReview: (payload: {
    decision: SavingRateReviewDecision;
    cycleMonth?: string;
    newAmount?: number;
    effectiveFromMonth?: string;
    note?: string;
    notifyMembers?: boolean;
  }) =>
    apiRequest<{ config: FundConfig; review: SavingRateReviewRecord }>(
      '/api/admin/saving-review',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  getAdminSystemStatus: () =>
    apiRequest<AdminSystemStatus>('/api/admin/system-status'),
  syncImageKitMedia: (payload?: { purgeOrphans?: boolean }) =>
    apiRequest<MediaSyncReport>('/api/admin/media/sync', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  sendTestTemplateEmail: (payload: {
    templateKey: EmailTemplateKey;
    template?: Partial<EmailTemplateFormat>;
    recipientEmail?: string;
  }) =>
    apiRequest<{
      ok: boolean;
      sent: boolean;
      smtpConfigured: boolean;
      recipientEmail: string;
      subject: string;
      reason?: string;
      queuedId?: string;
    }>('/api/admin/email-templates/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Admin Persistent Email Retry Queue Monitor
  getEmailQueue: (
    status: 'all' | 'attention' | 'pending' | 'retrying' | 'failed' | 'sent' = 'all'
  ) =>
    apiRequest<{
      items: Array<{
        id: string;
        to: string[];
        subject: string;
        text: string;
        textPreview: string;
        category: EmailQueueCategory;
        status: EmailQueueStatus;
        attempts: number;
        maxAttempts: number;
        lastError?: string;
        messageId?: string;
        nextAttemptAt: string;
        createdAt: string;
        updatedAt: string;
        sentAt?: string;
        attachmentFilenames: string[];
      }>;
      stats: EmailQueueStats;
      smtpConfigured: boolean;
    }>(`/api/admin/email-queue?status=${encodeURIComponent(status)}`),
  processEmailQueue: () =>
    apiRequest<{
      ok: boolean;
      processed: number;
      sent: number;
      failed: number;
      stats: EmailQueueStats;
      smtpConfigured: boolean;
    }>('/api/admin/email-queue/process', { method: 'POST', body: JSON.stringify({ forceAllPending: true }) }),
  retryAllEmailQueue: () =>
    apiRequest<{
      ok: boolean;
      queuedCount: number;
      processed: number;
      sent: number;
      failed: number;
      stats: EmailQueueStats;
      smtpConfigured: boolean;
    }>('/api/admin/email-queue/retry-all', { method: 'POST' }),
  retryEmailQueueItem: (id: string) =>
    apiRequest<{
      ok: boolean;
      sent: boolean;
      reason?: string;
      stats: EmailQueueStats;
      smtpConfigured: boolean;
    }>(`/api/admin/email-queue/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
    }),
  clearSentEmailQueue: () =>
    apiRequest<{
      ok: boolean;
      removedCount: number;
      stats: EmailQueueStats;
    }>('/api/admin/email-queue/sent', {
      method: 'DELETE',
    }),
  deleteEmailQueueItem: (id: string) =>
    apiRequest<{
      ok: boolean;
      id: string;
      stats: EmailQueueStats;
    }>(`/api/admin/email-queue/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getAuditLogs: () =>
    apiRequest<{
      logs: AuditLogEntry[];
      chainValid: boolean;
      integrity?: { totalEntries: number; verifiedEntries: number; brokenLinks: string[] };
    }>('/api/audit-logs'),

  getNotifications: () =>
    apiRequest<{ notifications: EmailNotification[] }>('/api/notifications'),
  markNotificationRead: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/notifications/${id}/read`, { method: 'PATCH' }),
  sendReminders: (billingMonth?: string) =>
    apiRequest<{ createdCount: number; notifications: EmailNotification[] }>(
      '/api/notifications/reminders',
      {
        method: 'POST',
        body: JSON.stringify({ billingMonth }),
      }
    ),
  getPushStatus: () =>
    apiRequest<PushNotificationStatusResponse>('/api/notifications/push/status'),
  subscribePushToken: (payload: {
    token: string;
    platform?: FcmPushPlatform;
    userAgentLabel?: string;
  }) =>
    apiRequest<{ ok: boolean; deviceId: string; devicesCount: number; configuredServer: boolean }>(
      '/api/notifications/push/subscribe',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  unsubscribePushToken: (token?: string) =>
    apiRequest<{ ok: boolean; removedCount: number; devicesCount: number }>(
      '/api/notifications/push/subscribe',
      {
        method: 'DELETE',
        body: JSON.stringify(token ? { token } : {}),
      }
    ),
  sendTestPushNotification: () =>
    apiRequest<PushTestResponse>('/api/notifications/push/test', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  getBlueprint: (month?: string) =>
    apiRequest<{ tabs: SheetTabBlueprint[]; config: FundConfig; month?: string }>(
      month
        ? `/api/workspace/blueprint?month=${encodeURIComponent(month)}`
        : '/api/workspace/blueprint'
    ),
  inspectGoogleSheet: (
    googleToken: string,
    payload?: { spreadsheetIdOrUrl?: string; sheetName?: string; maxRows?: number }
  ) =>
    apiRequest<GoogleSheetInspectResponse>('/api/workspace/sheets/inspect', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${googleToken}`,
      },
      body: JSON.stringify(payload || {}),
    }),
  connectGoogleSheet: (googleToken: string, spreadsheetIdOrUrl: string) =>
    apiRequest<GoogleSheetConnectResponse>('/api/workspace/sheets/connect', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${googleToken}`,
      },
      body: JSON.stringify({ spreadsheetIdOrUrl }),
    }),
  disconnectGoogleSheet: () =>
    apiRequest<{ ok: boolean; config: FundConfig }>('/api/workspace/sheets/disconnect', {
      method: 'POST',
    }),
  syncGoogleSheet: (
    googleToken: string,
    opts?: {
      createNew?: boolean;
      autoSyncSheet?: boolean;
      month?: string;
      spreadsheetIdOrUrl?: string;
    }
  ) =>
    apiRequest<{
      spreadsheetId: string;
      spreadsheetUrl: string;
      spreadsheetTitle?: string;
      month?: string;
      lastSheetSyncAt: string;
      autoSyncSheet?: boolean;
      syncedTabs: number;
      config: FundConfig;
    }>('/api/workspace/sheets/sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${googleToken}`,
      },
      body: JSON.stringify(opts || {}),
    }),
  sendViaGmail: (googleToken: string, notificationIds?: string[]) =>
    apiRequest<{
      sentCount: number;
      failedCount: number;
      errors: string[];
      notifications: EmailNotification[];
    }>('/api/workspace/gmail/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${googleToken}`,
      },
      body: JSON.stringify({ notificationIds }),
    }),

  // Decision Opinion Polls & Meetings
  getPolls: () => apiRequest<{ polls: DecisionPoll[] }>('/api/polls'),
  createPoll: (payload: {
    title: string;
    description?: string;
    category?: DecisionPoll['category'];
    options: string[];
    closesAt?: string;
    ballotMode?: DecisionPoll['ballotMode'];
    visibilityAudience?: DecisionPoll['visibilityAudience'];
    visibilityMemberIds?: string[];
    voterAudience?: DecisionPoll['voterAudience'];
    voterMemberIds?: string[];
  }) =>
    apiRequest<{ poll: DecisionPoll }>('/api/polls', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  votePoll: (id: string, optionId: string, comment?: string) =>
    apiRequest<{ poll: DecisionPoll }>(`/api/polls/${id}/vote`, {
      method: 'POST',
      body: JSON.stringify({ optionId, comment }),
    }),
  revealPoll: (id: string) =>
    apiRequest<{ poll: DecisionPoll }>(`/api/polls/${id}/reveal`, {
      method: 'POST',
    }),

  getMeetings: () => apiRequest<{ meetings: CoopMeeting[] }>('/api/meetings'),
  createMeeting: (payload: {
    title: string;
    agenda?: string;
    agendaPdfUrl?: string;
    agendaPdfName?: string;
    agendaPdfFileId?: string;
    scheduledFor: string;
    locationOrLink?: string;
    platform?: string;
    platformLink?: string;
    audience?: CoopMeeting['audience'];
    minutesAssigneeId?: string;
  }) =>
    apiRequest<{ meeting: CoopMeeting }>('/api/meetings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMeeting: (
    id: string,
    payload: {
      title?: string;
      agenda?: string;
      agendaPdfUrl?: string;
      agendaPdfName?: string;
      agendaPdfFileId?: string;
      clearAgendaPdf?: boolean;
      scheduledFor?: string;
      locationOrLink?: string;
      platform?: string;
      platformLink?: string;
      audience?: CoopMeeting['audience'];
      minutesAssigneeId?: string | null;
      notifyMembers?: boolean;
    }
  ) =>
    apiRequest<{ meeting: CoopMeeting; notifiedCount?: number }>(`/api/meetings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteMeeting: (id: string) =>
    apiRequest<{ ok: boolean; deletedId: string }>(`/api/meetings/${id}`, {
      method: 'DELETE',
    }),
  rsvpMeeting: (
    id: string,
    payload: { decision: import('../types/cooperative.ts').MeetingRsvpDecision; note?: string }
  ) =>
    apiRequest<{
      meeting: CoopMeeting;
      rescheduleRequest?: import('../types/cooperative.ts').MeetingRescheduleRequest | null;
    }>(`/api/meetings/${id}/rsvp`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  respondMeetingRescheduleRequest: (
    meetingId: string,
    requestId: string,
    payload: {
      action: 'reschedule' | 'decline';
      newScheduledFor?: string;
      resolutionNote?: string;
    }
  ) =>
    apiRequest<{
      meeting: CoopMeeting;
      request: import('../types/cooperative.ts').MeetingRescheduleRequest;
      notifiedCount: number;
    }>(`/api/meetings/${meetingId}/reschedule-requests/${requestId}/respond`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMeetingStatus: (
    id: string,
    status: CoopMeeting['status'],
    options?: { notifyMembers?: boolean }
  ) =>
    apiRequest<{ meeting: CoopMeeting; notifiedCount?: number }>(`/api/meetings/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({
        status,
        ...(options?.notifyMembers !== undefined ? { notifyMembers: options.notifyMembers } : {}),
      }),
    }),
  saveMeetingMinutes: (
    id: string,
    payload: {
      minutes: string;
      keyDecisions?: string;
      actionItems?: string;
      attendeesCount?: number;
      attendedMemberIds?: string[];
      markCompleted?: boolean;
    }
  ) =>
    apiRequest<{ meeting: CoopMeeting }>(`/api/meetings/${id}/minutes`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateMeetingAttendance: (id: string, attendedMemberIds: string[]) =>
    apiRequest<{ meeting: CoopMeeting }>(`/api/meetings/${id}/attendance`, {
      method: 'PATCH',
      body: JSON.stringify({ attendedMemberIds }),
    }),
  assignMeetingMinutesTaker: (id: string, minutesAssigneeId: string | null) =>
    apiRequest<{ meeting: CoopMeeting }>(`/api/meetings/${id}/minutes-assignee`, {
      method: 'PATCH',
      body: JSON.stringify({ minutesAssigneeId }),
    }),

  // Cooperative Notice Board (Authenticated members view; Admin/Manager manage)
  getNotices: () => apiRequest<{ notices: CoopNotice[] }>('/api/notices'),
  createNotice: (payload: {
    title: string;
    body: string;
    priority?: NoticePriority;
    pinned?: boolean;
  }) =>
    apiRequest<{ notice: CoopNotice }>('/api/notices', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateNotice: (
    id: string,
    payload: {
      title?: string;
      body?: string;
      priority?: NoticePriority;
      pinned?: boolean;
    }
  ) =>
    apiRequest<{ notice: CoopNotice }>(`/api/notices/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteNotice: (id: string) =>
    apiRequest<{ ok: boolean; id: string }>(`/api/notices/${id}`, {
      method: 'DELETE',
    }),

  // Frequently Asked Questions
  getFaqs: () => apiRequest<{ faqs: FaqItem[] }>('/api/faqs'),
  createFaq: (payload: {
    category: FaqCategory;
    articleRef?: string;
    articleRefBn?: string;
    question: string;
    questionBn?: string;
    answer: string;
    answerBn?: string;
  }) =>
    apiRequest<{ faq: FaqItem; faqs: FaqItem[] }>('/api/faqs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateFaq: (
    id: string,
    payload: {
      category?: FaqCategory;
      articleRef?: string;
      articleRefBn?: string;
      question?: string;
      questionBn?: string;
      answer?: string;
      answerBn?: string;
      sortOrder?: number;
    }
  ) =>
    apiRequest<{ faq: FaqItem; faqs: FaqItem[] }>(`/api/faqs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteFaq: (id: string) =>
    apiRequest<{ ok: boolean; id: string; faqs: FaqItem[] }>(`/api/faqs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Admin Password Reset Requests & Temporary Password Dispatch
  getPasswordResetRequests: () =>
    apiRequest<{ requests: PasswordResetRequest[] }>('/api/admin/password-reset-requests'),
  declinePasswordResetRequest: (id: string, note?: string) =>
    apiRequest<{ ok: boolean; request: PasswordResetRequest }>(
      `/api/admin/password-reset-requests/${id}/decline`,
      {
        method: 'PATCH',
        body: JSON.stringify({ note }),
      }
    ),
  adminResetMemberPassword: (id: string, tempPassword?: string) =>
    apiRequest<{
      ok: boolean;
      emailSent: boolean;
      emailProvider: string;
      emailError?: string;
      tempPassword?: string;
      recipientEmail: string;
      memberName: string;
      memberCode: string;
    }>(
      `/api/admin/members/${id}/reset-password`,
      {
        method: 'POST',
        body: JSON.stringify(tempPassword ? { tempPassword } : {}),
      },
      false,
      35_000
    ),
  getPreApprovedPhones: () =>
    apiRequest<{ phones: PreApprovedPhoneRecord[] }>('/api/admin/pre-approved-phones'),
  addPreApprovedPhones: (payload: { phone?: string; phones?: string; label?: string }) =>
    apiRequest<{
      phones: PreApprovedPhoneRecord[];
      added: string[];
      duplicates: string[];
      invalid: string[];
    }>('/api/admin/pre-approved-phones', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  removePreApprovedPhone: (id: string) =>
    apiRequest<{ ok: boolean; id: string; phones: PreApprovedPhoneRecord[] }>(
      `/api/admin/pre-approved-phones/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      }
    ),

  // Balance Sheet Ledger & Monthly Fund Summary PDF
  getBalanceSheet: (month?: string) =>
    apiRequest<{ sheet: MonthlySheetData }>(
      month
        ? `/api/reports/balance-sheet?month=${encodeURIComponent(month)}`
        : '/api/reports/balance-sheet'
    ),
  getMonthlyPaymentOrders: (month?: string) =>
    apiRequest<{ report: MonthlyPaymentOrdersReport }>(
      month
        ? `/api/reports/monthly-payment-orders?month=${encodeURIComponent(month)}`
        : '/api/reports/monthly-payment-orders'
    ),
  issueMonthlyPaymentOrders: (payload: {
    month: string;
    note?: string;
    notifyMembers?: boolean;
  }) =>
    apiRequest<{
      ok: boolean;
      notifiedCount: number;
      report: MonthlyPaymentOrdersReport;
    }>('/api/reports/monthly-payment-orders/issue', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  emailMonthlyPdfSummary: (monthKey?: string) =>
    apiRequest<{
      ok: boolean;
      smtpConfigured?: boolean;
      monthKey: string;
      sentCount: number;
      failedCount: number;
      totalMembers: number;
      totalRecipients?: number;
      errors?: string[];
      skipped?: boolean;
      reason?: string;
    }>('/api/reports/monthly-pdf/email', {
      method: 'POST',
      body: JSON.stringify(monthKey ? { month: monthKey } : {}),
    }),
  getMonthlyPdfDownloadUrl: (monthKey?: string) => {
    const params = new URLSearchParams();
    if (monthKey) params.set('month', monthKey);
    const token = getClientSessionToken();
    if (token) params.set('sessionToken', token);
    const qs = params.toString();
    return qs ? `/api/reports/monthly-pdf/download?${qs}` : '/api/reports/monthly-pdf/download';
  },
  getCsvReportExportUrl: (
    type: 'savings' | 'qardHasans' | 'members' | 'audit',
    scope?: 'admin'
  ) => {
    const params = new URLSearchParams();
    params.set('type', type);
    if (scope) params.set('scope', scope);
    const token = getClientSessionToken();
    if (token) params.set('sessionToken', token);
    return `/api/reports/export?${params.toString()}`;
  },
  getEventsStreamUrl: () => {
    const token = getClientSessionToken();
    return token ? `/api/events?sessionToken=${encodeURIComponent(token)}` : '/api/events';
  },
  getBackupJsonUrl: () => {
    const token = getClientSessionToken();
    return token
      ? `/api/reports/backup-json?sessionToken=${encodeURIComponent(token)}`
      : '/api/reports/backup-json';
  },

  // Groq AI Features (Text Rewrite)
  rewriteWithAi: (payload: {
    context: AiRewriteContext;
    text: string;
    title?: string;
    tone?: AiRewriteTone;
  }) =>
    apiRequest<{ result: AiRewriteResult }>('/api/assistant/rewrite', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

