import type { Router } from 'express';
import {
  appendAuditLog,
  broadcastRealtimeEvent,
  computeRequiredApprovals,
  computeSha256Hash,
  dispatchTransactionEmails,
  hydrateHalalProjectForViewer,
  isAdminOnlyUser,
  isContributionOnOrAfterProjectStart,
  loadDatabaseState,
  queueEmailNotification,
  requireAuth,
  requireGovernanceAccess,
  resolveProjectStartDate,
  round2,
  updateDatabaseState,
  type AuthenticatedRequest,
  type HalalProject,
  type ProfitDistributionAllocation,
  type ProfitDistributionRecord,
  type TransactionEmailSummaryInput,
} from './shared.ts';

export function registerHalalProjectRoutes(apiRouter: Router): void {
// ---------------------------------------------------------------------------
// 5. Halal Investment Projects (Post-Maturity Deployment)
// ---------------------------------------------------------------------------

apiRouter.get('/halal-projects', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const state = await loadDatabaseState();
    const viewer = req.authUser!;
    res.json({
      projects: state.halalProjects.map((project) => hydrateHalalProjectForViewer(project, viewer)),
    });
  } catch (err) {
    console.error('Halal projects error:', err);
    res.status(500).json({ error: 'Failed to load Halal projects.' });
  }
});

