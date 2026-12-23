import type { Router } from 'express';
import {
  EMAIL_BRAND_TAG,
  appendAuditLog,
  broadcastRealtimeEvent,
  buildAdminOnlyIdSets,
  buildLegacyMinutesSummaryFromEntries,
  canUserFinalizeMeetingMinutes,
  canUserViewMeeting,
  canUserViewPoll,
  canUserVoteOnPoll,
  canUserWriteMeetingMinutes,
  computeSha256Hash,
  getAllowedMeetingAudiences,
  getDefaultMeetingAudience,
  getEffectiveMemberCommitteeAccess,
  getImageKitConfig,
  getMeetingAudienceLabel,
  getMemberCommitteeAccess,
  hydrateDecisionPollForViewer,
  isAdminOnlyIdCode,
  isAdminOnlyUser,
  isImageKitUrl,
  isMeetingAudienceAllowed,
  isSafeUploadedUrl,
  loadDatabaseState,
  maybeTriggerMeetingReminderSweep,
  path,
  queueEmailNotification,
  redactAdminCodeForViewer,
  requireAuth,
  requireGovernanceAccess,
  requireShuraAccess,
  resolveMeetingRecipients,
  sendEmail,
  shouldNotifyMemberForPoll,
  stripCrlf,
  updateDatabaseState,
  type AuthenticatedRequest,
  type CoopMeeting,
  type DatabaseState,
  type DecisionPoll,
  type MeetingAudience,
  type MeetingMinutesEntry,
  type PollAudience,
  type PollBallotMode,
} from './shared.ts';

export function registerPollsAndMeetingsRoutes(apiRouter: Router): void {
// ---------------------------------------------------------------------------
// 9. Decision Opinion Polls & Cooperative Meetings (Manager / Admin Governance)
// ---------------------------------------------------------------------------

apiRouter.get('/polls', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadDatabaseState();
    const viewer = req.authUser!;
    const polls = (state.decisionPolls || [])
      .filter((p) => canUserViewPoll(p, state, viewer))
      .map((p) => hydrateDecisionPollForViewer(p, viewer, state));
    res.json({ polls });
  } catch (err) {
    console.error('Load decision polls error:', err);
    res.status(500).json({ error: 'Failed to load decision polls.' });
  }
});

