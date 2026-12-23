import type { Router } from 'express';
import {
  appendAuditLog,
  broadcastRealtimeEvent,
  buildAdminOnlyIdSets,
  buildContentDispositionHeader,
  buildGoogleSheetsBlueprint,
  buildMemberSummaries,
  computeSha256Hash,
  decryptSensitiveObject,
  encodeBase64Url,
  escapeCsvCell,
  extractGoogleBearerToken,
  extractGoogleSpreadsheetId,
  filterNotificationsForViewer,
  getDhakaCurrentYearMonth,
  hydrateSavingForViewer,
  isValidEmailSyntax,
  loadDatabaseState,
  normalizeSafeHttpUrl,
  normalizeUserRoles,
  redactAdminCodeForViewer,
  redactTextAdminCodes,
  requireAuth,
  requireGovernanceAccess,
  stripCrlf,
  updateDatabaseState,
  type AuthenticatedRequest,
  type UserRole,
} from './shared.ts';

export function registerIntegrationRoutes(apiRouter: Router): void {
// ---------------------------------------------------------------------------
// 8. Google Workspace Integration (Google Sheets Blueprint Auto-Sync & Gmail)
// ---------------------------------------------------------------------------

function escapeSheetTitleForA1(title: string): string {
  return title.replace(/'/g, "''");
}

function formatGoogleSheetsHttpError(status: number, errText: string, fallback: string): string {
  if (status === 401) {
    return 'Google authorization expired or is invalid. Please sign in with Google again.';
  }
  if (status === 403) {
    return 'Your connected Google account does not have permission for this Google Sheet. Make sure you own it or have Editor access and approved Google Sheets permission.';
  }
  if (status === 404) {
    return 'Google Sheet not found. Verify the Spreadsheet URL or ID and check that the file still exists.';
  }
  try {
    const parsed = JSON.parse(errText) as { error?: { message?: string } };
    if (parsed?.error?.message) {
      return `${fallback} (${status}): ${parsed.error.message}`;
    }
  } catch {
    // non-JSON response
  }
  return `${fallback} (${status}): ${errText.slice(0, 220)}`;
}

interface GoogleSheetTabMeta {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

interface GoogleSpreadsheetMetaResponse {
  spreadsheetId?: string;
  spreadsheetUrl?: string;
  properties?: { title?: string };
  sheets?: Array<{
    properties?: {
      sheetId?: number;
      title?: string;
      index?: number;
      gridProperties?: {
        rowCount?: number;
        columnCount?: number;
      };
    };
  }>;
}

function normalizeSheetTabs(meta: GoogleSpreadsheetMetaResponse): GoogleSheetTabMeta[] {
  return (meta.sheets || [])
    .slice()
    .sort((a, b) => (a.properties?.index ?? 0) - (b.properties?.index ?? 0))
    .map((s) => ({
      sheetId: Number(s.properties?.sheetId ?? 0),
      title: String(s.properties?.title || '').trim(),
      rowCount: Number(s.properties?.gridProperties?.rowCount ?? 0),
      columnCount: Number(s.properties?.gridProperties?.columnCount ?? 0),
    }))
    .filter((s) => Boolean(s.title));
}

apiRouter.get(
  '/workspace/blueprint',
  requireAuth,
  requireGovernanceAccess,
  async (req, res) => {
    try {
      const requestedMonth =
        typeof req.query?.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : undefined;
      const state = await loadDatabaseState();
      const tabs = buildGoogleSheetsBlueprint(state, requestedMonth);
      const resolvedMonth =
        requestedMonth || getDhakaCurrentYearMonth().monthKey;
      res.json({ tabs, config: state.fundConfig, month: resolvedMonth });
    } catch (err) {
      console.error('Blueprint error:', err);
      res.status(500).json({ error: 'Failed to generate spreadsheet blueprint.' });
    }
  }
);

apiRouter.post(
  '/workspace/sheets/inspect',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const googleToken = extractGoogleBearerToken(req);
      if (!googleToken) {
        res.status(401).json({
          error: 'Google Workspace OAuth access token required in Authorization Bearer header.',
        });
        return;
      }

      const rawTarget =
        typeof req.body?.spreadsheetIdOrUrl === 'string' ? req.body.spreadsheetIdOrUrl : '';
      const requestedSheetName =
        typeof req.body?.sheetName === 'string' ? req.body.sheetName.trim() : '';
      const maxRowsRaw = Number(req.body?.maxRows);
      const maxRows =
        Number.isFinite(maxRowsRaw) && maxRowsRaw >= 1 ? Math.min(50, Math.round(maxRowsRaw)) : 20;

      const state = await loadDatabaseState();
      const spreadsheetId = rawTarget
        ? extractGoogleSpreadsheetId(rawTarget)
        : state.fundConfig.googleSheetId || '';

      if (!spreadsheetId) {
        res.status(400).json({
          error:
            'Enter a valid Google Spreadsheet URL (docs.google.com/spreadsheets/d/...) or Spreadsheet ID.',
        });
        return;
      }

      const headers = {
        Authorization: `Bearer ${googleToken}`,
      };

      const metaRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title,index,gridProperties)`,
        { headers }
      );

      if (!metaRes.ok) {
        const errText = await metaRes.text();
        res.status(metaRes.status).json({
          error: formatGoogleSheetsHttpError(
            metaRes.status,
            errText,
            'Could not inspect Google Sheet'
          ),
        });
        return;
      }

      const meta = (await metaRes.json()) as GoogleSpreadsheetMetaResponse;
      const sheets = normalizeSheetTabs(meta);
      const title = meta.properties?.title || 'Untitled Google Sheet';
      const spreadsheetUrl =
        normalizeSafeHttpUrl(meta.spreadsheetUrl) ||
        `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;

      const selectedTab =
        (requestedSheetName && sheets.find((s) => s.title === requestedSheetName)?.title) ||
        sheets[0]?.title ||
        '';

      let previewRows: string[][] = [];
      if (selectedTab) {
        const range = `'${escapeSheetTitleForA1(selectedTab)}'!A1:P${maxRows}`;
        const valuesRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}/values/${encodeURIComponent(range)}`,
          { headers }
        );
        if (valuesRes.ok) {
          const valuesData = (await valuesRes.json()) as { values?: unknown[][] };
          previewRows = (valuesData.values || []).map((row) =>
            (row || []).map((cell) => (cell === undefined || cell === null ? '' : String(cell)))
          );
        }
      }

      res.json({
        spreadsheetId: meta.spreadsheetId || spreadsheetId,
        spreadsheetUrl,
        title,
        sheets,
        previewTab: selectedTab,
        previewRows,
      });
    } catch (err) {
      console.error('Google Sheets inspect error:', err);
      res.status(500).json({ error: 'Failed to inspect Google Sheet.' });
    }
  }
);

apiRouter.post(
  '/workspace/sheets/connect',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const googleToken = extractGoogleBearerToken(req);
      if (!googleToken) {
        res.status(401).json({
          error: 'Google Workspace OAuth access token required in Authorization Bearer header.',
        });
        return;
      }

      const rawTarget =
        typeof req.body?.spreadsheetIdOrUrl === 'string' ? req.body.spreadsheetIdOrUrl : '';
      const spreadsheetId = extractGoogleSpreadsheetId(rawTarget);
      if (!spreadsheetId) {
        res.status(400).json({
          error:
            'Enter a valid Google Spreadsheet URL (docs.google.com/spreadsheets/d/...) or Spreadsheet ID.',
        });
        return;
      }

      const headers = {
        Authorization: `Bearer ${googleToken}`,
      };
      const metaRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title,index,gridProperties)`,
        { headers }
      );

      if (!metaRes.ok) {
        const errText = await metaRes.text();
        res.status(metaRes.status).json({
          error: formatGoogleSheetsHttpError(
            metaRes.status,
            errText,
            'Could not connect Google Sheet'
          ),
        });
        return;
      }

      const meta = (await metaRes.json()) as GoogleSpreadsheetMetaResponse;
      const resolvedId = meta.spreadsheetId || spreadsheetId;
      const spreadsheetUrl =
        normalizeSafeHttpUrl(meta.spreadsheetUrl) ||
        `https://docs.google.com/spreadsheets/d/${encodeURIComponent(resolvedId)}/edit`;
      const title = meta.properties?.title || 'Connected Google Sheet';
      const sheets = normalizeSheetTabs(meta);
      const viewer = req.authUser!;
      const nowIso = new Date().toISOString();

      const nextState = await updateDatabaseState((draft) => {
        draft.fundConfig.googleSheetId = resolvedId;
        draft.fundConfig.googleSheetUrl = spreadsheetUrl;
        draft.fundConfig.googleSheetTitle = title;
        draft.fundConfig.updatedAt = nowIso;
        draft.fundConfig.updatedBy = viewer.name;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'GOOGLE_SHEET_LINKED',
          resourceType: 'workspace_sync',
          resourceId: resolvedId,
          summary: `${viewer.name} connected Google Sheet "${title}" (${resolvedId})`,
          payload: {
            spreadsheetId: resolvedId,
            spreadsheetUrl,
            title,
            tabs: sheets.map((s) => s.title),
          },
        });
        return draft;
      });

      broadcastRealtimeEvent('sheet:synced', { spreadsheetId: resolvedId, title });
      broadcastRealtimeEvent('audit:updated', {
        action: 'GOOGLE_SHEET_LINKED',
        resourceType: 'workspace_sync',
        resourceId: resolvedId,
      });

      res.json({
        spreadsheetId: resolvedId,
        spreadsheetUrl,
        title,
        sheets,
        config: nextState.fundConfig,
      });
    } catch (err) {
      console.error('Google Sheets connect error:', err);
      res.status(500).json({ error: 'Failed to connect Google Sheet.' });
    }
  }
);