apiRouter.post(
  '/halal-projects',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const title = String(req.body?.title || '').trim();
      const sector = String(req.body?.sector || '').trim();
      const shariahStructure = req.body?.shariahStructure as HalalProject['shariahStructure'];
      const targetAllocation = Number(req.body?.targetAllocation);
      const projectedAnnualReturn = String(req.body?.projectedAnnualReturn || '').trim();
      const riskTier = (req.body?.riskTier as HalalProject['riskTier']) || 'Balanced';
      const shariahScholarNote = String(req.body?.shariahScholarNote || '').trim();

      if (!title || !sector || !['Mudarabah', 'Musharakah', 'Murabahah'].includes(shariahStructure)) {
        res.status(400).json({ error: 'Valid project title, sector, and Shariah structure are required.' });
        return;
      }
      if (!Number.isFinite(targetAllocation) || targetAllocation <= 0) {
        res.status(400).json({ error: 'Target allocation must be greater than zero.' });
        return;
      }

      const viewer = req.authUser!;
      let project!: HalalProject;

      await updateDatabaseState((draft) => {
        const { activeVoters, requiredApprovals } = computeRequiredApprovals(draft);
        project = {
          id: `halal-proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title,
          sector,
          shariahStructure,
          targetAllocation,
          projectedAnnualReturn: projectedAnnualReturn || '10% – 13% p.a.',
          riskTier,
          status: 'proposed',
          shariahScholarNote: shariahScholarNote || 'Submitted for 75% member placement vote.',
          createdAt: new Date().toISOString(),
          votingStatus: 'open',
          votes: [],
          requiredApprovals,
          totalEligibleVoters: activeVoters,
          voteResultRevealed: false,
          proposedBy: viewer.name,
        };

        draft.halalProjects.unshift(project);
        appendAuditLog(draft, {
          actor: viewer,
          action: 'HALAL_PROJECT_PROPOSED',
          resourceType: 'halal_project',
          resourceId: project.id,
          summary: `${viewer.name} proposed investment placement "${title}" (${shariahStructure}) for secret member ballot`,
          payload: {
            projectId: project.id,
            shariahStructure,
            targetAllocation,
            requiredApprovals,
            totalEligibleVoters: activeVoters,
          },
        });
        return draft;
      });

      broadcastRealtimeEvent('investment:created', { projectId: project.id });
      broadcastRealtimeEvent('audit:updated', {
        action: 'HALAL_PROJECT_CREATED',
        resourceType: 'investment',
        resourceId: project.id,
      });
      res.status(201).json({ project: hydrateHalalProjectForViewer(project, viewer) });
    } catch (err) {
      console.error('Create Halal project error:', err);
      res.status(500).json({ error: 'Failed to create Halal project.' });
    }
  }
);

apiRouter.post('/halal-projects/:id/vote', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const rawDecision = String(req.body?.decision || '').toLowerCase();
    const decision = rawDecision === 'yes' ? 'yes' : rawDecision === 'no' ? 'no' : null;
    const comment = String(req.body?.comment || '').trim();

    if (!decision) {
      res.status(400).json({ error: 'Vote decision must be "yes" or "no".' });
      return;
    }

    const viewer = req.authUser!;
    if (viewer.role === 'admin') {
      res.status(403).json({
        error: 'Administrator accounts inspect audit ballots only and do not cast member votes.',
      });
      return;
    }
    let updatedProject: HalalProject | null = null;

    await updateDatabaseState((draft) => {
      const project = draft.halalProjects.find((p) => p.id === id);
      if (!project) return draft;

      if (project.votingStatus !== 'open' || project.voteResultRevealed) {
        throw new Error('PLACEMENT_VOTING_CLOSED');
      }
      if (project.votes.some((v) => v.voterId === viewer.id)) {
        throw new Error('PLACEMENT_ALREADY_VOTED');
      }

      const { activeVoters, requiredApprovals } = computeRequiredApprovals(draft);
      project.totalEligibleVoters = activeVoters;
      project.requiredApprovals = requiredApprovals;

      const castAt = new Date().toISOString();
      project.votes.push({
        voterId: viewer.id,
        voterName: viewer.name,
        voterRole: viewer.role,
        decision,
        comment: comment || undefined,
        castAt,
        signatureHash: computeSha256Hash({
          projectId: project.id,
          voterId: viewer.id,
          decision,
          castAt,
        }),
      });
      project.voteResultRevealed = false;
      updatedProject = project;

      appendAuditLog(draft, {
        actor: viewer,
        action: 'INVESTMENT_VOTE_CAST',
        resourceType: 'vote',
        resourceId: project.id,
        summary: `An anonymized verified ballot was recorded on Halal project "${project.title}" (${project.votes.length} total ballots)`,
        payload: {
          projectId: project.id,
          decision,
          totalVotesCast: project.votes.length,
        },
      });

      return draft;
    });

    if (!updatedProject) {
      res.status(404).json({ error: 'Investment placement proposal not found.' });
      return;
    }

    broadcastRealtimeEvent('investment:voted', { projectId: id });
    broadcastRealtimeEvent('audit:updated', {
      action: 'INVESTMENT_VOTE_CAST',
      resourceType: 'vote',
      resourceId: id,
    });
    res.json({ project: hydrateHalalProjectForViewer(updatedProject, viewer) });
  } catch (err) {
    if (err instanceof Error && err.message === 'PLACEMENT_VOTING_CLOSED') {
      res.status(409).json({ error: 'Voting has already closed for this investment placement.' });
      return;
    }
    if (err instanceof Error && err.message === 'PLACEMENT_ALREADY_VOTED') {
      res.status(409).json({ error: 'You have already voted on this investment placement.' });
      return;
    }
    console.error('Placement vote error:', err);
    res.status(500).json({ error: 'Failed to record placement vote.' });
  }
});

apiRouter.post(
  '/halal-projects/:id/reveal',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      let updatedProject: HalalProject | null = null;

      await updateDatabaseState((draft) => {
        const project = draft.halalProjects.find((p) => p.id === id);
        if (!project) return draft;
        if (project.votingStatus !== 'open') {
          throw new Error('PLACEMENT_VOTING_CLOSED');
        }

        const now = new Date().toISOString();
        const yesCount = project.votes.filter((v) => v.decision === 'yes').length;
        const noCount = project.votes.filter((v) => v.decision === 'no').length;
        const passed = yesCount >= project.requiredApprovals;

        project.voteResultRevealed = true;
        project.revealedAt = now;
        project.revealedBy = viewer.name;
        if (passed) {
          project.votingStatus = 'approved';
          project.status = 'vetted';
          project.approvedAt = now;
        } else {
          project.votingStatus = 'rejected';
        }
        updatedProject = project;

        appendAuditLog(draft, {
          actor: viewer,
          action: 'HALAL_PROJECT_VOTE_REVEALED',
          resourceType: 'halal_project',
          resourceId: project.id,
          summary: `${viewer.name} stopped voting and revealed results for "${project.title}": ${yesCount} yes, ${noCount} no -> ${project.votingStatus}`,
          payload: {
            projectId: project.id,
            yesCount,
            noCount,
            votingStatus: project.votingStatus,
          },
        });
        return draft;
      });

      if (!updatedProject) {
        res.status(404).json({ error: 'Halal investment project not found.' });
        return;
      }

      broadcastRealtimeEvent('investment:voted', { projectId: id });
      broadcastRealtimeEvent('audit:updated', {
        action: 'HALAL_PROJECT_VOTE_REVEALED',
        resourceType: 'halal_project',
        resourceId: id,
      });
      res.json({ project: hydrateHalalProjectForViewer(updatedProject, viewer) });
    } catch (err) {
      if (err instanceof Error && err.message === 'PLACEMENT_VOTING_CLOSED') {
        res.status(409).json({ error: 'Voting is already closed on this Halal project.' });
        return;
      }
      console.error('Reveal halal vote error:', err);
      res.status(500).json({ error: 'Failed to reveal Halal project vote results.' });
    }
  }
);

apiRouter.post(
  '/halal-projects/:id/distribute',
  requireAuth,
  requireGovernanceAccess,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const viewer = req.authUser!;
      const periodLabel = String(req.body?.periodLabel || '').trim();
      const realizedProfit = Number(req.body?.realizedProfit);
      const coopSharePct = Number(req.body?.coopSharePct ?? 70);

      if (!periodLabel || periodLabel.length < 2) {
        res.status(400).json({ error: 'Provide a distribution period label (e.g. Q1 2029).' });
        return;
      }
      if (!Number.isFinite(realizedProfit) || realizedProfit <= 0) {
        res.status(400).json({ error: 'Realized profit must be greater than zero.' });
        return;
      }
      if (!Number.isFinite(coopSharePct) || coopSharePct <= 0 || coopSharePct > 100) {
        res.status(400).json({ error: 'Cooperative share percentage must be between 1 and 100.' });
        return;
      }

      let updatedProject: HalalProject | null = null;
      await updateDatabaseState((draft) => {
        const project = draft.halalProjects.find((p) => p.id === id);
        if (!project) return draft;
        if (project.votingStatus !== 'approved' && project.status === 'proposed') {
          throw new Error('PROJECT_NOT_VETTED');
        }

        const projectStartDate = resolveProjectStartDate(draft.fundConfig);
        const activeUsers = draft.users.filter(
          (u) => u.status === 'active' && !isAdminOnlyUser(u)
        );
        const approvedContribs = draft.contributions.filter(
          (c) =>
            c.status === 'approved' && isContributionOnOrAfterProjectStart(c, projectStartDate)
        );
        const userTotals = activeUsers.map((u) => ({
          user: u,
          contributed: round2(
            approvedContribs
              .filter((c) => c.userId === u.id)
              .reduce((sum, c) => sum + c.amount, 0)
          ),
        }));

        const totalCapitalWeight = round2(userTotals.reduce((s, item) => s + item.contributed, 0));
        const distributablePool = round2(realizedProfit * (coopSharePct / 100));

        let allocations: ProfitDistributionAllocation[] = [];
        if (totalCapitalWeight > 0) {
          allocations = userTotals
            .filter((item) => item.contributed > 0)
            .map((item) => {
              const weight = item.contributed / totalCapitalWeight;
              return {
                userId: item.user.id,
                memberName: item.user.name,
                memberCode: item.user.memberCode,
                contributionWeightPct: Math.round(weight * 10000) / 100,
                payoutAmount: round2(distributablePool * weight),
              };
            })
            .sort((a, b) => b.payoutAmount - a.payoutAmount);
        } else if (activeUsers.length > 0) {
          const equalWeight = 1 / activeUsers.length;
          allocations = activeUsers.map((u) => ({
            userId: u.id,
            memberName: u.name,
            memberCode: u.memberCode,
            contributionWeightPct: Math.round(equalWeight * 10000) / 100,
            payoutAmount: round2(distributablePool * equalWeight),
          }));
        }

        // Reconcile rounding remainder on top recipient
        if (allocations.length > 0) {
          const allocatedSum = round2(allocations.reduce((s, a) => s + a.payoutAmount, 0));
          const diff = round2(distributablePool - allocatedSum);
          allocations[0].payoutAmount = round2(allocations[0].payoutAmount + diff);
        }

        const record: ProfitDistributionRecord = {
          id: `dist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          periodLabel,
          realizedProfit,
          coopSharePct,
          distributablePool,
          distributedAt: new Date().toISOString(),
          distributedBy: viewer.name,
          allocations,
        };

        project.distributions = Array.isArray(project.distributions) ? project.distributions : [];
        project.distributions.unshift(record);
        project.realizedProfitTotal =
          Math.round(((project.realizedProfitTotal || 0) + distributablePool) * 100) / 100;
        project.status = 'active_post_maturity';
        updatedProject = project;

        allocations.forEach((alloc) => {
          const member = draft.users.find((u) => u.id === alloc.userId);
          if (member) {
            queueEmailNotification(draft, {
              type: 'profit_distribution_notice',
              recipientEmail: member.email,
              recipientName: member.name,
              recipientUserId: member.id,
              subject: `Halal Profit Distribution (${periodLabel}): ${alloc.payoutAmount} ${draft.fundConfig.currency}`,
              body: `Assalamu Alaikum ${member.name}, your cooperative dividend share of ${alloc.payoutAmount} ${draft.fundConfig.currency} (${alloc.contributionWeightPct}% weight) from "${project.title}" (${periodLabel}) has been recorded.`,
              relatedId: project.id,
            });
          }
        });

        appendAuditLog(draft, {
          actor: viewer,
          action: 'HALAL_PROFIT_DISTRIBUTED',
          resourceType: 'halal_project',
          resourceId: project.id,
          summary: `${viewer.name} distributed ${distributablePool} ${draft.fundConfig.currency} (${periodLabel}) from "${project.title}" across ${allocations.length} member(s)`,
          payload: {
            projectId: project.id,
            periodLabel,
            realizedProfit,
            coopSharePct,
            distributablePool,
            recipientsCount: allocations.length,
          },
        });
        return draft;
      });

      if (!updatedProject) {
        res.status(404).json({ error: 'Halal investment project not found.' });
        return;
      }

      {
        const finalProj = updatedProject as HalalProject;
        const latestDist = finalProj.distributions?.[0];
        if (latestDist) {
          const st = await loadDatabaseState();
          const txEmails: TransactionEmailSummaryInput[] = [];
          latestDist.allocations.forEach((alloc) => {
            const m = st.users.find((u) => u.id === alloc.userId);
            if (m?.email) {
              txEmails.push({
                to: m.email,
                recipientName: m.name,
                fundName: st.fundConfig.fundName,
                currency: st.fundConfig.currency,
                eventTitle: `Halal Profit Distribution (${latestDist.periodLabel})`,
                transactionType: 'Mudarabah Dividend Payout',
                referenceId: latestDist.id,
                amount: alloc.payoutAmount,
                statusLabel: 'Recorded',
                summaryText: `Your dividend share (${alloc.contributionWeightPct}% savings weight) from "${finalProj.title}" (${latestDist.periodLabel}) has been recorded.`,
                details: [
                  { label: 'Project', value: finalProj.title },
                  { label: 'Share Weight', value: `${alloc.contributionWeightPct}%` },
                ],
                timestampIso: latestDist.distributedAt,
              });
            }
          });
          dispatchTransactionEmails(txEmails);
        }
      }

      broadcastRealtimeEvent('investment:voted', { projectId: id });
      broadcastRealtimeEvent('notification:created', { type: 'profit_distribution_notice' });
      broadcastRealtimeEvent('audit:updated', {
        action: 'HALAL_PROFIT_DISTRIBUTED',
        resourceType: 'halal_project',
        resourceId: id,
      });
      res.json({ project: hydrateHalalProjectForViewer(updatedProject, viewer) });
    } catch (err) {
      if (err instanceof Error && err.message === 'PROJECT_NOT_VETTED') {
        res.status(409).json({
          error: 'Halal investment placement must pass member voting approval before distributing profit.',
        });
        return;
      }
      console.error('Profit distribution error:', err);
      res.status(500).json({ error: 'Failed to distribute Halal project profits.' });
    }
  }
);

}