apiRouter.post(
  '/polls',
  requireAuth,
  requireShuraAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const title = String(req.body?.title || '').trim().slice(0, 180);
      const description = String(req.body?.description || '').trim().slice(0, 4000);
      const rawCat = String(req.body?.category || 'general');
      const category = (
        ['policy', 'project', 'qard_hasan', 'general'].includes(rawCat) ? rawCat : 'general'
      ) as DecisionPoll['category'];
      const rawOptions = Array.isArray(req.body?.options)
        ? (req.body.options as unknown[])
            .map((o) => String(o || '').trim().slice(0, 160))
            .filter(Boolean)
        : ['Approve', 'Decline'];
      const closesAt = req.body?.closesAt ? String(req.body.closesAt).trim() : undefined;

      const rawBallotMode = String(req.body?.ballotMode || 'secret').trim();
      const ballotMode: PollBallotMode = rawBallotMode === 'open' ? 'open' : 'secret';

      const allowedAudiences: PollAudience[] = [
        'all_members',
        'shura_committee',
        'accounts_committee',
        'selected_members',
      ];
      const rawVisibilityAudience = String(req.body?.visibilityAudience || 'all_members').trim();
      const visibilityAudience: PollAudience = allowedAudiences.includes(
        rawVisibilityAudience as PollAudience
      )
        ? (rawVisibilityAudience as PollAudience)
        : 'all_members';

      const rawVoterAudience =
        req.body?.voterAudience !== undefined && req.body?.voterAudience !== null
          ? String(req.body.voterAudience).trim()
          : visibilityAudience;
      const voterAudience: PollAudience = allowedAudiences.includes(
        rawVoterAudience as PollAudience
      )
        ? (rawVoterAudience as PollAudience)
        : visibilityAudience;

      const sanitizeIdList = (input: unknown): string[] =>
        Array.isArray(input)
          ? Array.from(
              new Set<string>(
                input
                  .map((item) => (typeof item === 'string' ? item.trim() : ''))
                  .filter(Boolean)
              )
            ).slice(0, 200)
          : [];

      const rawVisibilityIds = sanitizeIdList(req.body?.visibilityMemberIds);
      const rawVoterIds =
        req.body?.voterMemberIds !== undefined
          ? sanitizeIdList(req.body?.voterMemberIds)
          : voterAudience === 'selected_members' && visibilityAudience === 'selected_members'
            ? rawVisibilityIds
            : [];

      if (!title || title.length < 3) {
        res.status(400).json({ error: 'Poll title must be at least 3 characters.' });
        return;
      }
      if (rawOptions.length < 2 || rawOptions.length > 6) {
        res.status(400).json({ error: 'Provide between 2 and 6 voting options.' });
        return;
      }
      if (closesAt && Number.isNaN(Date.parse(closesAt))) {
        res.status(400).json({ error: 'Invalid closing date/time.' });
        return;
      }
      if (visibilityAudience === 'selected_members' && rawVisibilityIds.length === 0) {
        res.status(400).json({
          error: 'Select at least one member who can see this poll.',
        });
        return;
      }
      if (voterAudience === 'selected_members' && rawVoterIds.length === 0) {
        res.status(400).json({
          error: 'Select at least one member who can vote on this poll.',
        });
        return;
      }

      const now = new Date().toISOString();
      const poll: DecisionPoll = {
        id: `poll-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        description: description || 'Member decision poll opened for cooperative consensus.',
        category,
        options: rawOptions.map((label, idx) => ({
          id: `opt-${idx + 1}`,
          label,
        })),
        status: 'open',
        ballotMode,
        visibilityAudience,
        voterAudience,
        voteResultRevealed: false,
        createdById: viewer.id,
        createdByName: viewer.name,
        createdAt: now,
        closesAt: closesAt || undefined,
        votes: [],
      };

      let latestState: DatabaseState | null = null;
      await updateDatabaseState((draft) => {
        const activeUserIds = new Set(
          (draft.users || []).filter((u) => u.status === 'active').map((u) => u.id)
        );
        if (visibilityAudience === 'selected_members') {
          const validVisIds = rawVisibilityIds.filter((uid) => activeUserIds.has(uid));
          if (validVisIds.length === 0) {
            throw new Error('INVALID_VISIBILITY_MEMBERS');
          }
          poll.visibilityMemberIds = validVisIds;
        }
        if (voterAudience === 'selected_members') {
          const validVoterIds = rawVoterIds.filter((uid) => activeUserIds.has(uid));
          if (validVoterIds.length === 0) {
            throw new Error('INVALID_VOTER_MEMBERS');
          }
          poll.voterMemberIds = validVoterIds;
        }

        draft.decisionPolls = Array.isArray(draft.decisionPolls) ? draft.decisionPolls : [];
        draft.decisionPolls.unshift(poll);

        const modeNotice =
          ballotMode === 'open'
            ? 'This is an open poll: voter choices and live tallies are visible to permitted viewers.'
            : 'Cast your secret ballot in the Opinion Ballot tab. Results remain hidden until officially revealed.';

        draft.users
          .filter(
            (u) =>
              u.status === 'active' &&
              !isAdminOnlyUser(u) &&
              shouldNotifyMemberForPoll(poll, draft, u)
          )
          .forEach((member) => {
            queueEmailNotification(draft, {
              type: 'decision_vote_requested',
              recipientEmail: member.email,
              recipientName: member.name,
              recipientUserId: member.id,
              subject: `${ballotMode === 'open' ? 'Open Poll' : 'Opinion Ballot'} Open: ${title}`,
              body: `${viewer.name} initiated a cooperative decision poll: "${title}". ${modeNotice}`,
              relatedId: poll.id,
            });
          });

        appendAuditLog(draft, {
          actor: viewer,
          action: 'DECISION_POLL_CREATED',
          resourceType: 'vote',
          resourceId: poll.id,
          summary: `${viewer.name} initiated ${ballotMode} decision poll "${title}" with ${poll.options.length} options`,
          payload: {
            pollId: poll.id,
            category,
            ballotMode,
            visibilityAudience,
            voterAudience,
            options: rawOptions,
          },
        });
        latestState = draft;
        return draft;
      });

      broadcastRealtimeEvent('poll:updated', { pollId: poll.id });
      broadcastRealtimeEvent('notification:created', { type: 'decision_vote_requested' });
      broadcastRealtimeEvent('audit:updated', {
        action: 'DECISION_POLL_CREATED',
        resourceType: 'vote',
        resourceId: poll.id,
      });

      res
        .status(201)
        .json({ poll: hydrateDecisionPollForViewer(poll, viewer, latestState ?? undefined) });
    } catch (err) {
      if (err instanceof Error && err.message === 'INVALID_VISIBILITY_MEMBERS') {
        res.status(400).json({ error: 'Selected viewers must be active cooperative members.' });
        return;
      }
      if (err instanceof Error && err.message === 'INVALID_VOTER_MEMBERS') {
        res.status(400).json({ error: 'Selected voters must be active cooperative members.' });
        return;
      }
      console.error('Create poll error:', err);
      res.status(500).json({ error: 'Failed to create decision poll.' });
    }
  }
);

apiRouter.post('/polls/:id/vote', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const viewer = req.authUser!;
    if (viewer.role === 'admin') {
      res.status(403).json({
        error: 'Administrator accounts inspect audit ballots only and do not cast member votes.',
      });
      return;
    }

    const optionId = String(req.body?.optionId || '').trim();
    const comment = String(req.body?.comment || '').trim().slice(0, 500);
    if (!optionId) {
      res.status(400).json({ error: 'Select a valid voting option.' });
      return;
    }

    let updatedPoll: DecisionPoll | null = null;
    let latestState: DatabaseState | null = null;
    await updateDatabaseState((draft) => {
      draft.decisionPolls = Array.isArray(draft.decisionPolls) ? draft.decisionPolls : [];
      const poll = draft.decisionPolls.find((p) => p.id === id);
      if (!poll) return draft;
      if (!canUserViewPoll(poll, draft, viewer)) {
        return draft;
      }
      if (!canUserVoteOnPoll(poll, draft, viewer)) {
        throw new Error('NOT_ELIGIBLE_TO_VOTE');
      }
      if (poll.status !== 'open' || poll.voteResultRevealed) {
        throw new Error('POLL_CLOSED');
      }
      if (!poll.options.some((o) => o.id === optionId)) {
        throw new Error('INVALID_OPTION');
      }
      if (poll.votes.some((v) => v.voterId === viewer.id)) {
        throw new Error('ALREADY_VOTED');
      }

      const castAt = new Date().toISOString();
      poll.votes.push({
        voterId: viewer.id,
        voterName: viewer.name,
        voterRole: viewer.role,
        optionId,
        comment: comment || undefined,
        castAt,
        signatureHash: computeSha256Hash({
          pollId: poll.id,
          voterId: viewer.id,
          optionId,
          castAt,
        }),
      });
      updatedPoll = poll;
      latestState = draft;

      const isOpenBallot = poll.ballotMode === 'open';
      appendAuditLog(draft, {
        actor: viewer,
        action: 'DECISION_POLL_VOTE_CAST',
        resourceType: 'vote',
        resourceId: poll.id,
        summary: isOpenBallot
          ? `${viewer.name} cast an open ballot on decision poll "${poll.title}" (${poll.votes.length} total ballots)`
          : `An anonymized verified ballot was cast on decision poll "${poll.title}" (${poll.votes.length} total ballots)`,
        payload: {
          pollId: poll.id,
          ballotMode: isOpenBallot ? 'open' : 'secret',
          optionId,
          totalVotesCast: poll.votes.length,
        },
      });
      return draft;
    });

    if (!updatedPoll) {
      res.status(404).json({ error: 'Decision poll not found.' });
      return;
    }

    broadcastRealtimeEvent('poll:updated', { pollId: id });
    broadcastRealtimeEvent('audit:updated', {
      action: 'DECISION_POLL_VOTE_CAST',
      resourceType: 'vote',
      resourceId: id,
    });
    res.json({
      poll: hydrateDecisionPollForViewer(updatedPoll, viewer, latestState ?? undefined),
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_ELIGIBLE_TO_VOTE') {
      res.status(403).json({
        error: 'You are not eligible to vote on this poll.',
      });
      return;
    }
    if (err instanceof Error && err.message === 'POLL_CLOSED') {
      res.status(409).json({ error: 'Voting has closed for this decision poll.' });
      return;
    }
    if (err instanceof Error && err.message === 'INVALID_OPTION') {
      res.status(400).json({ error: 'Selected option does not exist in this poll.' });
      return;
    }
    if (err instanceof Error && err.message === 'ALREADY_VOTED') {
      res.status(409).json({ error: 'You have already cast your ballot on this poll.' });
      return;
    }
    console.error('Cast decision vote error:', err);
    res.status(500).json({ error: 'Failed to cast vote.' });
  }
});

apiRouter.post(
  '/polls/:id/reveal',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      let updatedPoll: DecisionPoll | null = null;
      let latestState: DatabaseState | null = null;

      await updateDatabaseState((draft) => {
        draft.decisionPolls = Array.isArray(draft.decisionPolls) ? draft.decisionPolls : [];
        const poll = draft.decisionPolls.find((p) => p.id === id);
        if (!poll) return draft;
        if (!canUserViewPoll(poll, draft, viewer)) {
          return draft;
        }
        if (poll.voteResultRevealed) {
          throw new Error('ALREADY_REVEALED');
        }

        const now = new Date().toISOString();
        poll.status = 'closed';
        poll.voteResultRevealed = true;
        poll.revealedAt = now;
        poll.revealedByName = viewer.name;
        updatedPoll = poll;
        latestState = draft;

        const summaryLines = poll.options
          .map((o) => `${o.label}: ${poll.votes.filter((v) => v.optionId === o.id).length}`)
          .join(' · ');

        draft.users
          .filter(
            (u) =>
              u.status === 'active' &&
              !isAdminOnlyUser(u) &&
              shouldNotifyMemberForPoll(poll, draft, u)
          )
          .forEach((member) => {
            queueEmailNotification(draft, {
              type: 'decision_vote_requested',
              recipientEmail: member.email,
              recipientName: member.name,
              recipientUserId: member.id,
              subject: `Poll Results Revealed: ${poll.title}`,
              body: `${viewer.name} closed voting and revealed the outcome of "${poll.title}": ${summaryLines}. Open Opinion Ballot to inspect results.`,
              relatedId: poll.id,
            });
          });

        appendAuditLog(draft, {
          actor: viewer,
          action: 'DECISION_POLL_REVEALED',
          resourceType: 'vote',
          resourceId: poll.id,
          summary: `${viewer.name} closed and revealed decision poll "${poll.title}" (${poll.votes.length} ballots)`,
          payload: { pollId: poll.id, totalVotesCast: poll.votes.length },
        });
        return draft;
      });

      if (!updatedPoll) {
        res.status(404).json({ error: 'Decision poll not found.' });
        return;
      }

      broadcastRealtimeEvent('poll:updated', { pollId: id });
      broadcastRealtimeEvent('notification:created', { type: 'decision_vote_requested' });
      res.json({
        poll: hydrateDecisionPollForViewer(updatedPoll, viewer, latestState ?? undefined),
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_REVEALED') {
        res.status(409).json({ error: 'Results have already been revealed for this poll.' });
        return;
      }
      console.error('Reveal poll error:', err);
      res.status(500).json({ error: 'Failed to reveal poll results.' });
    }
  }
);

apiRouter.get('/meetings', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadDatabaseState();
    maybeTriggerMeetingReminderSweep(state);
    const viewer = req.authUser!;
    const access = getMemberCommitteeAccess(state, viewer.id);
    const viewFlags = {
      isAdmin: viewer.role === 'admin',
      isShuraMember: access.isShuraMember,
      isAccountsMember: access.isAccountsMember,
    };
    const toSortKey = (val: unknown): number => {
      if (val instanceof Date && Number.isFinite(val.getTime())) return val.getTime();
      const parsed = Date.parse(String(val ?? ''));
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const viewerIsAdmin = viewer.role === 'admin';
    const adminSets = viewerIsAdmin ? null : buildAdminOnlyIdSets(state.users);
    const meetings = [...(state.meetings || [])]
      .filter((m) => canUserViewMeeting(m, viewer.id, viewFlags))
      .sort((a, b) => {
        const diff = toSortKey(b.scheduledFor) - toSortKey(a.scheduledFor);
        if (diff !== 0) return diff;
        return String(b.scheduledFor || '').localeCompare(String(a.scheduledFor || ''));
      })
      .map((m) => {
        if (viewerIsAdmin || !adminSets) return m;
        const creatorHidden = Boolean(m.createdById && adminSets.userIds.has(m.createdById));
        return {
          ...m,
          ...(creatorHidden
            ? { createdById: 'admin', createdByName: 'Administration' }
            : {}),
          ...(m.rsvps
            ? {
                rsvps: m.rsvps.filter(
                  (r) => !adminSets.userIds.has(r.memberId) && !isAdminOnlyIdCode(r.memberCode)
                ),
              }
            : {}),
          ...(m.rescheduleRequests
            ? {
                rescheduleRequests: m.rescheduleRequests.filter(
                  (rq) =>
                    !adminSets.userIds.has(rq.requesterId) &&
                    !isAdminOnlyIdCode(rq.requesterCode)
                ),
              }
            : {}),
          ...(m.minutesEntries
            ? {
                minutesEntries: m.minutesEntries.map((me) => {
                  const authorHidden =
                    adminSets.userIds.has(me.authorId) ||
                    Boolean(me.authorCode && isAdminOnlyIdCode(me.authorCode));
                  return authorHidden
                    ? {
                        ...me,
                        authorId: 'admin',
                        authorName: 'Administration',
                        ...(me.authorCode ? { authorCode: '' } : {}),
                      }
                    : {
                        ...me,
                        ...(me.authorCode
                          ? {
                              authorCode: redactAdminCodeForViewer(
                                me.authorCode,
                                me.authorId,
                                adminSets,
                                false
                              ),
                            }
                          : {}),
                      };
                }),
              }
            : {}),
        };
      });
    res.json({ meetings });
  } catch (err) {
    console.error('Load meetings error:', err);
    res.status(500).json({ error: 'Failed to load scheduled meetings.' });
  }
});

apiRouter.post(
  '/meetings',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const viewer = req.authUser!;
      const title = String(req.body?.title || '').trim().slice(0, 160);
      const agenda = String(req.body?.agenda || '').trim().slice(0, 4000);
      const scheduledFor = String(req.body?.scheduledFor || '').trim();
      const platform = stripCrlf(req.body?.platform, 80);
      const platformLink = stripCrlf(req.body?.platformLink || req.body?.locationOrLink, 480);
      const locationOrLink = platformLink || stripCrlf(req.body?.locationOrLink, 480);

      const stateForAuth = await loadDatabaseState();
      const effectiveAccess = getEffectiveMemberCommitteeAccess(stateForAuth, viewer);
      const roleFlags = {
        isAdmin: viewer.role === 'admin',
        isShuraMember: effectiveAccess.isShuraMember,
        isAccountsMember: effectiveAccess.isAccountsMember,
      };
      const allowedAudiences = getAllowedMeetingAudiences(roleFlags);
      if (allowedAudiences.length === 0) {
        res.status(403).json({
          error: 'Only admin, Shura members, and Accounts Committee members can schedule meetings.',
        });
        return;
      }

      const rawAudience =
        typeof req.body?.audience === 'string' && req.body.audience.trim()
          ? req.body.audience.trim()
          : getDefaultMeetingAudience(roleFlags);
      if (rawAudience === 'selected_members') {
        res.status(400).json({
          error: 'Custom member selection is not allowed when scheduling meetings.',
        });
        return;
      }
      if (Array.isArray(req.body?.audienceMemberIds) && req.body.audienceMemberIds.length > 0) {
        res.status(400).json({
          error: 'Custom member selection is not allowed when scheduling meetings.',
        });
        return;
      }
      const validAudiences: readonly MeetingAudience[] = [
        'all_members',
        'shura_committee',
        'accounts_committee',
        'accounts_and_shura',
      ];
      if (!validAudiences.includes(rawAudience as MeetingAudience)) {
        res.status(400).json({ error: 'Invalid meeting audience.' });
        return;
      }
      const audience = rawAudience as MeetingAudience;
      if (!isMeetingAudienceAllowed(audience, roleFlags)) {
        const message =
          roleFlags.isAccountsMember && !roleFlags.isShuraMember
            ? 'Accounts Committee can only mention Accounts Committee or Accounts & Shura.'
            : roleFlags.isShuraMember && !roleFlags.isAccountsMember
              ? 'Shura members can only mention All Members, Shura Committee, or Shura & Accounts.'
              : 'You do not have permission to mention this meeting audience.';
        res.status(403).json({ error: message });
        return;
      }

      if (/^(javascript|data|vbscript|file):/i.test(locationOrLink)) {
        res.status(400).json({ error: 'Meeting link uses an unsupported URL scheme.' });
        return;
      }
      if (!title || !scheduledFor || !locationOrLink) {
        res.status(400).json({
          error:
            'Meeting title, date/time, and platform link (or location) are required.',
        });
        return;
      }
      const parsedScheduledMs = Date.parse(scheduledFor);
      if (Number.isNaN(parsedScheduledMs)) {
        res.status(400).json({ error: 'Meeting date/time is invalid.' });
        return;
      }
      const normalizedScheduledFor = new Date(parsedScheduledMs).toISOString();

      const rawAgendaPdfUrl = String(req.body?.agendaPdfUrl || '').trim();
      const rawAgendaPdfName = String(req.body?.agendaPdfName || '').trim();
      const rawAgendaPdfFileId = stripCrlf(req.body?.agendaPdfFileId || '', 120);
      let agendaPdfUrl: string | undefined;
      let agendaPdfName: string | undefined;
      let agendaPdfFileId: string | undefined;

      if (rawAgendaPdfUrl) {
        const imagekitCfg = getImageKitConfig();
        const isTrustedImageKit = isImageKitUrl(rawAgendaPdfUrl, imagekitCfg?.urlEndpoint);
        const isTrustedLocalPdf = /^\/api\/uploads\/[a-zA-Z0-9._-]+\.pdf$/i.test(rawAgendaPdfUrl);
        if (!isSafeUploadedUrl(rawAgendaPdfUrl) || (!isTrustedImageKit && !isTrustedLocalPdf)) {
          res.status(400).json({
            error: 'Agenda PDF URL must come from ImageKit.io or cooperative storage.',
          });
          return;
        }
        const safeUrlBasename = path.basename(rawAgendaPdfUrl.split('?')[0]);
        const safeDisplayName = path
          .basename(stripCrlf(rawAgendaPdfName || safeUrlBasename || 'meeting-agenda.pdf', 180))
          .replace(/[<>:"/\\|?*]/g, '_')
          .trim();
        if (!/\.pdf$/i.test(safeUrlBasename) && !/\.pdf$/i.test(safeDisplayName)) {
          res.status(400).json({
            error: 'Agenda attachment must be a PDF document.',
          });
          return;
        }
        agendaPdfUrl = rawAgendaPdfUrl;
        agendaPdfName = safeDisplayName || 'meeting-agenda.pdf';
        if (rawAgendaPdfFileId) {
          agendaPdfFileId = rawAgendaPdfFileId;
        }
      }

      const rawMinutesAssigneeId =
        typeof req.body?.minutesAssigneeId === 'string'
          ? req.body.minutesAssigneeId.trim()
          : '';

      const meeting: CoopMeeting = {
        id: `mtg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        agenda: agenda || 'Regular cooperative treasury & member review session.',
        ...(agendaPdfUrl ? { agendaPdfUrl } : {}),
        ...(agendaPdfName ? { agendaPdfName } : {}),
        ...(agendaPdfFileId ? { agendaPdfFileId } : {}),
        scheduledFor: normalizedScheduledFor,
        locationOrLink,
        ...(platform ? { platform } : {}),
        ...(platformLink ? { platformLink } : {}),
        audience,
        status: 'scheduled',
        createdById: viewer.id,
        createdByName: viewer.name,
        createdAt: new Date().toISOString(),
        rsvps: [],
        minutesEntries: [],
        attendedMemberIds: [],
      };

      await updateDatabaseState((draft) => {
        if (rawMinutesAssigneeId) {
          const assignee = (draft.users || []).find(
            (u) => u.id === rawMinutesAssigneeId && u.status === 'active'
          );
          if (assignee) {
            meeting.minutesAssigneeId = assignee.id;
            meeting.minutesAssigneeName = assignee.name;
          }
        }
        draft.meetings = Array.isArray(draft.meetings) ? draft.meetings : [];
        draft.meetings.unshift(meeting);

        const audienceLabel = getMeetingAudienceLabel(audience);
        const recipients = resolveMeetingRecipients(draft, meeting, viewer.id);

        const whenLabel = normalizedScheduledFor;
        const whereLabel = [platform, platformLink || locationOrLink].filter(Boolean).join(' · ');
        const agendaPdfLine = meeting.agendaPdfUrl
          ? `\nAgenda PDF: ${meeting.agendaPdfUrl}`
          : '';
        recipients.forEach((member) => {
          queueEmailNotification(draft, {
            type: 'meeting_scheduled',
            recipientEmail: member.email,
            recipientName: member.name,
            recipientUserId: member.id,
            subject: `Meeting scheduled: ${title}`,
            body: `Assalamu Alaikum ${member.name},\n\n${viewer.name} scheduled a meeting for ${audienceLabel}.\n\nTitle: ${title}\nWhen: ${whenLabel}\nPlatform: ${whereLabel}\nAgenda: ${meeting.agenda}${agendaPdfLine}\n\nPlease open Meetings to RSVP (InshaAllah join, busy, reschedule request, or other).`,
            relatedId: meeting.id,
          });
        });

        appendAuditLog(draft, {
          actor: viewer,
          action: 'MEETING_SCHEDULED',
          resourceType: 'notification',
          resourceId: meeting.id,
          summary: `${viewer.name} scheduled ${audienceLabel.toLowerCase()} meeting "${title}" for ${normalizedScheduledFor}`,
          payload: {
            meetingId: meeting.id,
            title,
            scheduledFor: normalizedScheduledFor,
            platform,
            platformLink: platformLink || locationOrLink,
            audience,
            agendaPdfName: meeting.agendaPdfName || undefined,
            recipientCount: recipients.length,
          },
        });
        return draft;
      });

      broadcastRealtimeEvent('meeting:scheduled', {
        meetingId: meeting.id,
        audience,
        senderId: viewer.id,
      });
      broadcastRealtimeEvent('notification:created', {
        type: 'meeting_scheduled',
        audience,
        senderId: viewer.id,
      });
      res.status(201).json({ meeting });
    } catch (err) {
      console.error('Schedule meeting error:', err);
      res.status(500).json({ error: 'Failed to schedule cooperative meeting.' });
    }
  }
);