apiRouter.post(
  '/workspace/sheets/disconnect',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const nowIso = new Date().toISOString();
      let previousSheetId = '';

      const nextState = await updateDatabaseState((draft) => {
        previousSheetId = draft.fundConfig.googleSheetId || '';
        draft.fundConfig.googleSheetId = undefined;
        draft.fundConfig.googleSheetUrl = undefined;
        draft.fundConfig.googleSheetTitle = undefined;
        draft.fundConfig.updatedAt = nowIso;
        draft.fundConfig.updatedBy = viewer.name;

        if (previousSheetId) {
          appendAuditLog(draft, {
            actor: viewer,
            action: 'GOOGLE_SHEET_UNLINKED',
            resourceType: 'workspace_sync',
            resourceId: previousSheetId,
            summary: `${viewer.name} unlinked Google Sheet (${previousSheetId}) from cooperative settings`,
            payload: { previousSheetId },
          });
        }
        return draft;
      });

      broadcastRealtimeEvent('sheet:synced', { spreadsheetId: null });
      if (previousSheetId) {
        broadcastRealtimeEvent('audit:updated', {
          action: 'GOOGLE_SHEET_UNLINKED',
          resourceType: 'workspace_sync',
          resourceId: previousSheetId,
        });
      }

      res.json({ ok: true, config: nextState.fundConfig });
    } catch (err) {
      console.error('Google Sheets disconnect error:', err);
      res.status(500).json({ error: 'Failed to unlink Google Sheet.' });
    }
  }
);

