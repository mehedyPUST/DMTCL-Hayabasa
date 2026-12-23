import { createHash } from 'node:crypto';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type {
  EmailQueueCategory,
  EmailQueueItem,
  EmailTemplateCollection,
  EmailTemplateKey,
} from '../types/cooperative.ts';
import {
  buildSampleTemplateVars,
  darkenHexColor,
  interpolateEmailTemplate,
  resolveEmailTemplate,
} from '../utils/emailTemplates.ts';
import { stripCrlf } from '../utils/safeUrl.ts';

export const EMAIL_BRAND_TAG = 'Jiran (জীরান)';

export interface EmailSendResult {
  sent: boolean;
  messageId?: string;
  reason?: string;
  queuedId?: string;
}

export interface EmailAttachmentInput {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export type EmailFailureHandler = (
  payload: {
    to: string[];
    subject: string;
    text: string;
    html?: string;
    attachments?: EmailAttachmentInput[];
    category?: EmailQueueCategory;
  },
  reason: string
) => Promise<EmailQueueItem>;

let registeredFailureHandler: EmailFailureHandler | null = null;

export function registerEmailFailureHandler(handler: EmailFailureHandler): void {
  registeredFailureHandler = handler;
}

export interface TransactionEmailSummaryInput {
  to: string;
  recipientName: string;
  fundName: string;
  currency: string;
  eventTitle: string;
  transactionType: string;
  referenceId: string;
  amount: number;
  statusLabel: string;
  summaryText: string;
  details?: Array<{ label: string; value: string }>;
  timestampIso?: string;
  templateOverrides?: EmailTemplateCollection;
}

let cachedTransporter: Transporter | null = null;
let cachedConfigSignature = '';

const SMTP_AUTH_COOLDOWN_MS = 10 * 60 * 1000;
let smtpAuthBlock: {
  signature: string;
  reason: string;
  blockedUntilMs: number;
} | null = null;

export function normalizeSmtpPass(rawPass: string, host: string): string {
  const trimmed = rawPass.trim();
  if (!trimmed) return '';
  const isGmailHost = host.toLowerCase().includes('gmail');
  const isGroupedAppPass = /^[a-z0-9]{4}(?:\s+[a-z0-9]{4}){3}$/i.test(trimmed);
  if (isGmailHost || isGroupedAppPass) {
    return trimmed.replace(/\s+/g, '');
  }
  return trimmed;
}

function getSmtpConfig(env: NodeJS.ProcessEnv = process.env) {
  const host = env.SMTP_HOST?.trim() || '';
  const parsedPort = Number(env.SMTP_PORT?.trim() || 587);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 587;
  const secure = String(env.SMTP_SECURE || '').trim().toLowerCase() === 'true' || port === 465;
  const user = env.SMTP_USER?.trim() || '';
  const pass = normalizeSmtpPass(env.SMTP_PASS || '', host);
  const from = env.SMTP_FROM?.trim() || user || 'noreply@jiran-coop.local';

  return { host, port, secure, user, pass, from };
}

function computeSmtpSignature(cfg: ReturnType<typeof getSmtpConfig>): string {
  const passHash = cfg.pass ? createHash('sha256').update(cfg.pass).digest('hex').slice(0, 12) : '0';
  return `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}:${passHash}:${cfg.from}`;
}

export function isSmtpAuthError(errOrReason: unknown): boolean {
  if (!errOrReason) return false;
  if (typeof errOrReason === 'object') {
    const record = errOrReason as { code?: unknown; responseCode?: unknown; message?: unknown };
    const code = String(record.code || '').toUpperCase();
    const responseCode = Number(record.responseCode || 0);
    if (code === 'EAUTH' || responseCode === 534 || responseCode === 535) {
      return true;
    }
    const msg = String(record.message || '');
    return isSmtpAuthError(msg);
  }
  const text = String(errOrReason);
  return /EAUTH|534-5\.7\.9|534\b|5\.7\.9|535\b|5\.7\.8|Invalid login|Username and Password not accepted|Application-specific password required|Authentication failed|Invalid credentials|Gmail SMTP rejected sign-in/i.test(
    text
  );
}

export function isFatalSmtpError(reason?: string): boolean {
  if (!reason) return false;
  if (reason === 'SMTP_NOT_CONFIGURED') return true;
  if (isSmtpAuthError(reason)) return true;
  return /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ESOCKET|SMTP_TIMEOUT|EHOSTUNREACH/i.test(reason);
}

export function formatSmtpErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : 'SMTP delivery failed';

  if (/534-5\.7\.9|InvalidSignIn|Application-specific password required|Please log in with your web browser/i.test(raw)) {
    return 'Gmail SMTP rejected sign-in (534-5.7.9): Google requires 2-Step Verification and a 16-character App Password in SMTP_PASS (standard account passwords are blocked from cloud servers).';
  }
  if (/EAUTH|535\b|5\.7\.8|Username and Password not accepted|Invalid login/i.test(raw)) {
    return `SMTP authentication failed: verify SMTP_USER and SMTP_PASS (use a provider App Password or SMTP API token). Raw response: ${raw}`;
  }
  return raw;
}

export function getSmtpAuthCooldownStatus(env: NodeJS.ProcessEnv = process.env): {
  blocked: boolean;
  reason?: string;
  retryAt?: string;
} {
  const cfg = getSmtpConfig(env);
  if (!cfg.host || !smtpAuthBlock) {
    return { blocked: false };
  }
  const sig = computeSmtpSignature(cfg);
  if (smtpAuthBlock.signature !== sig) {
    smtpAuthBlock = null;
    return { blocked: false };
  }
  if (Date.now() >= smtpAuthBlock.blockedUntilMs) {
    smtpAuthBlock = null;
    return { blocked: false };
  }
  return {
    blocked: true,
    reason: smtpAuthBlock.reason,
    retryAt: new Date(smtpAuthBlock.blockedUntilMs).toISOString(),
  };
}

export function resetSmtpAuthCooldown(): void {
  smtpAuthBlock = null;
  cachedTransporter = null;
  cachedConfigSignature = '';
}

export function isSmtpConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const cfg = getSmtpConfig(env);
  return Boolean(cfg.host);
}

export function getSmtpStatusSummary(env: NodeJS.ProcessEnv = process.env): {
  configured: boolean;
  host: string | null;
  port: number;
  secure: boolean;
  from: string | null;
  authBlocked: boolean;
  authError: string | null;
} {
  const cfg = getSmtpConfig(env);
  const cooldown = getSmtpAuthCooldownStatus(env);
  return {
    configured: Boolean(cfg.host),
    host: cfg.host || null,
    port: cfg.port,
    secure: cfg.secure,
    from: cfg.host ? cfg.from : null,
    authBlocked: cooldown.blocked,
    authError: cooldown.blocked ? cooldown.reason || null : null,
  };
}