apiRouter.post('/meetings/:id/rsvp', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const viewer = req.authUser!;
    if (viewer.status !== 'active') {
      res.status(403).json({ error: 'Only active members can respond to meeting invitations.' });
      return;
    }

    const rawDecision = String(req.body?.decision || '').trim();
    const decision =
      rawDecision === 'will_join' ||
      rawDecision === 'busy_respect' ||
      rawDecision === 'request_reschedule' ||
      rawDecision === 'other'
        ? (rawDecision as import('../../types/cooperative.ts').MeetingRsvpDecision)
        : null;
    const note = String(req.body?.note || '').trim().slice(0, 500);

    if (!decision) {
      res.status(400).json({
        error:
          'RSVP decision must be will_join, busy_respect, request_reschedule, or other.',
      });
      return;
    }
    if (decision === 'other' && !note) {
      res.status(400).json({ error: 'Please add a short note for "Other" responses.' });
      return;
    }
    if (decision === 'request_reschedule' && !note) {
      res.status(400).json({
        error: 'Please share why a reschedule is important to you.',
      });
      return;
    }

    let updated: import('../../types/cooperative.ts').CoopMeeting | null = null;
    let createdRequest: import('../../types/cooperative.ts').MeetingRescheduleRequest | null = null;
    const schedulerEmails: Array<{ to: string; subject: string; text: string }> = [];

    await updateDatabaseState((draft) => {
      draft.meetings = Array.isArray(draft.meetings) ? draft.meetings : [];
      const meeting = draft.meetings.find((m) => m.id === id);
      if (!meeting) return draft;
      if (meeting.status !== 'scheduled') {
        throw new Error('MEETING_NOT_OPEN');
      }

      const access = getMemberCommitteeAccess(draft, viewer.id);
      const canSee = canUserViewMeeting(meeting, viewer.id, {
        isAdmin: viewer.role === 'admin',
        isShuraMember: access.isShuraMember,
        isAccountsMember: access.isAccountsMember,
      });
      if (!canSee) {
        throw new Error('MEETING_FORBIDDEN');
      }

      const nowIso = new Date().toISOString();
      const entry = {
        memberId: viewer.id,
        memberName: viewer.name,
        memberCode: viewer.memberCode || '',
        decision,
        ...(note ? { note } : {}),
        respondedAt: nowIso,
      };
      const existing = Array.isArray(meeting.rsvps) ? meeting.rsvps : [];
      const idxExisting = existing.findIndex((r) => r.memberId === viewer.id);
      if (idxExisting >= 0) existing[idxExisting] = entry;
      else existing.push(entry);
      meeting.rsvps = existing;

      if (decision === 'request_reschedule') {
        const requests = Array.isArray(meeting.rescheduleRequests)
          ? meeting.rescheduleRequests
          : [];
        const existingPending = requests.find(
          (r) => r.requesterId === viewer.id && r.status === 'pending'
        );
        if (existingPending) {
          existingPending.reason = note;
          existingPending.originalScheduledFor = meeting.scheduledFor;
          existingPending.requestedAt = nowIso;
          createdRequest = existingPending;
        } else {
          const newReq: import('../../types/cooperative.ts').MeetingRescheduleRequest = {
            id: `rsch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            meetingId: meeting.id,
            requesterId: viewer.id,
            requesterName: viewer.name,
            requesterCode: viewer.memberCode || '',
            reason: note,
            originalScheduledFor: meeting.scheduledFor,
            status: 'pending',
            requestedAt: nowIso,
          };
          requests.unshift(newReq);
          createdRequest = newReq;
        }
        meeting.rescheduleRequests = requests;

        // Immediately notify the meeting scheduler (fallback to active admins if missing/inactive)
        const activeUsers = (draft.users || []).filter((u) => u.status === 'active');
        const scheduler = activeUsers.find((u) => u.id === meeting.createdById);
        const recipients = scheduler
          ? [scheduler]
          : activeUsers.filter((u) => u.role === 'admin');
        const subject = `Reschedule request: ${meeting.title}`;

        for (const recipient of recipients) {
          const bodyText =
            `Assalamu Alaikum ${recipient.name},\n\n` +
            `${viewer.name} (${viewer.memberCode || 'Member'}) requested to reschedule your meeting.\n\n` +
            `Meeting: ${meeting.title}\n` +
            `Current Time: ${meeting.scheduledFor}\n` +
            `Note: ${note}\n\n` +
            `Please open your Committee Desk or Meetings page to reschedule or mark "Sorry, it's not possible".`;

          queueEmailNotification(draft, {
            type: 'meeting_scheduled',
            recipientEmail: recipient.email,
            recipientName: recipient.name,
            recipientUserId: recipient.id,
            subject,
            body: bodyText,
            relatedId: meeting.id,
          });
          if (recipient.email) {
            schedulerEmails.push({
              to: recipient.email,
              subject: `${EMAIL_BRAND_TAG} — ${subject}`,
              text: bodyText,
            });
          }
        }
      }

      updated = meeting;

      appendAuditLog(draft, {
        actor: viewer,
        action: decision === 'request_reschedule' ? 'MEETING_RESCHEDULE_REQUESTED' : 'MEETING_RSVP',
        resourceType: 'notification',
        resourceId: meeting.id,
        summary: `${viewer.name} RSVP'd "${decision}" for meeting "${meeting.title}"`,
        payload: {
          meetingId: meeting.id,
          decision,
          note: note || undefined,
          ...(createdRequest ? { rescheduleRequestId: createdRequest.id } : {}),
        },
      });
      return draft;
    });

    if (!updated) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    broadcastRealtimeEvent('meeting:updated', {
      meetingId: id,
      ...(createdRequest ? { rescheduleRequested: true } : {}),
    });
    if (schedulerEmails.length > 0) {
      broadcastRealtimeEvent('notification:created', {
        type: 'meeting_scheduled',
        rescheduleRequest: true,
        senderId: viewer.id,
      });
      void Promise.allSettled(
        schedulerEmails.map((email) =>
          sendEmail({
            to: email.to,
            subject: email.subject,
            text: email.text,
            category: 'general',
          })
        )
      ).catch((err) => {
        console.warn('[MeetingReschedule] Scheduler email dispatch error:', err);
      });
    }

    res.json({ meeting: updated, rescheduleRequest: createdRequest });
  } catch (err) {
    if (err instanceof Error && err.message === 'MEETING_NOT_OPEN') {
      res.status(409).json({ error: 'This meeting is no longer open for RSVPs.' });
      return;
    }
    if (err instanceof Error && err.message === 'MEETING_FORBIDDEN') {
      res.status(403).json({ error: 'You are not on the invitation list for this meeting.' });
      return;
    }
    console.error('Meeting RSVP error:', err);
    res.status(500).json({ error: 'Failed to record meeting RSVP.' });
  }
});