apiRouter.post(
  '/workspace/sheets/sync',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const googleToken = extractGoogleBearerToken(req);
      if (!googleToken) {
        res.status(401).json({
          error: 'Google Workspace OAuth access token required in Authorization Bearer header.',
        });
        return;
      }

      const viewer = req.authUser!;
      const createNew = Boolean(req.body?.createNew);
      const requestedAutoSync =
        typeof req.body?.autoSyncSheet === 'boolean' ? req.body.autoSyncSheet : undefined;
      const requestedMonth =
        typeof req.body?.month === 'string' && /^\d{4}-\d{2}$/.test(req.body.month)
          ? req.body.month
          : undefined;
      const requestedTargetRaw =
        typeof req.body?.spreadsheetIdOrUrl === 'string' ? req.body.spreadsheetIdOrUrl.trim() : '';
      const requestedTargetId = requestedTargetRaw
        ? extractGoogleSpreadsheetId(requestedTargetRaw)
        : '';
      if (requestedTargetRaw && !requestedTargetId) {
        res.status(400).json({
          error: 'Invalid Google Spreadsheet URL or ID provided for synchronization.',
        });
        return;
      }

      const state = await loadDatabaseState();
      const blueprint = buildGoogleSheetsBlueprint(state, requestedMonth);
      let spreadsheetId = createNew
        ? ''
        : requestedTargetId || state.fundConfig.googleSheetId || '';
      let spreadsheetUrl = state.fundConfig.googleSheetUrl || '';
      let spreadsheetTitle = state.fundConfig.googleSheetTitle || '';

      const headers = {
        Authorization: `Bearer ${googleToken}`,
        'Content-Type': 'application/json',
      };

      if (!spreadsheetId) {
        const defaultTitle = `${state.fundConfig.fundName} — Balance Sheet & Treasury`;
        const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            properties: {
              title: defaultTitle,
            },
            sheets: blueprint.map((b) => ({
              properties: { title: b.sheetName },
            })),
          }),
        });

        if (!createRes.ok) {
          const errText = await createRes.text();
          res.status(createRes.status).json({
            error: formatGoogleSheetsHttpError(
              createRes.status,
              errText,
              'Google Sheets create failed'
            ),
          });
          return;
        }

        const created = (await createRes.json()) as {
          spreadsheetId: string;
          spreadsheetUrl: string;
          properties?: { title?: string };
        };
        spreadsheetId = created.spreadsheetId;
        spreadsheetUrl = created.spreadsheetUrl;
        spreadsheetTitle = created.properties?.title || defaultTitle;
      } else {
        const metaRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties`,
          { headers }
        );

        if (!metaRes.ok) {
          const errText = await metaRes.text();
          res.status(metaRes.status).json({
            error: formatGoogleSheetsHttpError(
              metaRes.status,
              errText,
              'Could not access target Google Sheet'
            ),
          });
          return;
        }

        const meta = (await metaRes.json()) as GoogleSpreadsheetMetaResponse;
        spreadsheetUrl =
          normalizeSafeHttpUrl(meta.spreadsheetUrl) ||
          `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
        spreadsheetTitle = meta.properties?.title || spreadsheetTitle || 'Connected Google Sheet';

        const existingTitles = new Set(
          (meta.sheets || []).map((s) => s.properties?.title).filter(Boolean)
        );
        const missingSheets = blueprint.filter((b) => !existingTitles.has(b.sheetName));
        if (missingSheets.length > 0) {
          const addRes = await fetch(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                requests: missingSheets.map((b) => ({
                  addSheet: { properties: { title: b.sheetName } },
                })),
              }),
            }
          );
          if (!addRes.ok) {
            const errText = await addRes.text();
            res.status(addRes.status).json({
              error: formatGoogleSheetsHttpError(
                addRes.status,
                errText,
                'Failed creating tabs in Google Sheet'
              ),
            });
            return;
          }
        }
      }

      // Clear existing tab ranges first, then push fresh multi-tab values
      const clearRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ranges: blueprint.map((b) => `'${escapeSheetTitleForA1(b.sheetName)}'!A1:Z2000`),
          }),
        }
      );
      if (!clearRes.ok) {
        const errText = await clearRes.text();
        res.status(clearRes.status).json({
          error: formatGoogleSheetsHttpError(
            clearRes.status,
            errText,
            'Failed clearing Google Sheet tabs'
          ),
        });
        return;
      }

      const writeRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            valueInputOption: 'USER_ENTERED',
            data: blueprint.map((b) => ({
              range: `'${escapeSheetTitleForA1(b.sheetName)}'!A1`,
              values: b.rows,
            })),
          }),
        }
      );

      if (!writeRes.ok) {
        const errText = await writeRes.text();
        res.status(writeRes.status).json({
          error: formatGoogleSheetsHttpError(
            writeRes.status,
            errText,
            'Failed writing rows to Google Sheet'
          ),
        });
        return;
      }

      const lastSheetSyncAt = new Date().toISOString();
      const resolvedMonth =
        requestedMonth || getDhakaCurrentYearMonth().monthKey;
      const nextState = await updateDatabaseState((draft) => {
        draft.fundConfig.googleSheetId = spreadsheetId;
        draft.fundConfig.googleSheetUrl = spreadsheetUrl;
        if (spreadsheetTitle) {
          draft.fundConfig.googleSheetTitle = spreadsheetTitle;
        }
        draft.fundConfig.lastSheetSyncAt = lastSheetSyncAt;
        if (requestedAutoSync !== undefined) {
          draft.fundConfig.autoSyncSheet = requestedAutoSync;
        }
        draft.fundConfig.updatedAt = lastSheetSyncAt;
        draft.fundConfig.updatedBy = viewer.name;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'GOOGLE_SHEET_SYNCED',
          resourceType: 'workspace_sync',
          resourceId: spreadsheetId,
          summary: `${viewer.name} synchronized ${blueprint.length}-tab Balance Sheet & treasury ledger (${resolvedMonth}) to Google Sheets`,
          payload: {
            spreadsheetId,
            spreadsheetTitle,
            month: resolvedMonth,
            tabs: blueprint.map((b) => b.sheetName),
            lastSheetSyncAt,
          },
        });
        return draft;
      });

      broadcastRealtimeEvent('sheet:synced', {
        spreadsheetId,
        spreadsheetTitle,
        lastSheetSyncAt,
      });
      broadcastRealtimeEvent('audit:updated', {
        action: 'GOOGLE_SHEET_SYNCED',
        resourceType: 'workspace_sync',
        resourceId: spreadsheetId,
      });
      res.json({
        spreadsheetId,
        spreadsheetUrl,
        spreadsheetTitle,
        month: resolvedMonth,
        lastSheetSyncAt,
        autoSyncSheet: nextState.fundConfig.autoSyncSheet,
        syncedTabs: blueprint.length,
        config: nextState.fundConfig,
      });
    } catch (err) {
      console.error('Google Sheets sync error:', err);
      res.status(500).json({ error: 'Failed to sync blueprint to Google Sheets.' });
    }
  }
);