function getTransporter(): { transporter: Transporter; from: string; signature: string } | null {
  const cfg = getSmtpConfig();
  if (!cfg.host) return null;

  const sig = computeSmtpSignature(cfg);
  if (!cachedTransporter || cachedConfigSignature !== sig) {
    cachedTransporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      requireTLS: !cfg.secure && cfg.port === 587,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      ...(cfg.user && cfg.pass
        ? {
            auth: {
              user: cfg.user,
              pass: cfg.pass,
            },
          }
        : {}),
    });
    cachedConfigSignature = sig;
  }

  return { transporter: cachedTransporter, from: cfg.from, signature: sig };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeHtmlWithBreaks(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, '<br />');
}

function formatMoneyText(amount: number, currency: string): string {
  const formatted = Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  return `${formatted} ${currency}`;
}

export async function deliverEmailDirect(options: {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: EmailAttachmentInput[];
  bypassAuthCooldown?: boolean;
}): Promise<EmailSendResult> {
  const recipients = (Array.isArray(options.to) ? options.to : [options.to])
    .map((e) => stripCrlf(e, 320))
    .filter((e) => Boolean(e) && e.includes('@') && !/[<>]/.test(e));

  if (recipients.length === 0) {
    return { sent: false, reason: 'NO_RECIPIENTS' };
  }

  const client = getTransporter();
  if (!client) {
    return { sent: false, reason: 'SMTP_NOT_CONFIGURED' };
  }

  if (
    !options.bypassAuthCooldown &&
    smtpAuthBlock &&
    smtpAuthBlock.signature === client.signature &&
    Date.now() < smtpAuthBlock.blockedUntilMs
  ) {
    return { sent: false, reason: smtpAuthBlock.reason };
  }

  const safeSubject = stripCrlf(options.subject, 260) || 'Jiran Housing Fund Notification';
  const safeFrom = stripCrlf(client.from, 320);

  try {
    const info = await client.transporter.sendMail({
      from: safeFrom,
      to: recipients.join(', '),
      subject: safeSubject,
      text: options.text,
      html: options.html,
      attachments: options.attachments?.map((a) => ({
        filename: stripCrlf(a.filename, 140) || 'attachment',
        content: a.content,
        contentType: stripCrlf(a.contentType || 'application/octet-stream', 120),
      })),
    });
    smtpAuthBlock = null;
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    cachedTransporter = null;
    cachedConfigSignature = '';
    const msg = formatSmtpErrorMessage(err);
    const isAuthFailure = isSmtpAuthError(err) || isSmtpAuthError(msg);
    if (isAuthFailure) {
      const alreadyBlocked = Boolean(
        smtpAuthBlock &&
          smtpAuthBlock.signature === client.signature &&
          Date.now() < smtpAuthBlock.blockedUntilMs
      );
      smtpAuthBlock = {
        signature: client.signature,
        reason: msg,
        blockedUntilMs: Date.now() + SMTP_AUTH_COOLDOWN_MS,
      };
      if (!alreadyBlocked && !process.env.VITEST) {
        console.info('[EmailService] SMTP authentication paused for 10m:', msg);
      }
    } else if (!process.env.VITEST) {
      console.warn('[EmailService] SMTP delivery deferred to retry queue:', msg);
    }
    return { sent: false, reason: msg };
  }
}

async function persistFailedDispatch(
  recipients: string[],
  options: {
    subject: string;
    text: string;
    html?: string;
    attachments?: EmailAttachmentInput[];
    category?: EmailQueueCategory;
  },
  reason: string
): Promise<string | undefined> {
  if (recipients.length === 0) return undefined;
  if (process.env.VITEST) return undefined;
  try {
    let handler = registeredFailureHandler;
    if (!handler) {
      await import('./emailQueueService.ts');
      handler = registeredFailureHandler;
    }
    if (!handler) return undefined;
    const queued = await handler(
      {
        to: recipients,
        subject: options.subject,
        text: options.text,
        html: options.html,
        attachments: options.attachments,
        category: options.category || 'general',
      },
      reason
    );
    return queued.id;
  } catch (err) {
    console.warn('[EmailService] Failed to enqueue failed email for retry:', err);
    return undefined;
  }
}

export async function sendEmail(options: {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: EmailAttachmentInput[];
  category?: EmailQueueCategory;
  skipQueue?: boolean;
  bypassAuthCooldown?: boolean;
}): Promise<EmailSendResult> {
  const recipients = (Array.isArray(options.to) ? options.to : [options.to])
    .map((e) => e.trim())
    .filter(Boolean);

  const res = await deliverEmailDirect(options);
  if (!res.sent && recipients.length > 0 && !options.skipQueue) {
    const queuedId = await persistFailedDispatch(
      recipients,
      options,
      res.reason || 'SMTP delivery failed'
    );
    if (queuedId) {
      return { ...res, queuedId };
    }
  }
  return res;
}