apiRouter.post(
  '/meetings/:id/reschedule-requests/:requestId/respond',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id, requestId } = req.params;
      const viewer = req.authUser!;
      const rawAction = String(req.body?.action || '').trim();
      const action = rawAction === 'reschedule' || rawAction === 'decline' ? rawAction : null;
      const resolutionNote = String(req.body?.resolutionNote || '').trim().slice(0, 500);
      const rawNewScheduledFor = String(req.body?.newScheduledFor || '').trim();

      if (!action) {
        res.status(400).json({ error: 'Action must be "reschedule" or "decline".' });
        return;
      }

      let normalizedNewScheduledFor: string | undefined;
      if (action === 'reschedule') {
        const parsedMs = Date.parse(rawNewScheduledFor);
        if (!rawNewScheduledFor || Number.isNaN(parsedMs)) {
          res.status(400).json({ error: 'Please provide a valid new date and time.' });
          return;
        }
        normalizedNewScheduledFor = new Date(parsedMs).toISOString();
      }

      let foundMeeting = false;
      let foundRequest = false;
      let forbidden = false;
      let updatedMeeting: CoopMeeting | null = null;
      let updatedRequest: import('../../types/cooperative.ts').MeetingRescheduleRequest | null = null;
      let notifiedCount = 0;
      const outgoingEmails: Array<{ to: string; subject: string; text: string }> = [];

      await updateDatabaseState((draft) => {
        draft.meetings = Array.isArray(draft.meetings) ? draft.meetings : [];
        const meeting = draft.meetings.find((m) => m.id === id);
        if (!meeting) return draft;
        foundMeeting = true;

        const isAdminActor = viewer.role === 'admin';
        const isScheduler = meeting.createdById === viewer.id;
        if (!isAdminActor && !isScheduler) {
          forbidden = true;
          return draft;
        }

        const requests = Array.isArray(meeting.rescheduleRequests)
          ? meeting.rescheduleRequests
          : [];
        const targetReq = requests.find((r) => r.id === requestId);
        if (!targetReq) return draft;
        foundRequest = true;

        const nowIso = new Date().toISOString();

        if (action === 'reschedule' && normalizedNewScheduledFor) {
          const previousScheduledFor = meeting.scheduledFor;
          meeting.scheduledFor = normalizedNewScheduledFor;
          if (normalizedNewScheduledFor !== previousScheduledFor) {
            delete meeting.reminder30SentAt;
            delete meeting.reminder30ForScheduledFor;
          }

          const finalNote =
            resolutionNote ||
            `Rescheduled in response to ${targetReq.requesterName}'s request.`;
          for (const r of requests) {
            if (r.id === targetReq.id || r.status === 'pending') {
              r.status = 'rescheduled';
              r.resolvedAt = nowIso;
              r.resolvedById = viewer.id;
              r.resolvedByName = viewer.name;
              r.newScheduledFor = normalizedNewScheduledFor;
              r.resolutionNote =
                r.id === targetReq.id
                  ? finalNote
                  : `Meeting rescheduled to ${normalizedNewScheduledFor}.`;
            }
          }
          meeting.rescheduleRequests = requests;
          updatedRequest = targetReq;

          const recipients = resolveMeetingRecipients(draft, meeting, viewer.id);
          const whereLabel = [meeting.platform, meeting.platformLink || meeting.locationOrLink]
            .filter(Boolean)
            .join(' · ');
          const subject = `Meeting rescheduled: ${meeting.title}`;
          for (const member of recipients) {
            const bodyText =
              `Assalamu Alaikum ${member.name},\n\n` +
              `${viewer.name} rescheduled "${meeting.title}".\n\n` +
              `New Time: ${normalizedNewScheduledFor}\n` +
              `Platform: ${whereLabel}\n` +
              (resolutionNote ? `Host Note: ${resolutionNote}\n` : '') +
              `\nPlease open Meetings to review the updated schedule and confirm your RSVP.`;

            queueEmailNotification(draft, {
              type: 'meeting_scheduled',
              recipientEmail: member.email,
              recipientName: member.name,
              recipientUserId: member.id,
              subject,
              body: bodyText,
              relatedId: meeting.id,
            });
            if (member.email) {
              outgoingEmails.push({
                to: member.email,
                subject: `${EMAIL_BRAND_TAG} — ${subject}`,
                text: bodyText,
              });
            }
          }
          notifiedCount = recipients.length;

          appendAuditLog(draft, {
            actor: viewer,
            action: 'MEETING_RESCHEDULE_APPROVED',
            resourceType: 'notification',
            resourceId: meeting.id,
            summary: `${viewer.name} rescheduled "${meeting.title}" to ${normalizedNewScheduledFor} (request by ${targetReq.requesterName})`,
            payload: {
              meetingId: meeting.id,
              requestId: targetReq.id,
              previousScheduledFor,
              newScheduledFor: normalizedNewScheduledFor,
              resolutionNote: resolutionNote || undefined,
              notifiedCount,
            },
          });
        } else {
          const finalNote =
            resolutionNote || "Sorry, it's not possible to reschedule this meeting.";
          targetReq.status = 'declined';
          targetReq.resolvedAt = nowIso;
          targetReq.resolvedById = viewer.id;
          targetReq.resolvedByName = viewer.name;
          targetReq.resolutionNote = finalNote;
          meeting.rescheduleRequests = requests;
          updatedRequest = targetReq;

          const requester = (draft.users || []).find(
            (u) => u.id === targetReq.requesterId && u.status === 'active'
          );
          if (requester) {
            const subject = `Reschedule update: ${meeting.title}`;
            const bodyText =
              `Assalamu Alaikum ${requester.name},\n\n` +
              `Regarding your reschedule request for "${meeting.title}" (${meeting.scheduledFor}):\n\n` +
              `Host Response: ${finalNote}\n\n` +
              `Please open Meetings for full schedule details.`;

            queueEmailNotification(draft, {
              type: 'meeting_scheduled',
              recipientEmail: requester.email,
              recipientName: requester.name,
              recipientUserId: requester.id,
              subject,
              body: bodyText,
              relatedId: meeting.id,
            });
            if (requester.email) {
              outgoingEmails.push({
                to: requester.email,
                subject: `${EMAIL_BRAND_TAG} — ${subject}`,
                text: bodyText,
              });
            }
            notifiedCount = 1;
          }

          appendAuditLog(draft, {
            actor: viewer,
            action: 'MEETING_RESCHEDULE_DECLINED',
            resourceType: 'notification',
            resourceId: meeting.id,
            summary: `${viewer.name} declined reschedule request by ${targetReq.requesterName} for "${meeting.title}"`,
            payload: {
              meetingId: meeting.id,
              requestId: targetReq.id,
              resolutionNote: finalNote,
            },
          });
        }

        updatedMeeting = meeting;
        return draft;
      });

      if (!foundMeeting) {
        res.status(404).json({ error: 'Meeting not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({
          error: 'Only the meeting scheduler or an admin can respond to reschedule requests.',
        });
        return;
      }
      if (!foundRequest) {
        res.status(404).json({ error: 'Reschedule request not found.' });
        return;
      }

      broadcastRealtimeEvent('meeting:updated', { meetingId: id });
      if (notifiedCount > 0) {
        broadcastRealtimeEvent('notification:created', {
          type: 'meeting_scheduled',
          senderId: viewer.id,
        });
      }
      if (outgoingEmails.length > 0) {
        void Promise.allSettled(
          outgoingEmails.map((email) =>
            sendEmail({
              to: email.to,
              subject: email.subject,
              text: email.text,
              category: 'general',
            })
          )
        ).catch((err) => {
          console.warn('[MeetingReschedule] Response email dispatch error:', err);
        });
      }

      res.json({
        meeting: updatedMeeting,
        request: updatedRequest,
        notifiedCount,
      });
    } catch (err) {
      console.error('Respond meeting reschedule error:', err);
      res.status(500).json({ error: 'Failed to respond to reschedule request.' });
    }
  }
);