apiRouter.post(
  '/workspace/gmail/send',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const googleToken = extractGoogleBearerToken(req);
      if (!googleToken) {
        res.status(401).json({
          error: 'Google Workspace OAuth access token required in Authorization Bearer header.',
        });
        return;
      }

      const viewer = req.authUser!;
      const notificationIds = Array.isArray(req.body?.notificationIds)
        ? (req.body.notificationIds as string[])
        : null;

      const state = await loadDatabaseState();
      const visibleNotifications = filterNotificationsForViewer(state, viewer);
      const targets = visibleNotifications
        .filter((n) => {
          if (notificationIds && notificationIds.length > 0) {
            return notificationIds.includes(n.id);
          }
          return n.deliveryStatus === 'queued';
        })
        .slice(0, 15);

      if (targets.length === 0) {
        res.json({
          sentCount: 0,
          failedCount: 0,
          errors: [],
          notifications: visibleNotifications,
        });
        return;
      }

      const sentIds: string[] = [];
      const errors: string[] = [];

      for (const item of targets) {
        const safeRecipientEmail = stripCrlf(item.recipientEmail, 254).toLowerCase();
        if (!safeRecipientEmail || !isValidEmailSyntax(safeRecipientEmail) || /[<>]/.test(safeRecipientEmail)) {
          errors.push(`${safeRecipientEmail || item.id}: Invalid recipient email address.`);
          continue;
        }
        const safeRecipientName = stripCrlf(item.recipientName, 140).replace(/[<>"]/g, '');
        const safeSubject = stripCrlf(item.subject, 240) || 'Jiran Housing Fund Notification';
        const toHeader = safeRecipientName
          ? `To: "${safeRecipientName}" <${safeRecipientEmail}>`
          : `To: ${safeRecipientEmail}`;
        const rawMessage = [
          toHeader,
          `Subject: ${safeSubject}`,
          'MIME-Version: 1.0',
          'Content-Type: text/plain; charset="UTF-8"',
          '',
          item.body,
          '',
          `— ${stripCrlf(state.fundConfig.fundName, 140)} Automated Treasury Notification`,
        ].join('\r\n');

        const sendRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${googleToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            raw: encodeBase64Url(rawMessage),
          }),
        });

        if (sendRes.ok) {
          sentIds.push(item.id);
        } else {
          const text = await sendRes.text();
          errors.push(`${item.recipientEmail}: HTTP ${sendRes.status} ${text.slice(0, 100)}`);
        }
      }

      const sentAt = new Date().toISOString();
      const nextState = await updateDatabaseState((draft) => {
        draft.emailNotifications.forEach((n) => {
          if (sentIds.includes(n.id)) {
            n.deliveryChannel = 'gmail_api';
            n.deliveryStatus = 'sent_via_gmail';
            n.sentAt = sentAt;
          }
        });

        if (sentIds.length > 0) {
          appendAuditLog(draft, {
            actor: viewer,
            action: 'GMAIL_NOTIFICATIONS_DISPATCHED',
            resourceType: 'notification',
            resourceId: `${sentIds.length}-emails`,
            summary: `${viewer.name} dispatched ${sentIds.length} notification email(s) via Gmail API`,
            payload: { sentIds, failedCount: errors.length },
          });
        }
        return draft;
      });

      if (sentIds.length > 0) {
        broadcastRealtimeEvent('notification:created', { dispatched: sentIds.length });
        broadcastRealtimeEvent('audit:updated', {
          action: 'GMAIL_NOTIFICATIONS_DISPATCHED',
          resourceType: 'notification',
          resourceId: `${sentIds.length}-emails`,
        });
      }

      res.json({
        sentCount: sentIds.length,
        failedCount: errors.length,
        errors,
        notifications: filterNotificationsForViewer(nextState, viewer),
      });
    } catch (err) {
      console.error('Gmail dispatch error:', err);
      res.status(500).json({ error: 'Failed to dispatch emails via Gmail API.' });
    }
  }
);