export function buildTransactionSummaryEmailPayload(
  input: TransactionEmailSummaryInput,
  templateOverrides?: EmailTemplateCollection
): {
  subject: string;
  text: string;
  html: string;
} {
  const ts = input.timestampIso || new Date().toISOString();
  const amountFormatted = formatMoneyText(input.amount, input.currency);
  const resolved = resolveEmailTemplate(
    'transactionSummary',
    templateOverrides || input.templateOverrides
  );
  const rendered = interpolateEmailTemplate(resolved, {
    recipientName: input.recipientName,
    fundName: input.fundName,
    eventTitle: input.eventTitle,
    transactionType: input.transactionType,
    referenceId: input.referenceId,
    amount: amountFormatted,
    statusLabel: input.statusLabel,
    summaryText: input.summaryText,
  });

  const subject =
    rendered.subject || `${EMAIL_BRAND_TAG} — ${input.eventTitle} — ${amountFormatted} (${input.referenceId})`;
  const headerTop = rendered.headerColor;
  const headerBottom = darkenHexColor(headerTop);

  const detailLines = [
    `Transaction Type: ${input.transactionType}`,
    `Reference ID: ${input.referenceId}`,
    `Amount: ${amountFormatted}`,
    `Status: ${input.statusLabel}`,
    `Timestamp (UTC): ${ts}`,
    ...(input.details || []).map((d) => `${d.label}: ${d.value}`),
  ];

  const text = [
    rendered.greeting,
    '',
    `${input.eventTitle}`,
    rendered.introBody,
    '',
    'Transaction Receipt Summary:',
    ...detailLines.map((l) => `- ${l}`),
    ...(rendered.footerNote ? ['', rendered.footerNote] : []),
    '',
    `Cooperative Fund: ${input.fundName}`,
  ].join('\n');

  const rowsHtml = [
    { label: 'Transaction Type', value: input.transactionType },
    { label: 'Reference ID', value: input.referenceId },
    { label: 'Amount', value: amountFormatted },
    { label: 'Status', value: input.statusLabel },
    ...(input.details || []),
    { label: 'Timestamp (UTC)', value: ts },
  ]
    .map(
      (row) => `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;">${escapeHtml(row.label)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:12px;font-weight:600;text-align:right;font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;">${escapeHtml(row.value)}</td>
      </tr>`
    )
    .join('');

  const html = `
  <div style="font-family:'Manrope','Anek Bangla';max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,${headerTop},${headerBottom});padding:20px 24px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">${escapeHtml(input.fundName)}</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:700;">${escapeHtml(input.eventTitle)}</h2>
    </div>
    <div style="padding:22px 24px;color:#334155;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;font-weight:600;color:#0f172a;">${escapeHtmlWithBreaks(rendered.greeting)}</p>
      <p style="margin:0 0 18px;text-align:justify;">${escapeHtmlWithBreaks(rendered.introBody)}</p>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;background:#f8fafc;">
        ${rowsHtml}
      </table>
      ${
        rendered.footerNote
          ? `<p style="margin:18px 0 0;font-size:12px;color:#64748b;text-align:justify;">${escapeHtmlWithBreaks(rendered.footerNote)}</p>`
          : ''
      }
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendTransactionSummaryEmail(
  input: TransactionEmailSummaryInput,
  templateOverrides?: EmailTemplateCollection
): Promise<EmailSendResult> {
  const payload = buildTransactionSummaryEmailPayload(input, templateOverrides);
  return sendEmail({
    to: input.to,
    subject: payload.subject,
    text: payload.text,
    html: payload.html,
    category: 'transaction',
  });
}

export function buildTempPasswordEmailPayload(options: {
  memberName: string;
  memberCode: string;
  tempPassword: string;
  adminName: string;
  fundName: string;
  templateOverrides?: EmailTemplateCollection;
}): { subject: string; text: string; html: string } {
  const resolved = resolveEmailTemplate('tempPassword', options.templateOverrides);
  const rendered = interpolateEmailTemplate(resolved, {
    memberName: options.memberName,
    memberCode: options.memberCode,
    tempPassword: options.tempPassword,
    adminName: options.adminName,
    fundName: options.fundName,
  });

  const subject = rendered.subject || `${EMAIL_BRAND_TAG} — Temporary Password Reset (${options.memberCode})`;
  const headerTop = rendered.headerColor;
  const headerBottom = darkenHexColor(headerTop);

  const text = [
    rendered.greeting,
    '',
    rendered.introBody,
    '',
    `Member Code: ${options.memberCode}`,
    `Temporary Password: ${options.tempPassword}`,
    ...(rendered.footerNote ? ['', rendered.footerNote] : []),
  ].join('\n');

  const html = `
  <div style="font-family:'Manrope','Anek Bangla';max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,${headerTop},${headerBottom});padding:20px 24px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">${escapeHtml(options.fundName)}</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:700;">Temporary Password Issued</h2>
    </div>
    <div style="padding:22px 24px;color:#334155;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;font-weight:600;color:#0f172a;">${escapeHtmlWithBreaks(rendered.greeting)}</p>
      <p style="margin:0 0 16px;text-align:justify;">${escapeHtmlWithBreaks(rendered.introBody)}</p>
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:14px 16px;margin-bottom:16px;">
        <div style="font-size:11px;color:#166534;text-transform:uppercase;letter-spacing:0.05em;">Temporary Password</div>
        <div style="font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;font-size:18px;font-weight:700;color:#064e3b;margin-top:4px;letter-spacing:0.05em;">${escapeHtml(options.tempPassword)}</div>
      </div>
      ${
        rendered.footerNote
          ? `<p style="margin:0;font-size:13px;color:#475569;text-align:justify;">${escapeHtmlWithBreaks(rendered.footerNote)}</p>`
          : ''
      }
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendTempPasswordEmail(options: {
  to: string;
  memberName: string;
  memberCode: string;
  tempPassword: string;
  adminName: string;
  fundName: string;
  templateOverrides?: EmailTemplateCollection;
}): Promise<EmailSendResult> {
  const payload = buildTempPasswordEmailPayload(options);
  return sendEmail({
    to: options.to,
    ...payload,
    category: 'password_reset',
    skipQueue: true,
  });
}

export function buildPasswordResetAdminAlertEmailPayload(options: {
  memberName: string;
  memberCode: string;
  memberEmail: string;
  reason?: string;
  fundName: string;
  templateOverrides?: EmailTemplateCollection;
}): { subject: string; text: string; html: string } {
  const resolved = resolveEmailTemplate('passwordResetAdminAlert', options.templateOverrides);
  const rendered = interpolateEmailTemplate(resolved, {
    memberName: options.memberName,
    memberCode: options.memberCode,
    memberEmail: options.memberEmail,
    reason: options.reason || '',
    fundName: options.fundName,
  });

  const subject =
    rendered.subject || `${EMAIL_BRAND_TAG} — Password Reset Request: ${options.memberName} (${options.memberCode})`;
  const headerTop = rendered.headerColor;
  const headerBottom = darkenHexColor(headerTop);

  const text = [
    rendered.greeting,
    '',
    rendered.introBody,
    options.reason ? `Reason provided: ${options.reason}` : '',
    rendered.footerNote,
  ]
    .filter(Boolean)
    .join('\n');

  const html = `
  <div style="font-family:'Manrope','Anek Bangla';max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,${headerTop},${headerBottom});padding:18px 24px;color:#ffffff;">
      <div style="font-size:11px;opacity:0.9;">${escapeHtml(options.fundName)}</div>
      <h2 style="margin:4px 0 0;font-size:17px;">Password Reset Request Received</h2>
    </div>
    <div style="padding:20px 24px;color:#334155;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 10px;font-weight:600;color:#0f172a;">${escapeHtmlWithBreaks(rendered.greeting)}</p>
      <p style="margin:0 0 14px;text-align:justify;">${escapeHtmlWithBreaks(rendered.introBody)}</p>
      ${
        options.reason
          ? `<p style="background:#f8fafc;border-left:3px solid ${headerTop};padding:10px 12px;font-size:13px;margin:0 0 14px;">Note: ${escapeHtml(options.reason)}</p>`
          : ''
      }
      ${
        rendered.footerNote
          ? `<p style="margin:0;font-size:13px;color:#475569;text-align:justify;">${escapeHtmlWithBreaks(rendered.footerNote)}</p>`
          : ''
      }
    </div>
  </div>`;

  return { subject, text, html };
}

export function buildPasswordResetOtpEmailPayload(options: {
  memberName: string;
  memberCode: string;
  otp: string;
  expiresMinutes: number;
  fundName: string;
}): { subject: string; text: string; html: string } {
  const safeFundName = options.fundName || 'Jiran Housing Fund';
  const subject = `${EMAIL_BRAND_TAG} — Password Reset OTP: ${options.otp}`;
  const headerTop = '#047857';
  const headerBottom = darkenHexColor(headerTop);

  const text = [
    `Assalamu Alaikum ${options.memberName},`,
    '',
    `We received a request to reset the password for your account (${options.memberCode}).`,
    `Your 6-digit verification code (OTP) is: ${options.otp}`,
    '',
    `This code expires in ${options.expiresMinutes} minutes and can only be used once.`,
    'If you did not request a password reset, you can safely ignore this email — your password will remain unchanged.',
    '',
    'Never share this OTP with anyone, including administrators.',
    '',
    `${safeFundName}`,
  ].join('\n');

  const html = `
  <div style="font-family:'Manrope','Anek Bangla',sans-serif;max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,${headerTop},${headerBottom});padding:20px 24px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">${escapeHtml(safeFundName)}</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:700;">Password Reset Verification Code (OTP)</h2>
    </div>
    <div style="padding:22px 24px;color:#334155;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;font-weight:600;color:#0f172a;">Assalamu Alaikum ${escapeHtml(options.memberName)},</p>
      <p style="margin:0 0 16px;">We received a request to reset the password for your approved account (<strong>${escapeHtml(options.memberCode)}</strong>). Use the one-time verification code below to set a new password immediately — no admin approval is required.</p>
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:16px 20px;margin-bottom:16px;text-align:center;">
        <div style="font-size:11px;color:#166534;text-transform:uppercase;letter-spacing:0.08em;font-weight:600;">6-Digit Verification Code</div>
        <div style="font-family:'Manrope','Anek Bangla',monospace;font-variant-numeric:tabular-nums;font-size:28px;font-weight:800;color:#064e3b;margin-top:6px;letter-spacing:0.22em;">${escapeHtml(options.otp)}</div>
        <div style="font-size:12px;color:#15803d;margin-top:8px;">Expires in ${options.expiresMinutes} minutes &bull; Single use only</div>
      </div>
      <p style="margin:0 0 10px;font-size:13px;color:#475569;">If you did not request this reset, you can safely ignore this email. Your existing password will remain unchanged.</p>
      <p style="margin:0;font-size:12px;color:#991b1b;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px 12px;"><strong>Security Notice:</strong> Never share this OTP code with anyone, including administrators.</p>
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendPasswordResetOtpEmail(options: {
  to: string;
  memberName: string;
  memberCode: string;
  otp: string;
  expiresMinutes: number;
  fundName: string;
}): Promise<EmailSendResult> {
  const payload = buildPasswordResetOtpEmailPayload(options);
  return sendEmail({
    to: options.to,
    ...payload,
    category: 'password_reset',
    skipQueue: true,
    bypassAuthCooldown: true,
  });
}

export function buildAdminDeleteMemberOtpEmailPayload(options: {
  adminName: string;
  targetName: string;
  targetMemberCode: string;
  targetEmail: string;
  otp: string;
  expiresMinutes: number;
  fundName: string;
}): { subject: string; text: string; html: string } {
  const safeFundName = stripCrlf(options.fundName || 'Jiran Housing Fund');
  const safeOtp = stripCrlf(options.otp);
  const subject = `${EMAIL_BRAND_TAG} — Admin Verification OTP to Remove Account: ${safeOtp}`;
  const headerTop = '#b91c1c';
  const headerBottom = darkenHexColor(headerTop);

  const text = [
    `Assalamu Alaikum ${options.adminName},`,
    '',
    'A request was made from your administrator account to permanently remove the following user:',
    `- Name: ${options.targetName}`,
    `- Member Code: ${options.targetMemberCode || 'N/A'}`,
    `- Email: ${options.targetEmail}`,
    '',
    `Your 6-digit verification code (OTP) is: ${safeOtp}`,
    '',
    `This code expires in ${options.expiresMinutes} minutes and can only be used once to remove this specific user.`,
    'If you did NOT initiate this removal, ignore this email immediately and change your admin password.',
    '',
    'Never share this OTP with anyone.',
    '',
    `${safeFundName}`,
  ].join('\n');

  const html = `
  <div style="font-family:'Manrope','Anek Bangla',sans-serif;max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,${headerTop},${headerBottom});padding:20px 24px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">${escapeHtml(safeFundName)}</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:700;">Account Removal Verification (OTP)</h2>
    </div>
    <div style="padding:22px 24px;color:#334155;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;font-weight:600;color:#0f172a;">Assalamu Alaikum ${escapeHtml(options.adminName)},</p>
      <p style="margin:0 0 14px;">Please confirm your identity before permanently removing this user account:</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px 16px;margin-bottom:16px;font-size:13px;">
        <div style="font-weight:700;color:#0f172a;">${escapeHtml(options.targetName)}${options.targetMemberCode ? ` (${escapeHtml(options.targetMemberCode)})` : ''}</div>
        <div style="color:#475569;margin-top:2px;">${escapeHtml(options.targetEmail)}</div>
      </div>
      <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:16px 20px;margin-bottom:16px;text-align:center;">
        <div style="font-size:11px;color:#991b1b;text-transform:uppercase;letter-spacing:0.08em;font-weight:600;">6-Digit Verification Code</div>
        <div style="font-family:'Manrope','Anek Bangla',monospace;font-variant-numeric:tabular-nums;font-size:28px;font-weight:800;color:#7f1d1d;margin-top:6px;letter-spacing:0.22em;">${escapeHtml(safeOtp)}</div>
        <div style="font-size:12px;color:#b91c1c;margin-top:8px;">Expires in ${options.expiresMinutes} minutes &bull; Single use for this account only</div>
      </div>
      <p style="margin:0;font-size:12px;color:#991b1b;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px 12px;"><strong>Security Warning:</strong> Never share this OTP with anyone. If you did not request this action, secure your administrator account immediately.</p>
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendAdminDeleteMemberOtpEmail(options: {
  to: string;
  adminName: string;
  targetName: string;
  targetMemberCode: string;
  targetEmail: string;
  otp: string;
  expiresMinutes: number;
  fundName: string;
}): Promise<EmailSendResult> {
  const payload = buildAdminDeleteMemberOtpEmailPayload(options);
  return sendEmail({
    to: options.to,
    ...payload,
    category: 'general',
    skipQueue: true,
    bypassAuthCooldown: true,
  });
}

export async function sendPasswordResetAdminAlertEmail(options: {
  adminEmails: string[];
  memberName: string;
  memberCode: string;
  memberEmail: string;
  reason?: string;
  fundName: string;
  templateOverrides?: EmailTemplateCollection;
}): Promise<EmailSendResult> {
  if (options.adminEmails.length === 0) {
    return { sent: false, reason: 'NO_ADMIN_EMAILS' };
  }
  const payload = buildPasswordResetAdminAlertEmailPayload(options);
  return sendEmail({ to: options.adminEmails, ...payload, category: 'password_reset' });
}

export function buildMonthlyPdfSummaryEmailPayload(options: {
  recipientName: string;
  monthKey: string;
  fundName: string;
  currency: string;
  jiranHeight: number;
  currentBalance: number;
  monthlyCollected: number;
  activeQardHasanTotal: number;
  templateOverrides?: EmailTemplateCollection;
}): { subject: string; text: string; html: string } {
  const jiranHeightText = formatMoneyText(options.jiranHeight, options.currency);
  const currentBalanceText = formatMoneyText(options.currentBalance, options.currency);
  const activeQardHasanTotalText = formatMoneyText(options.activeQardHasanTotal, options.currency);
  const monthlyCollectedText = formatMoneyText(options.monthlyCollected, options.currency);

  const resolved = resolveEmailTemplate('monthlyPdfSummary', options.templateOverrides);
  const rendered = interpolateEmailTemplate(resolved, {
    recipientName: options.recipientName,
    monthKey: options.monthKey,
    fundName: options.fundName,
    currency: options.currency,
    jiranHeight: jiranHeightText,
    currentBalance: currentBalanceText,
    monthlyCollected: monthlyCollectedText,
    activeQardHasanTotal: activeQardHasanTotalText,
  });

  const subject = rendered.subject || `${EMAIL_BRAND_TAG} — Monthly Fund Summary PDF — ${options.monthKey}`;
  const headerTop = rendered.headerColor;
  const headerBottom = darkenHexColor(headerTop);

  const text = [
    rendered.greeting,
    '',
    rendered.introBody,
    '',
    `Key Treasury Figures (${options.currency}):`,
    `- Total Fund Raised: ${jiranHeightText}`,
    `- Current Treasury Balance: ${currentBalanceText}`,
    `- Active Qard Hasan Principal: ${activeQardHasanTotalText}`,
    `- Savings Collected (${options.monthKey}): ${monthlyCollectedText}`,
    ...(rendered.footerNote ? ['', rendered.footerNote] : []),
    '',
    `${options.fundName}`,
  ].join('\n');

  const html = `
  <div style="font-family:'Manrope','Anek Bangla';max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,${headerTop},${headerBottom});padding:20px 24px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">${escapeHtml(options.fundName)}</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:700;">Monthly Fund Summary · ${escapeHtml(options.monthKey)}</h2>
    </div>
    <div style="padding:22px 24px;color:#334155;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;font-weight:600;color:#0f172a;">${escapeHtmlWithBreaks(rendered.greeting)}</p>
      <p style="margin:0 0 16px;text-align:justify;">${escapeHtmlWithBreaks(rendered.introBody)}</p>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;background:#f8fafc;">
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">Total Fund Raised</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:700;text-align:right;font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;">${escapeHtml(jiranHeightText)}</td></tr>
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">Current Available Balance</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:700;text-align:right;font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;">${escapeHtml(currentBalanceText)}</td></tr>
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">Active Qard Hasan Total</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:700;text-align:right;font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;">${escapeHtml(activeQardHasanTotalText)}</td></tr>
        <tr><td style="padding:8px 12px;font-size:12px;color:#475569;">Month Collected (${escapeHtml(options.monthKey)})</td><td style="padding:8px 12px;font-size:12px;font-weight:700;text-align:right;font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;">${escapeHtml(monthlyCollectedText)}</td></tr>
      </table>
      ${
        rendered.footerNote
          ? `<p style="margin:16px 0 0;font-size:12px;color:#64748b;text-align:justify;">${escapeHtmlWithBreaks(rendered.footerNote)}</p>`
          : ''
      }
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendMonthlyPdfSummaryEmail(options: {
  recipients: Array<{ email: string; name: string }>;
  monthKey: string;
  fundName: string;
  currency: string;
  jiranHeight: number;
  currentBalance: number;
  monthlyCollected: number;
  activeQardHasanTotal: number;
  pdfBuffer: Buffer;
  templateOverrides?: EmailTemplateCollection;
}): Promise<{
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  errors: string[];
}> {
  if (options.recipients.length === 0) {
    return { totalRecipients: 0, sentCount: 0, failedCount: 0, errors: [] };
  }

  const filename = `jiran-monthly-summary-${options.monthKey}.pdf`;

  let sentCount = 0;
  let failedCount = 0;
  const errors: string[] = [];

  for (let idx = 0; idx < options.recipients.length; idx += 1) {
    const recipient = options.recipients[idx];
    const payload = buildMonthlyPdfSummaryEmailPayload({
      recipientName: recipient.name,
      monthKey: options.monthKey,
      fundName: options.fundName,
      currency: options.currency,
      jiranHeight: options.jiranHeight,
      currentBalance: options.currentBalance,
      monthlyCollected: options.monthlyCollected,
      activeQardHasanTotal: options.activeQardHasanTotal,
      templateOverrides: options.templateOverrides,
    });

    const attachments: EmailAttachmentInput[] = [
      {
        filename,
        content: options.pdfBuffer,
        contentType: 'application/pdf',
      },
    ];

    const res = await sendEmail({
      to: recipient.email,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
      attachments,
      category: 'monthly_pdf',
    });

    if (res.sent) {
      sentCount += 1;
    } else {
      failedCount += 1;
      if (res.reason && !errors.includes(res.reason)) {
        errors.push(res.reason);
      }
      const fatalSmtpError = isFatalSmtpError(res.reason);
      if (fatalSmtpError) {
        // Persist any remaining recipients into the retry queue without hanging on broken SMTP
        for (let j = idx + 1; j < options.recipients.length; j += 1) {
          const remaining = options.recipients[j];
          const remainingPayload = buildMonthlyPdfSummaryEmailPayload({
            recipientName: remaining.name,
            monthKey: options.monthKey,
            fundName: options.fundName,
            currency: options.currency,
            jiranHeight: options.jiranHeight,
            currentBalance: options.currentBalance,
            monthlyCollected: options.monthlyCollected,
            activeQardHasanTotal: options.activeQardHasanTotal,
            templateOverrides: options.templateOverrides,
          });
          await persistFailedDispatch(
            [remaining.email.trim()].filter(Boolean),
            {
              subject: remainingPayload.subject,
              text: remainingPayload.text,
              html: remainingPayload.html,
              attachments,
              category: 'monthly_pdf',
            },
            res.reason || 'SMTP delivery failed'
          );
        }
        failedCount = options.recipients.length - sentCount;
        break;
      }
    }
  }

  return {
    totalRecipients: options.recipients.length,
    sentCount,
    failedCount,
    errors,
  };
}

export function buildRegistrationPendingAdminEmailPayload(options: {
  applicantName: string;
  applicantCode: string;
  applicantEmail: string;
  mobile: string;
  referenceMemberName: string;
  fundName: string;
  templateOverrides?: EmailTemplateCollection;
}): { subject: string; text: string; html: string } {
  const resolved = resolveEmailTemplate('registrationPendingAdmin', options.templateOverrides);
  const rendered = interpolateEmailTemplate(resolved, {
    applicantName: options.applicantName,
    applicantCode: options.applicantCode,
    applicantEmail: options.applicantEmail,
    mobile: options.mobile,
    referenceMemberName: options.referenceMemberName,
    fundName: options.fundName,
  });

  const subject =
    rendered.subject ||
    `${EMAIL_BRAND_TAG} — New Member Signup Request: ${options.applicantName} (${options.applicantCode})`;
  const headerTop = rendered.headerColor;
  const headerBottom = darkenHexColor(headerTop);

  const text = [
    rendered.greeting,
    '',
    rendered.introBody,
    '',
    `Applicant: ${options.applicantName} (${options.applicantCode})`,
    `Email: ${options.applicantEmail}`,
    `Mobile: ${options.mobile}`,
    `Reference Member: ${options.referenceMemberName}`,
    ...(rendered.footerNote ? ['', rendered.footerNote] : []),
  ].join('\n');

  const html = `
  <div style="font-family:'Manrope','Anek Bangla';max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,${headerTop},${headerBottom});padding:18px 24px;color:#ffffff;">
      <div style="font-size:11px;opacity:0.9;">${escapeHtml(options.fundName)}</div>
      <h2 style="margin:4px 0 0;font-size:17px;">New Registration Pending Approval</h2>
    </div>
    <div style="padding:20px 24px;color:#334155;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 10px;font-weight:600;color:#0f172a;">${escapeHtmlWithBreaks(rendered.greeting)}</p>
      <p style="margin:0 0 14px;text-align:justify;">${escapeHtmlWithBreaks(rendered.introBody)}</p>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;background:#f8fafc;margin-bottom:14px;">
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">Email</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:600;text-align:right;">${escapeHtml(options.applicantEmail)}</td></tr>
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">Mobile</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:600;text-align:right;font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;">${escapeHtml(options.mobile)}</td></tr>
        <tr><td style="padding:8px 12px;font-size:12px;color:#475569;">Reference</td><td style="padding:8px 12px;font-size:12px;font-weight:600;text-align:right;">${escapeHtml(options.referenceMemberName)}</td></tr>
      </table>
      ${
        rendered.footerNote
          ? `<p style="margin:0;font-size:13px;color:#475569;text-align:justify;">${escapeHtmlWithBreaks(rendered.footerNote)}</p>`
          : ''
      }
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendRegistrationPendingAdminEmail(options: {
  adminEmails: string[];
  applicantName: string;
  applicantCode: string;
  applicantEmail: string;
  mobile: string;
  referenceMemberName: string;
  fundName: string;
  templateOverrides?: EmailTemplateCollection;
}): Promise<EmailSendResult> {
  if (options.adminEmails.length === 0) {
    return { sent: false, reason: 'NO_ADMIN_EMAILS' };
  }
  const payload = buildRegistrationPendingAdminEmailPayload(options);
  return sendEmail({ to: options.adminEmails, ...payload, category: 'registration' });
}

export function buildRegistrationApprovedEmailPayload(options: {
  memberName: string;
  memberCode: string;
  adminName: string;
  fundName: string;
  templateOverrides?: EmailTemplateCollection;
}): { subject: string; text: string; html: string } {
  const resolved = resolveEmailTemplate('registrationApproved', options.templateOverrides);
  const rendered = interpolateEmailTemplate(resolved, {
    memberName: options.memberName,
    memberCode: options.memberCode,
    adminName: options.adminName,
    fundName: options.fundName,
  });

  const subject = rendered.subject || `${EMAIL_BRAND_TAG} — Membership Approved — Welcome (${options.memberCode})`;
  const headerTop = rendered.headerColor;
  const headerBottom = darkenHexColor(headerTop);

  const text = [
    rendered.greeting,
    '',
    rendered.introBody,
    `Member Code: ${options.memberCode}`,
    ...(rendered.footerNote ? ['', rendered.footerNote] : []),
  ].join('\n');

  const html = `
  <div style="font-family:'Manrope','Anek Bangla';max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,${headerTop},${headerBottom});padding:20px 24px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">${escapeHtml(options.fundName)}</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:700;">Membership Approved — Welcome</h2>
    </div>
    <div style="padding:22px 24px;color:#334155;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;font-weight:600;color:#0f172a;">${escapeHtmlWithBreaks(rendered.greeting)}</p>
      <p style="margin:0 0 14px;text-align:justify;">${escapeHtmlWithBreaks(rendered.introBody)}</p>
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:12px 16px;margin-bottom:14px;">
        <div style="font-size:11px;color:#166534;text-transform:uppercase;letter-spacing:0.05em;">Assigned Member Code</div>
        <div style="font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;font-size:18px;font-weight:700;color:#064e3b;margin-top:4px;">${escapeHtml(options.memberCode)}</div>
      </div>
      ${
        rendered.footerNote
          ? `<p style="margin:0;font-size:13px;color:#475569;text-align:justify;">${escapeHtmlWithBreaks(rendered.footerNote)}</p>`
          : ''
      }
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendRegistrationApprovedEmail(options: {
  to: string;
  memberName: string;
  memberCode: string;
  adminName: string;
  fundName: string;
  templateOverrides?: EmailTemplateCollection;
}): Promise<EmailSendResult> {
  const payload = buildRegistrationApprovedEmailPayload(options);
  return sendEmail({ to: options.to, ...payload, category: 'registration' });
}

export function buildMemberActivationCodesEmailPayload(options: {
  memberName: string;
  memberCode: string;
  otp: string;
  adminName: string;
  fundName: string;
  templateOverrides?: EmailTemplateCollection;
}): { subject: string; text: string; html: string } {
  const resolved = resolveEmailTemplate('registrationApproved', options.templateOverrides);
  const headerTop = resolved.headerColor || '#059669';
  const headerBottom = darkenHexColor(headerTop);
  const subject = `${EMAIL_BRAND_TAG} — Membership Approved — Member ID (${options.memberCode}) & Activation OTP`;

  const text = [
    `Assalamu Alaikum ${options.memberName},`,
    '',
    `Your cooperative membership application for ${options.fundName} has been reviewed and approved by administrator ${options.adminName}.`,
    '',
    'To complete your final membership agreement and activate your account, please sign in with your registered email and password and enter BOTH codes below:',
    `- Official Member ID: ${options.memberCode}`,
    `- 6-Digit Activation OTP: ${options.otp}`,
    '',
    'Important: Submitting your Member ID and 6-digit Activation OTP during login serves as your final confirmation and agreement to join Jiran Housing Fund.',
    'This 6-digit OTP is uniquely generated for your account and cannot be used for any other member.',
    '',
    'If you have any trouble activating your account, please contact a Jiran administrator by phone.',
    '',
    `Cooperative Fund: ${options.fundName}`,
  ].join('\n');

  const html = `
  <div style="font-family:'Manrope','Anek Bangla';max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,${headerTop},${headerBottom});padding:20px 24px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">${escapeHtml(options.fundName)}</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:700;">Membership Approved — Activation Required</h2>
    </div>
    <div style="padding:22px 24px;color:#334155;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;font-weight:600;color:#0f172a;">Assalamu Alaikum ${escapeHtml(options.memberName)},</p>
      <p style="margin:0 0 16px;text-align:justify;">
        Your membership application for <strong>${escapeHtml(options.fundName)}</strong> has been reviewed and approved by administrator <strong>${escapeHtml(options.adminName)}</strong>.
        Sign in to your account and submit both activation codes below to confirm your final agreement and activate your membership.
      </p>
      <table style="width:100%;border-collapse:separate;border-spacing:0 10px;margin-bottom:14px;">
        <tr>
          <td style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:12px 16px;">
            <div style="font-size:11px;color:#166534;text-transform:uppercase;letter-spacing:0.05em;">Official Member ID</div>
            <div style="font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;font-size:20px;font-weight:700;color:#064e3b;margin-top:4px;letter-spacing:0.04em;">${escapeHtml(options.memberCode)}</div>
          </td>
        </tr>
        <tr>
          <td style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:12px 16px;">
            <div style="font-size:11px;color:#1e40af;text-transform:uppercase;letter-spacing:0.05em;">Unique 6-Digit Activation OTP</div>
            <div style="font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;font-size:24px;font-weight:700;color:#1e3a8a;margin-top:4px;letter-spacing:0.22em;">${escapeHtml(options.otp)}</div>
          </td>
        </tr>
      </table>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;margin-bottom:14px;font-size:13px;color:#334155;">
        <div style="font-weight:600;color:#0f172a;margin-bottom:6px;">How to Activate Your Account:</div>
        <ol style="margin:0;padding-left:18px;">
          <li style="margin-bottom:4px;">Go to the Jiran Member Login page and enter your registered email and password.</li>
          <li style="margin-bottom:4px;">When prompted, enter your <strong>Member ID</strong> and <strong>6-Digit Activation OTP</strong>.</li>
          <li>Confirm the final membership agreement to immediately unlock your Jiran portal.</li>
        </ol>
      </div>
      <p style="margin:0;font-size:12px;color:#64748b;text-align:justify;">
        Keep these codes confidential. This 6-digit OTP is uniquely issued for your account and cannot be reused. If you need assistance, contact a Jiran administrator by phone.
      </p>
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendMemberActivationCodesEmail(options: {
  to: string;
  memberName: string;
  memberCode: string;
  otp: string;
  adminName: string;
  fundName: string;
  templateOverrides?: EmailTemplateCollection;
}): Promise<EmailSendResult> {
  const payload = buildMemberActivationCodesEmailPayload(options);
  return sendEmail({ to: options.to, ...payload, category: 'registration' });
}

export function buildMembershipActivatedConfirmationEmailPayload(options: {
  memberName: string;
  memberCode: string;
  adminName: string;
  fundName: string;
  activatedAtIso: string;
  templateOverrides?: EmailTemplateCollection;
}): { subject: string; text: string; html: string } {
  const resolved = resolveEmailTemplate('registrationApproved', options.templateOverrides);
  const rendered = interpolateEmailTemplate(resolved, {
    memberName: options.memberName,
    memberCode: options.memberCode,
    adminName: options.adminName,
    fundName: options.fundName,
  });

  const subject = `${EMAIL_BRAND_TAG} — Membership Confirmed & Activated — Welcome (${options.memberCode})`;
  const headerTop = rendered.headerColor;
  const headerBottom = darkenHexColor(headerTop);

  const text = [
    rendered.greeting,
    '',
    `Congratulations! Your Member ID (${options.memberCode}) and 6-digit Activation OTP have been verified, and your final membership agreement to join ${options.fundName} has been officially confirmed.`,
    '',
    'Official Membership Confirmation Summary:',
    `- Member Name: ${options.memberName}`,
    `- Official Member ID: ${options.memberCode}`,
    `- Account Status: Active Cooperative Member`,
    `- Final Agreement: Confirmed via Member ID & 6-Digit OTP`,
    `- Activated At (UTC): ${options.activatedAtIso}`,
    ...(rendered.footerNote ? ['', rendered.footerNote] : []),
    '',
    `Cooperative Fund: ${options.fundName}`,
  ].join('\n');

  const html = `
  <div style="font-family:'Manrope','Anek Bangla';max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,${headerTop},${headerBottom});padding:20px 24px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">${escapeHtml(options.fundName)}</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:700;">Final Membership Confirmation — Welcome to Jiran</h2>
    </div>
    <div style="padding:22px 24px;color:#334155;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;font-weight:600;color:#0f172a;">${escapeHtmlWithBreaks(rendered.greeting)}</p>
      <p style="margin:0 0 16px;text-align:justify;">
        Your Member ID and 6-digit Activation OTP have been verified successfully, completing your final agreement to join <strong>${escapeHtml(options.fundName)}</strong>. Your account is now fully active.
      </p>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;background:#f8fafc;margin-bottom:16px;">
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">Member Name</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:600;text-align:right;color:#0f172a;">${escapeHtml(options.memberName)}</td></tr>
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">Official Member ID</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;font-weight:700;text-align:right;font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;color:#065f46;">${escapeHtml(options.memberCode)}</td></tr>
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">Membership Status</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:600;text-align:right;color:#059669;">Active &amp; Verified</td></tr>
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">Final Agreement</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:600;text-align:right;color:#0f172a;">Confirmed via OTP</td></tr>
        <tr><td style="padding:8px 12px;font-size:12px;color:#475569;">Activated At (UTC)</td><td style="padding:8px 12px;font-size:12px;font-weight:600;text-align:right;font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;color:#0f172a;">${escapeHtml(options.activatedAtIso)}</td></tr>
      </table>
      ${
        rendered.footerNote
          ? `<p style="margin:0;font-size:13px;color:#475569;text-align:justify;">${escapeHtmlWithBreaks(rendered.footerNote)}</p>`
          : ''
      }
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendMembershipActivatedConfirmationEmail(options: {
  to: string;
  memberName: string;
  memberCode: string;
  adminName: string;
  fundName: string;
  activatedAtIso: string;
  templateOverrides?: EmailTemplateCollection;
}): Promise<EmailSendResult> {
  const payload = buildMembershipActivatedConfirmationEmailPayload(options);
  return sendEmail({ to: options.to, ...payload, category: 'registration' });
}

export function buildEmailTemplatePreview(options: {
  key: EmailTemplateKey;
  templateOverrides?: EmailTemplateCollection;
  fundName?: string;
  currency?: string;
}): { subject: string; text: string; html: string } {
  const fundName = options.fundName?.trim() || 'Jiran Housing Fund';
  const currency = options.currency?.trim() || 'BDT';
  const sample = buildSampleTemplateVars(options.key, fundName, currency);

  switch (options.key) {
    case 'transactionSummary':
      return buildTransactionSummaryEmailPayload(
        {
          to: 'preview@jirancoop.org',
          recipientName: sample.recipientName,
          fundName,
          currency,
          eventTitle: sample.eventTitle,
          transactionType: sample.transactionType,
          referenceId: sample.referenceId,
          amount: 3000,
          statusLabel: sample.statusLabel,
          summaryText: sample.summaryText,
          details: [{ label: 'Billing Month', value: '2026-11' }],
          timestampIso: new Date().toISOString(),
        },
        options.templateOverrides
      );
    case 'registrationApproved':
      return buildRegistrationApprovedEmailPayload({
        memberName: sample.memberName,
        memberCode: sample.memberCode,
        adminName: sample.adminName,
        fundName,
        templateOverrides: options.templateOverrides,
      });
    case 'registrationPendingAdmin':
      return buildRegistrationPendingAdminEmailPayload({
        applicantName: sample.applicantName,
        applicantCode: sample.applicantCode,
        applicantEmail: sample.applicantEmail,
        mobile: sample.mobile,
        referenceMemberName: sample.referenceMemberName,
        fundName,
        templateOverrides: options.templateOverrides,
      });
    case 'tempPassword':
      return buildTempPasswordEmailPayload({
        memberName: sample.memberName,
        memberCode: sample.memberCode,
        tempPassword: sample.tempPassword,
        adminName: sample.adminName,
        fundName,
        templateOverrides: options.templateOverrides,
      });
    case 'passwordResetAdminAlert':
      return buildPasswordResetAdminAlertEmailPayload({
        memberName: sample.memberName,
        memberCode: sample.memberCode,
        memberEmail: sample.memberEmail,
        reason: sample.reason,
        fundName,
        templateOverrides: options.templateOverrides,
      });
    case 'monthlyPdfSummary':
      return buildMonthlyPdfSummaryEmailPayload({
        recipientName: sample.recipientName,
        monthKey: sample.monthKey,
        fundName,
        currency,
        jiranHeight: 485000,
        currentBalance: 390000,
        monthlyCollected: 65000,
        activeQardHasanTotal: 95000,
        templateOverrides: options.templateOverrides,
      });
  }
}

export function buildMemberCodeUpdatedEmailPayload(options: {
  memberName: string;
  previousMemberCode: string;
  newMemberCode: string;
  adminName: string;
  fundName: string;
}): { subject: string; text: string; html: string } {
  const safeFundName = options.fundName.trim() || 'Jiran Housing Fund';
  const subject = `${EMAIL_BRAND_TAG} — Member Account ID Updated: ${options.previousMemberCode} → ${options.newMemberCode}`;

  const text = [
    `Assalamu Alaikum ${options.memberName},`,
    '',
    `Administrator ${options.adminName} has updated your official Member Account ID in ${safeFundName}.`,
    '',
    `- Previous Member Account ID: ${options.previousMemberCode}`,
    `- New Member Account ID: ${options.newMemberCode}`,
    '',
    `Please use ${options.newMemberCode} for future cooperative portal verification, account records, and correspondence.`,
    '',
    `Cooperative Fund: ${safeFundName}`,
  ].join('\n');

  const html = `
  <div style="font-family:'Manrope','Anek Bangla';max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#059669,#065f46);padding:20px 24px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">${escapeHtml(safeFundName)}</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:700;">Member Account ID Updated</h2>
    </div>
    <div style="padding:22px 24px;color:#334155;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;font-weight:600;color:#0f172a;">Assalamu Alaikum ${escapeHtml(options.memberName)},</p>
      <p style="margin:0 0 16px;text-align:justify;">
        Administrator <strong>${escapeHtml(options.adminName)}</strong> has updated your official Member Account ID for <strong>${escapeHtml(safeFundName)}</strong>.
      </p>
      <table style="width:100%;border-collapse:separate;border-spacing:0 10px;margin-bottom:14px;">
        <tr>
          <td style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 16px;">
            <div style="font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;">Previous Member ID</div>
            <div style="font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;font-size:16px;font-weight:600;color:#475569;margin-top:4px;text-decoration:line-through;">${escapeHtml(options.previousMemberCode)}</div>
          </td>
        </tr>
        <tr>
          <td style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:12px 16px;">
            <div style="font-size:11px;color:#166534;text-transform:uppercase;letter-spacing:0.05em;">New Official Member ID</div>
            <div style="font-family:'Manrope','Anek Bangla';font-variant-numeric:tabular-nums;font-size:20px;font-weight:700;color:#064e3b;margin-top:4px;letter-spacing:0.04em;">${escapeHtml(options.newMemberCode)}</div>
          </td>
        </tr>
      </table>
      <p style="margin:0;font-size:13px;color:#475569;text-align:justify;">
        Please use your updated Member Account ID (<strong>${escapeHtml(options.newMemberCode)}</strong>) for future account verification, receipts, and cooperative records.
      </p>
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendMemberCodeUpdatedEmail(options: {
  to: string;
  memberName: string;
  previousMemberCode: string;
  newMemberCode: string;
  adminName: string;
  fundName: string;
}): Promise<EmailSendResult> {
  const payload = buildMemberCodeUpdatedEmailPayload(options);
  return sendEmail({ to: options.to, ...payload, category: 'general' });
}