apiRouter.patch(
  '/meetings/:id',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      const notifyMembers = Boolean(req.body?.notifyMembers);

      const stateForAuth = await loadDatabaseState();
      const effectiveAccess = getEffectiveMemberCommitteeAccess(stateForAuth, viewer);
      const roleFlags = {
        isAdmin: viewer.role === 'admin',
        isShuraMember: effectiveAccess.isShuraMember,
        isAccountsMember: effectiveAccess.isAccountsMember,
      };

      const rawTitle = req.body?.title !== undefined ? String(req.body.title).trim().slice(0, 160) : undefined;
      const rawAgenda = req.body?.agenda !== undefined ? String(req.body.agenda).trim().slice(0, 4000) : undefined;
      const rawScheduledFor =
        req.body?.scheduledFor !== undefined ? String(req.body.scheduledFor).trim() : undefined;
      const rawPlatform =
        req.body?.platform !== undefined ? stripCrlf(req.body.platform, 80) : undefined;
      const hasPlatformLink =
        req.body?.platformLink !== undefined || req.body?.locationOrLink !== undefined;
      const rawPlatformLink = hasPlatformLink
        ? stripCrlf(req.body?.platformLink ?? req.body?.locationOrLink, 480)
        : undefined;

      if (rawTitle !== undefined && !rawTitle) {
        res.status(400).json({ error: 'Meeting title cannot be empty.' });
        return;
      }
      if (rawPlatformLink !== undefined) {
        if (!rawPlatformLink) {
          res.status(400).json({ error: 'Meeting link or venue cannot be empty.' });
          return;
        }
        if (/^(javascript|data|vbscript|file):/i.test(rawPlatformLink)) {
          res.status(400).json({ error: 'Meeting link uses an unsupported URL scheme.' });
          return;
        }
      }

      let normalizedScheduledFor: string | undefined;
      if (rawScheduledFor !== undefined) {
        const parsedMs = Date.parse(rawScheduledFor);
        if (!rawScheduledFor || Number.isNaN(parsedMs)) {
          res.status(400).json({ error: 'Meeting date/time is invalid.' });
          return;
        }
        normalizedScheduledFor = new Date(parsedMs).toISOString();
      }

      const validAudiences: readonly MeetingAudience[] = [
        'all_members',
        'shura_committee',
        'accounts_committee',
        'accounts_and_shura',
      ];
      const rawAudience =
        typeof req.body?.audience === 'string' && req.body.audience.trim()
          ? req.body.audience.trim()
          : undefined;
      if (rawAudience !== undefined) {
        if (!validAudiences.includes(rawAudience as MeetingAudience)) {
          res.status(400).json({ error: 'Invalid meeting audience.' });
          return;
        }
        if (!roleFlags.isAdmin && !isMeetingAudienceAllowed(rawAudience as MeetingAudience, roleFlags)) {
          res.status(403).json({
            error: 'You do not have permission to mention this meeting audience.',
          });
          return;
        }
      }

      const clearAgendaPdf = Boolean(req.body?.clearAgendaPdf);
      const rawAgendaPdfUrl =
        req.body?.agendaPdfUrl !== undefined ? String(req.body.agendaPdfUrl || '').trim() : undefined;
      const rawAgendaPdfName =
        req.body?.agendaPdfName !== undefined ? String(req.body.agendaPdfName || '').trim() : undefined;
      const rawAgendaPdfFileId =
        req.body?.agendaPdfFileId !== undefined
          ? stripCrlf(req.body.agendaPdfFileId || '', 120)
          : undefined;

      let nextAgendaPdfUrl: string | undefined;
      let nextAgendaPdfName: string | undefined;
      let nextAgendaPdfFileId: string | undefined;
      if (!clearAgendaPdf && rawAgendaPdfUrl) {
        const imagekitCfg = getImageKitConfig();
        const isTrustedImageKit = isImageKitUrl(rawAgendaPdfUrl, imagekitCfg?.urlEndpoint);
        const isTrustedLocalPdf = /^\/api\/uploads\/[a-zA-Z0-9._-]+\.pdf$/i.test(rawAgendaPdfUrl);
        if (!isSafeUploadedUrl(rawAgendaPdfUrl) || (!isTrustedImageKit && !isTrustedLocalPdf)) {
          res.status(400).json({
            error: 'Agenda PDF URL must come from ImageKit.io or cooperative storage.',
          });
          return;
        }
        const safeUrlBasename = path.basename(rawAgendaPdfUrl.split('?')[0]);
        const safeDisplayName = path
          .basename(stripCrlf(rawAgendaPdfName || safeUrlBasename || 'meeting-agenda.pdf', 180))
          .replace(/[<>:"/\\|?*]/g, '_')
          .trim();
        if (!/\.pdf$/i.test(safeUrlBasename) && !/\.pdf$/i.test(safeDisplayName)) {
          res.status(400).json({ error: 'Agenda attachment must be a PDF document.' });
          return;
        }
        nextAgendaPdfUrl = rawAgendaPdfUrl;
        nextAgendaPdfName = safeDisplayName || 'meeting-agenda.pdf';
        if (rawAgendaPdfFileId) nextAgendaPdfFileId = rawAgendaPdfFileId;
      }

      const hasAssigneeField = req.body?.minutesAssigneeId !== undefined;
      const rawMinutesAssigneeId =
        hasAssigneeField && typeof req.body?.minutesAssigneeId === 'string'
          ? req.body.minutesAssigneeId.trim()
          : '';

      let found = false;
      let forbidden = false;
      let updated: CoopMeeting | null = null;
      let notifiedCount = 0;

      await updateDatabaseState((draft) => {
        draft.meetings = Array.isArray(draft.meetings) ? draft.meetings : [];
        const target = draft.meetings.find((m) => m.id === id);
        if (!target) return draft;
        found = true;

        const isAdminActor = viewer.role === 'admin';
        const isScheduler = target.createdById === viewer.id;
        if (!isAdminActor && !isScheduler) {
          forbidden = true;
          return draft;
        }

        const previousScheduledFor = target.scheduledFor;
        if (rawTitle !== undefined) target.title = rawTitle;
        if (rawAgenda !== undefined) target.agenda = rawAgenda || 'Regular cooperative treasury & member review session.';
        if (normalizedScheduledFor !== undefined) {
          target.scheduledFor = normalizedScheduledFor;
          if (normalizedScheduledFor !== previousScheduledFor) {
            delete target.reminder30SentAt;
            delete target.reminder30ForScheduledFor;
          }
        }
        if (rawPlatform !== undefined) {
          if (rawPlatform) target.platform = rawPlatform;
          else delete target.platform;
        }
        if (rawPlatformLink !== undefined) {
          target.platformLink = rawPlatformLink;
          target.locationOrLink = rawPlatformLink;
        }
        if (rawAudience !== undefined) {
          target.audience = rawAudience as MeetingAudience;
          delete target.audienceMemberIds;
        }
        if (clearAgendaPdf) {
          delete target.agendaPdfUrl;
          delete target.agendaPdfName;
          delete target.agendaPdfFileId;
        } else if (nextAgendaPdfUrl) {
          target.agendaPdfUrl = nextAgendaPdfUrl;
          target.agendaPdfName = nextAgendaPdfName;
          if (nextAgendaPdfFileId) target.agendaPdfFileId = nextAgendaPdfFileId;
          else delete target.agendaPdfFileId;
        }
        if (hasAssigneeField) {
          if (!rawMinutesAssigneeId) {
            delete target.minutesAssigneeId;
            delete target.minutesAssigneeName;
          } else {
            const assignee = (draft.users || []).find(
              (u) => u.id === rawMinutesAssigneeId && u.status === 'active'
            );
            if (assignee) {
              target.minutesAssigneeId = assignee.id;
              target.minutesAssigneeName = assignee.name;
            }
          }
        }

        const effectiveAudience = target.audience || 'all_members';
        const audienceLabel = getMeetingAudienceLabel(effectiveAudience);

        if (notifyMembers) {
          const recipients = resolveMeetingRecipients(draft, target, viewer.id);
          const whereLabel = [target.platform, target.platformLink || target.locationOrLink]
            .filter(Boolean)
            .join(' · ');
          const agendaPdfLine = target.agendaPdfUrl
            ? `\nAgenda PDF: ${target.agendaPdfUrl}`
            : '';
          recipients.forEach((member) => {
            queueEmailNotification(draft, {
              type: 'meeting_scheduled',
              recipientEmail: member.email,
              recipientName: member.name,
              recipientUserId: member.id,
              subject: `Meeting updated: ${target.title}`,
              body: `Assalamu Alaikum ${member.name},\n\n${viewer.name} updated the scheduled meeting for ${audienceLabel}.\n\nTitle: ${target.title}\nWhen: ${target.scheduledFor}\nPlatform: ${whereLabel}\nAgenda: ${target.agenda}${agendaPdfLine}\n\nPlease open Meetings to review the updated schedule and confirm your RSVP.`,
              relatedId: target.id,
            });
          });
          notifiedCount = recipients.length;
        }

        appendAuditLog(draft, {
          actor: viewer,
          action: 'MEETING_UPDATED',
          resourceType: 'notification',
          resourceId: target.id,
          summary: `${viewer.name} updated meeting "${target.title}"${notifyMembers ? ` and resent notifications (${notifiedCount})` : ''}`,
          payload: {
            meetingId: target.id,
            title: target.title,
            scheduledFor: target.scheduledFor,
            audience: effectiveAudience,
            notifyMembers,
            notifiedCount,
          },
        });

        updated = target;
        return draft;
      });

      if (!found) {
        res.status(404).json({ error: 'Meeting not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({ error: 'Only the meeting scheduler or an admin can edit this meeting.' });
        return;
      }

      broadcastRealtimeEvent('meeting:updated', {
        meetingId: id,
        status: (updated as CoopMeeting | null)?.status,
      });
      if (notifyMembers && notifiedCount > 0) {
        broadcastRealtimeEvent('notification:created', {
          type: 'meeting_scheduled',
          audience: (updated as CoopMeeting | null)?.audience,
          senderId: viewer.id,
        });
      }
      res.json({ meeting: updated, notifiedCount });
    } catch (err) {
      console.error('Update meeting error:', err);
      res.status(500).json({ error: 'Failed to update meeting.' });
    }
  }
);

apiRouter.delete(
  '/meetings/:id',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      let found = false;
      let forbidden = false;

      await updateDatabaseState((draft) => {
        draft.meetings = Array.isArray(draft.meetings) ? draft.meetings : [];
        const idx = draft.meetings.findIndex((m) => m.id === id);
        if (idx < 0) return draft;
        found = true;

        const target = draft.meetings[idx];
        const isAdminActor = viewer.role === 'admin';
        const isScheduler = target.createdById === viewer.id;
        if (!isAdminActor && !isScheduler) {
          forbidden = true;
          return draft;
        }

        draft.meetings.splice(idx, 1);

        appendAuditLog(draft, {
          actor: viewer,
          action: 'MEETING_DELETED',
          resourceType: 'notification',
          resourceId: target.id,
          summary: `${viewer.name} deleted meeting "${target.title}"`,
          payload: {
            meetingId: target.id,
            title: target.title,
            scheduledFor: target.scheduledFor,
            status: target.status,
          },
        });
        return draft;
      });

      if (!found) {
        res.status(404).json({ error: 'Meeting not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({ error: 'Only the meeting scheduler or an admin can delete this meeting.' });
        return;
      }

      broadcastRealtimeEvent('meeting:updated', { meetingId: id, deleted: true });
      res.json({ ok: true, deletedId: id });
    } catch (err) {
      console.error('Delete meeting error:', err);
      res.status(500).json({ error: 'Failed to delete meeting.' });
    }
  }
);

apiRouter.patch(
  '/meetings/:id/status',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      const status = req.body?.status;
      const notifyMembers = Boolean(req.body?.notifyMembers);
      if (!['scheduled', 'completed', 'cancelled'].includes(status)) {
        res.status(400).json({ error: 'Invalid meeting status.' });
        return;
      }

      let found = false;
      let forbidden = false;
      let updated: CoopMeeting | null = null;
      let notifiedCount = 0;

      await updateDatabaseState((draft) => {
        draft.meetings = Array.isArray(draft.meetings) ? draft.meetings : [];
        const target = draft.meetings.find((m) => m.id === id);
        if (!target) return draft;
        found = true;

        const isAdminActor = viewer.role === 'admin';
        const isScheduler = target.createdById === viewer.id;
        if (!isAdminActor && !isScheduler) {
          forbidden = true;
          return draft;
        }

        const previousStatus = target.status;
        target.status = status;
        if (status === 'completed' && !target.completedAt) {
          target.completedAt = new Date().toISOString();
        }
        if (status === 'scheduled') {
          delete target.completedAt;
          if (previousStatus !== 'scheduled') {
            delete target.reminder30SentAt;
            delete target.reminder30ForScheduledFor;
          }
        }

        if (notifyMembers) {
          const recipients = resolveMeetingRecipients(draft, target, viewer.id);

          const whereLabel = [target.platform, target.platformLink || target.locationOrLink]
            .filter(Boolean)
            .join(' · ');
          const subject =
            status === 'cancelled'
              ? `Meeting cancelled: ${target.title}`
              : status === 'completed'
                ? `Meeting completed: ${target.title}`
                : `Meeting rescheduled / reopened: ${target.title}`;
          const messageBody = (memberName: string) =>
            status === 'cancelled'
              ? `Assalamu Alaikum ${memberName},\n\n${viewer.name} cancelled the following scheduled meeting.\n\nTitle: ${target.title}\nOriginal Time: ${target.scheduledFor}\nPlatform: ${whereLabel}\n\nPlease check Meetings for any future updates.`
              : `Assalamu Alaikum ${memberName},\n\n${viewer.name} updated the status of "${target.title}" to ${status}.\n\nWhen: ${target.scheduledFor}\nPlatform: ${whereLabel}\n\nPlease open Meetings for details.`;

          recipients.forEach((member) => {
            queueEmailNotification(draft, {
              type: 'meeting_scheduled',
              recipientEmail: member.email,
              recipientName: member.name,
              recipientUserId: member.id,
              subject,
              body: messageBody(member.name),
              relatedId: target.id,
            });
          });
          notifiedCount = recipients.length;
        }

        appendAuditLog(draft, {
          actor: viewer,
          action: status === 'cancelled' ? 'MEETING_CANCELLED' : 'MEETING_STATUS_UPDATED',
          resourceType: 'notification',
          resourceId: target.id,
          summary: `${viewer.name} marked meeting "${target.title}" as ${status}${notifyMembers ? ` and notified ${notifiedCount} member(s)` : ''}`,
          payload: { meetingId: target.id, status, notifyMembers, notifiedCount },
        });

        updated = target;
        return draft;
      });

      if (!found) {
        res.status(404).json({ error: 'Meeting not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({
          error: 'Only the meeting scheduler or an admin can update meeting status.',
        });
        return;
      }

      broadcastRealtimeEvent('meeting:updated', { meetingId: id, status });
      if (notifyMembers && notifiedCount > 0) {
        broadcastRealtimeEvent('notification:created', {
          type: 'meeting_scheduled',
          audience: (updated as CoopMeeting | null)?.audience,
          senderId: viewer.id,
        });
      }
      res.json({ meeting: updated, notifiedCount });
    } catch (err) {
      console.error('Update meeting status error:', err);
      res.status(500).json({ error: 'Failed to update meeting status.' });
    }
  }
);