apiRouter.get(
  '/audit-logs',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const state = await loadDatabaseState();
      const viewerIsAdmin = req.authUser?.role === 'admin';
      const adminSets = viewerIsAdmin ? null : buildAdminOnlyIdSets(state.users);
      const rawLogs = state.auditLogs;
      const brokenLinks: string[] = [];

      const redactPayload = (payload?: Record<string, unknown>): Record<string, unknown> | undefined => {
        if (!payload || viewerIsAdmin || !adminSets) return payload;
        const clone: Record<string, unknown> = { ...payload };
        const codeKeys = [
          'memberCode',
          'targetMemberCode',
          'authorCode',
          'issuedByCode',
          'updatedByCode',
          'assignedByCode',
          'requesterCode',
        ];
        for (const key of codeKeys) {
          if (typeof clone[key] === 'string') {
            clone[key] = redactAdminCodeForViewer(
              clone[key] as string,
              typeof clone.targetUserId === 'string' ? clone.targetUserId : undefined,
              adminSets,
              false
            );
          }
        }
        if (clone.changes && typeof clone.changes === 'object' && !Array.isArray(clone.changes)) {
          const changesClone = { ...(clone.changes as Record<string, unknown>) };
          if (changesClone.memberCode && typeof changesClone.memberCode === 'object') {
            const mc = changesClone.memberCode as { from?: unknown; to?: unknown };
            changesClone.memberCode = {
              from:
                typeof mc.from === 'string'
                  ? redactAdminCodeForViewer(mc.from, undefined, adminSets, false)
                  : mc.from,
              to:
                typeof mc.to === 'string'
                  ? redactAdminCodeForViewer(mc.to, undefined, adminSets, false)
                  : mc.to,
            };
          }
          clone.changes = changesClone;
        }
        return clone;
      };

      const logs = rawLogs.map((entry, idx) => {
        let decryptedPayload: Record<string, unknown> | undefined;
        try {
          decryptedPayload = decryptSensitiveObject<Record<string, unknown>>(entry.encryptedPayload);
        } catch {
          decryptedPayload = undefined;
        }

        const expectedHash = decryptedPayload
          ? computeSha256Hash({
              id: entry.id,
              timestamp: entry.timestamp,
              actorId: entry.actorId,
              action: entry.action,
              resourceId: entry.resourceId,
              prevHash: entry.prevHash,
              payload: decryptedPayload,
            })
          : null;

        const hashVerified = Boolean(expectedHash && expectedHash === entry.entryHash);
        const chainLinkVerified =
          idx < rawLogs.length - 1
            ? entry.prevHash === rawLogs[idx + 1].entryHash
            : entry.prevHash === '0000000000000000000000000000000000000000000000000000000000000000' ||
              Boolean(entry.prevHash);

        if (!hashVerified || !chainLinkVerified) {
          brokenLinks.push(entry.id);
        }

        if (
          entry.action === 'QARD_HASAN_VOTE_CAST' ||
          entry.action === 'QARD_HASAN_VOTE_CHANGED' ||
          entry.action === 'QARD_HASAN_SHURA_SIGNED' ||
          entry.action === 'QARD_HASAN_SHURA_DECLINED' ||
          entry.action === 'INVESTMENT_VOTE_CAST' ||
          entry.action === 'DECISION_POLL_VOTE_CAST'
        ) {
          const isShuraAction =
            entry.action === 'QARD_HASAN_SHURA_SIGNED' || entry.action === 'QARD_HASAN_SHURA_DECLINED';
          return {
            ...entry,
            actorId: isShuraAction ? 'shura-confidential' : 'anon-ballot',
            actorName: isShuraAction ? 'Shura Committee (Confidential)' : 'Anonymized Verified Member',
            actorRole: 'member' as UserRole,
            summary:
              entry.action === 'QARD_HASAN_SHURA_DECLINED'
                ? `A Shura Committee member declined Qard Hasan application (${entry.resourceId})`
                : entry.action === 'QARD_HASAN_SHURA_SIGNED'
                  ? `A confidential Shura Committee signature was recorded (${entry.resourceId})`
                  : entry.summary.includes('anonymized')
                    ? entry.summary
                    : `Anonymized ballot recorded (${entry.resourceId})`,
            decryptedPayload: isShuraAction && decryptedPayload
              ? {
                  qardHasanId: decryptedPayload.qardHasanId,
                  applicationId: decryptedPayload.applicationId,
                  round: decryptedPayload.round,
                  approveCount: decryptedPayload.approveCount,
                  requiredSignatures: decryptedPayload.requiredSignatures,
                  ...(entry.action === 'QARD_HASAN_SHURA_DECLINED' ? { reason: decryptedPayload.reason } : {}),
                }
              : redactPayload(decryptedPayload),
            hashVerified,
            chainLinkVerified,
          };
        }
        const isHiddenAdminActor = !viewerIsAdmin && adminSets!.userIds.has(entry.actorId);
        let safeSummary = viewerIsAdmin
          ? entry.summary
          : redactTextAdminCodes(entry.summary, adminSets!);
        if (!viewerIsAdmin && adminSets!.userIds.size > 0) {
          for (const u of state.users) {
            if (!adminSets!.userIds.has(u.id)) continue;
            const trimmedName = (u.name || '').trim();
            if (trimmedName.length >= 2) {
              safeSummary = safeSummary.split(trimmedName).join('Administration');
            }
          }
        }
        return {
          ...entry,
          ...(isHiddenAdminActor
            ? { actorId: 'admin', actorName: 'Administration' }
            : {}),
          summary: safeSummary,
          decryptedPayload: redactPayload(decryptedPayload),
          hashVerified,
          chainLinkVerified,
        };
      });

      const chainValid = brokenLinks.length === 0;
      const verifiedEntries = logs.filter((l) => l.hashVerified && l.chainLinkVerified).length;

      res.json({
        logs,
        chainValid,
        integrity: {
          totalEntries: logs.length,
          verifiedEntries,
          brokenLinks,
        },
      });
    } catch (err) {
      console.error('Audit logs error:', err);
      res.status(500).json({ error: 'Failed to load audit logs.' });
    }
  }
);

apiRouter.get(
  '/reports/export',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const rawType = String(req.query?.type || 'savings').trim().toLowerCase();
      if (!['savings', 'qardHasans', 'members', 'audit'].includes(rawType)) {
        res.status(400).json({
          error: 'Invalid export type. Allowed types: contributions, loans, members, audit.',
        });
        return;
      }
      const type = rawType as 'savings' | 'qardHasans' | 'members' | 'audit';
      const state = await loadDatabaseState();
      const viewer = req.authUser!;

      let csv = '';
      let filename = `jiran-${type}-${new Date().toISOString().slice(0, 10)}.csv`;

      if (type === 'savings') {
        const rows = [
          [
            'ID',
            'Member Code',
            'Member Name',
            'Billing Month',
            'Amount',
            'Channel',
            'Provider',
            'Transaction Number',
            'Masked Reference',
            'Status',
            'Submitted At',
            'Reviewed By',
            'Entry Hash',
          ],
          ...state.savings.map((c) => {
            const hydrated = hydrateSavingForViewer(c, viewer, state);
            return [
              c.id,
              c.memberCode,
              c.memberName,
              c.billingMonth,
              c.amount,
              c.channel.toUpperCase(),
              c.providerName,
              hydrated.decryptedDetails?.referenceId || c.maskedReference,
              c.maskedReference,
              c.status,
              c.submittedAt,
              c.reviewerName || '',
              c.entryHash,
            ];
          }),
        ];
        csv = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
      } else if (type === 'qardHasans') {
        const rows = [
          [
            'Loan ID',
            'Borrower Code',
            'Borrower Name',
            'Principal',
            'Interest Rate',
            'Installment Months',
            'Total Repaid',
            'Remaining Balance',
            'Approvals',
            'Required Quorum',
            'Status',
            'Disbursement Transaction Number',
            'Requested At',
            'Disbursed At',
          ],
          ...state.qardHasans.map((l) => [
            l.id,
            l.borrowerCode,
            l.borrowerName,
            l.amount,
            '0% (Qard Hasan)',
            l.installmentMonths,
            l.totalRepaid,
            l.remainingBalance,
            l.votes.filter((v) => v.decision === 'approve').length,
            l.requiredApprovals,
            l.status,
            l.disbursementSignature?.transactionNumber || '',
            l.requestedAt,
            l.disbursedAt || '',
          ]),
        ];
        csv = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
      } else if (type === 'members') {
        const viewerIsAdmin = req.authUser?.role === 'admin';
        const summaries = buildMemberSummaries(state, false, viewerIsAdmin);
        const rows = [
          [
            'Member Code',
            'Name',
            'Email',
            'Role',
            'Status',
            'Total Contributed',
            'Active Loan Balance',
            'Joined At',
          ],
          ...summaries.map((m) => [
            m.memberCode,
            m.name,
            m.email,
            normalizeUserRoles(m.role, m.roles).join(' + '),
            m.status,
            m.totalSaved,
            m.activeQardHasanBalance,
            m.joinedAt,
          ]),
        ];
        csv = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
      } else {
        const scope = String(req.query?.scope || 'all');
        const adminOnlyActions = new Set([
          'FUND_CONFIG_INITIALIZED',
          'FUND_POLICY_UPDATED',
          'MEMBER_SIGNUP_APPROVED',
          'MEMBER_SIGNUP_REJECTED',
          'MEMBER_CREATED_BY_ADMIN',
          'MEMBER_SUSPENDED',
          'MEMBER_REACTIVATED',
          'MEMBER_REMOVED_BY_ADMIN',
          'MEMBER_RBAC_UPDATED',
          'SAVING_APPROVED',
          'SAVING_REJECTED',
          'QARD_HASAN_ADMIN_APPROVED',
          'QARD_HASAN_ADMIN_REJECTED',
          'QARD_HASAN_DISBURSED',
          'QARD_HASAN_RESCHEDULE_APPROVED',
          'QARD_HASAN_RESCHEDULE_REJECTED',
          'REPAYMENT_VERIFIED',
          'REPAYMENT_REJECTED',
          'HALAL_PROJECT_PROPOSED',
          'HALAL_PROJECT_CREATED',
          'HALAL_PROFIT_DISTRIBUTED',
          'GOOGLE_SHEET_SYNCED',
          'GMAIL_NOTIFICATIONS_DISPATCHED',
          'REMINDER_BATCH_GENERATED',
          'REPORT_EXPORTED',
        ]);
        const targetLogs =
          scope === 'admin'
            ? state.auditLogs.filter(
                (a) =>
                  a.actorRole === 'admin' ||
                  adminOnlyActions.has(a.action)
              )
            : state.auditLogs;
        const rows = [
          [
            'Audit ID',
            'Timestamp',
            'Actor',
            'Role',
            'Action',
            'Resource Type',
            'Resource ID',
            'Summary',
            'Previous Hash',
            'Entry SHA-256 Hash',
          ],
          ...targetLogs.map((a) => {
            const isVote =
              a.action === 'QARD_HASAN_VOTE_CAST' ||
              a.action === 'INVESTMENT_VOTE_CAST' ||
              a.action === 'DECISION_POLL_VOTE_CAST';
            return [
              a.id,
              a.timestamp,
              isVote ? 'Anonymized Verified Member' : a.actorName,
              isVote ? 'member' : a.actorRole,
              a.action,
              a.resourceType,
              a.resourceId,
              isVote && !a.summary.includes('anonymized')
                ? `Anonymized ballot recorded (${a.resourceId})`
                : a.summary,
              a.prevHash,
              a.entryHash,
            ];
          }),
        ];
        csv = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
        filename =
          scope === 'admin'
            ? `jiran-system-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`
            : `jiran-audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
      }

      await updateDatabaseState((draft) => {
        appendAuditLog(draft, {
          actor: viewer,
          action: 'REPORT_EXPORTED',
          resourceType: 'report',
          resourceId: type,
          summary: `${viewer.name} generated automated CSV compliance report (${type})`,
          payload: { reportType: type, filename },
        });
        return draft;
      });

      broadcastRealtimeEvent('audit:updated', {
        action: 'REPORT_EXPORTED',
        resourceType: 'report',
        resourceId: type,
      });

      const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '-');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', buildContentDispositionHeader('attachment', safeFilename));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(csv);
    } catch (err) {
      console.error('Report export error:', err);
      res.status(500).json({ error: 'Failed to export automated report.' });
    }
  }
);

}