apiRouter.patch(
  '/meetings/:id/attendance',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const actor = req.authUser;
      if (!actor) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const rawAttended = Array.isArray(req.body?.attendedMemberIds)
        ? req.body.attendedMemberIds
        : null;
      if (!rawAttended) {
        res.status(400).json({ error: 'attendedMemberIds must be an array.' });
        return;
      }

      const requestedIds = Array.from(
        new Set<string>(
          rawAttended
            .map((v: unknown) => (typeof v === 'string' ? v.trim() : ''))
            .filter(Boolean)
        )
      ).slice(0, 500);

      let found = false;
      let forbidden = false;
      let updated: CoopMeeting | null = null;

      await updateDatabaseState((draft) => {
        draft.meetings = Array.isArray(draft.meetings) ? draft.meetings : [];
        const target = draft.meetings.find((m) => m.id === id);
        if (!target) return draft;
        found = true;

        const isScheduler = target.createdById === actor.id;
        const isAdminActor = actor.role === 'admin';
        const isMinutesAssignee = Boolean(
          target.minutesAssigneeId && target.minutesAssigneeId === actor.id
        );
        if (!isScheduler && !isAdminActor && !isMinutesAssignee) {
          forbidden = true;
          return draft;
        }

        const activeIds = new Set(
          (draft.users || []).filter((u) => u.status === 'active').map((u) => u.id)
        );
        const validIds = requestedIds.filter((uid) => activeIds.has(uid));
        target.attendedMemberIds = validIds;
        target.attendeesCount = validIds.length;
        updated = target;

        appendAuditLog(draft, {
          actor,
          action: 'MEETING_ATTENDANCE_UPDATED',
          resourceType: 'notification',
          resourceId: target.id,
          summary: `${actor.name} updated attendance (${validIds.length} members) for "${target.title}"`,
          payload: { meetingId: target.id, attendeesCount: validIds.length },
        });
        return draft;
      });

      if (!found) {
        res.status(404).json({ error: 'Meeting not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({
          error: 'Only the meeting scheduler, assigned minutes taker, or an admin can update attendance.',
        });
        return;
      }

      broadcastRealtimeEvent('meeting:updated', { meetingId: id });
      res.json({ meeting: updated });
    } catch (err) {
      console.error('Update meeting attendance error:', err);
      res.status(500).json({ error: 'Failed to update meeting attendance.' });
    }
  }
);

apiRouter.patch(
  '/meetings/:id/minutes',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const actor = req.authUser;
      if (!actor) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (actor.status !== 'active') {
        res.status(403).json({ error: 'Only active members can record meeting minutes.' });
        return;
      }

      const minutes = typeof req.body?.minutes === 'string' ? req.body.minutes.trim() : '';
      const keyDecisions =
        typeof req.body?.keyDecisions === 'string' ? req.body.keyDecisions.trim() : '';
      const actionItems =
        typeof req.body?.actionItems === 'string' ? req.body.actionItems.trim() : '';
      const markCompleted = Boolean(req.body?.markCompleted);
      const rawAttendees = req.body?.attendeesCount;
      const hasRawAttendedList = Array.isArray(req.body?.attendedMemberIds);
      let attendeesCount: number | undefined;

      if (rawAttendees !== undefined && rawAttendees !== null && rawAttendees !== '') {
        const parsed = Number(rawAttendees);
        if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10000) {
          res.status(400).json({ error: 'Attendance count must be a valid non-negative integer.' });
          return;
        }
        attendeesCount = parsed;
      }

      if (!minutes) {
        res.status(400).json({ error: 'Meeting minutes are required.' });
        return;
      }
      if (minutes.length > 10000) {
        res.status(400).json({ error: 'Meeting minutes must be 10,000 characters or fewer.' });
        return;
      }
      if (keyDecisions.length > 4000) {
        res.status(400).json({ error: 'Key decisions must be 4,000 characters or fewer.' });
        return;
      }
      if (actionItems.length > 4000) {
        res.status(400).json({ error: 'Action items must be 4,000 characters or fewer.' });
        return;
      }

      let found = false;
      let forbidden = false;
      let cancelled = false;
      let updated: CoopMeeting | null = null;

      await updateDatabaseState((draft) => {
        draft.meetings = Array.isArray(draft.meetings) ? draft.meetings : [];
        const target = draft.meetings.find((m) => m.id === id);
        if (!target) return draft;
        found = true;

        if (target.status === 'cancelled') {
          cancelled = true;
          return draft;
        }

        const isAdminActor = actor.role === 'admin';
        const canFinalize = canUserFinalizeMeetingMinutes(target, actor.id, isAdminActor);
        if (!canUserWriteMeetingMinutes(target, actor.id, isAdminActor)) {
          forbidden = true;
          return draft;
        }

        const nowIso = new Date().toISOString();

        // Preserve any legacy single-author minutes entry before appending a new author
        const entries: MeetingMinutesEntry[] = Array.isArray(target.minutesEntries)
          ? [...target.minutesEntries]
          : [];
        if (entries.length === 0 && target.minutes && target.minutes.trim()) {
          entries.push({
            id: `legacy-${target.id}`,
            authorId: target.minutesRecordedById || 'legacy',
            authorName: target.minutesRecordedByName || 'Meeting Recorder',
            minutes: target.minutes.trim(),
            ...(target.keyDecisions ? { keyDecisions: target.keyDecisions } : {}),
            ...(target.actionItems ? { actionItems: target.actionItems } : {}),
            recordedAt: target.minutesRecordedAt || target.createdAt,
          });
        }

        // Upsert this actor's own entry so multiple attended members each keep a named header
        const existingIdx = entries.findIndex((entry) => entry.authorId === actor.id);
        if (existingIdx >= 0) {
          entries[existingIdx] = {
            ...entries[existingIdx],
            authorName: actor.name,
            ...(actor.memberCode ? { authorCode: actor.memberCode } : {}),
            minutes,
            keyDecisions: keyDecisions || undefined,
            actionItems: actionItems || undefined,
            updatedAt: nowIso,
          };
        } else {
          entries.push({
            id: `min-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            authorId: actor.id,
            authorName: actor.name,
            ...(actor.memberCode ? { authorCode: actor.memberCode } : {}),
            minutes,
            ...(keyDecisions ? { keyDecisions } : {}),
            ...(actionItems ? { actionItems } : {}),
            recordedAt: nowIso,
          });
        }

        target.minutesEntries = entries;
        target.minutes = buildLegacyMinutesSummaryFromEntries(entries);
        // Keep top-level keyDecisions/actionItems synced with combined or latest when single
        if (entries.length === 1) {
          target.keyDecisions = entries[0].keyDecisions || undefined;
          target.actionItems = entries[0].actionItems || undefined;
        } else {
          const allDecisions = entries
            .filter((e) => e.keyDecisions && e.keyDecisions.trim())
            .map((e) => `[${e.authorName}] ${e.keyDecisions!.trim()}`)
            .join('\n');
          const allActions = entries
            .filter((e) => e.actionItems && e.actionItems.trim())
            .map((e) => `[${e.authorName}] ${e.actionItems!.trim()}`)
            .join('\n');
          target.keyDecisions = allDecisions || undefined;
          target.actionItems = allActions || undefined;
        }

        target.minutesRecordedById = actor.id;
        target.minutesRecordedByName = actor.name;
        target.minutesRecordedAt = nowIso;

        if (canFinalize) {
          if (hasRawAttendedList) {
            const activeIds = new Set(
              (draft.users || []).filter((u) => u.status === 'active').map((u) => u.id)
            );
            const cleanIds = Array.from(
              new Set<string>(
                (req.body.attendedMemberIds as unknown[])
                  .map((v) => (typeof v === 'string' ? v.trim() : ''))
                  .filter((uid) => uid && activeIds.has(uid))
              )
            ).slice(0, 500);
            target.attendedMemberIds = cleanIds;
            target.attendeesCount = attendeesCount ?? cleanIds.length;
          } else if (attendeesCount !== undefined) {
            target.attendeesCount = attendeesCount;
          }
          if (markCompleted) {
            target.status = 'completed';
            target.completedAt = target.completedAt || nowIso;
          }
        }

        appendAuditLog(draft, {
          actor,
          action: 'MEETING_MINUTES_SAVED',
          resourceType: 'notification',
          resourceId: target.id,
          summary: `${actor.name} ${existingIdx >= 0 ? 'updated' : 'added'} minutes for "${target.title}" (${entries.length} author${entries.length === 1 ? '' : 's'})`,
          payload: {
            meetingId: target.id,
            authorCount: entries.length,
            completed: target.status === 'completed',
          },
        });

        updated = target;
        return draft;
      });

      if (!found) {
        res.status(404).json({ error: 'Meeting not found.' });
        return;
      }
      if (cancelled) {
        res.status(409).json({ error: 'Cannot record minutes for a cancelled meeting.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({
          error:
            'Only attended members, the assigned minutes taker, the meeting scheduler, or an admin can record meeting minutes.',
        });
        return;
      }

      broadcastRealtimeEvent('meeting:updated', {
        meetingId: id,
        status: (updated as CoopMeeting | null)?.status,
      });
      res.json({ meeting: updated });
    } catch (err) {
      console.error('Save meeting minutes error:', err);
      res.status(500).json({ error: 'Failed to save meeting minutes.' });
    }
  }
);

apiRouter.patch(
  '/meetings/:id/minutes-assignee',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const actor = req.authUser;
      if (!actor) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const rawAssigneeId =
        typeof req.body?.minutesAssigneeId === 'string'
          ? req.body.minutesAssigneeId.trim()
          : '';

      let found = false;
      let forbidden = false;
      let invalidAssignee = false;
      let updated: CoopMeeting | null = null;

      await updateDatabaseState((draft) => {
        draft.meetings = Array.isArray(draft.meetings) ? draft.meetings : [];
        const target = draft.meetings.find((m) => m.id === id);
        if (!target) return draft;
        found = true;

        const isScheduler = target.createdById === actor.id;
        const isAdminActor = actor.role === 'admin';
        if (!isScheduler && !isAdminActor) {
          forbidden = true;
          return draft;
        }

        if (!rawAssigneeId) {
          delete target.minutesAssigneeId;
          delete target.minutesAssigneeName;
          updated = target;
          return draft;
        }

        const member = (draft.users || []).find(
          (u) => u.id === rawAssigneeId && u.status === 'active'
        );
        if (!member) {
          invalidAssignee = true;
          return draft;
        }

        target.minutesAssigneeId = member.id;
        target.minutesAssigneeName = member.name;
        updated = target;
        return draft;
      });

      if (!found) {
        res.status(404).json({ error: 'Meeting not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({
          error: 'Only the meeting scheduler or an admin can assign a minutes taker.',
        });
        return;
      }
      if (invalidAssignee) {
        res.status(400).json({ error: 'Selected member is not active or does not exist.' });
        return;
      }

      broadcastRealtimeEvent('meeting:updated', {
        meetingId: id,
        status: (updated as CoopMeeting | null)?.status,
      });
      res.json({ meeting: updated });
    } catch (err) {
      console.error('Assign meeting minutes taker error:', err);
      res.status(500).json({ error: 'Failed to assign minutes taker.' });
    }
  }
);

}

