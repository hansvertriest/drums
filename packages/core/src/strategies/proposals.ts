/** @mechanic strategies */
import {
  proposalControl,
  StrategySettings as StrategySettingsSchema,
  type AgentId,
  type Proposal,
  type ProposalChange,
  type ProposalTarget,
  type StrategyDraft,
  type StrategySettings,
  type WorkspaceId,
} from '@drums/protocol';
import { InvalidError, NotFoundError } from '../errors.js';
import type { Clock } from '../ports/clock.js';
import type { ArtifactStore, ProposalStore, WorkspaceStore } from '../ports/store.js';
import type { StrategyService } from './strategy-service.js';
import { textDiff } from './text-diff.js';

/** The value of a proposal's control that applies it. Anything else, sent, skips it. */
export const APPLY = 'apply';

/** Role prompts as proposals need them: through a narrow dep, so `strategies/` needs nothing of `roles/`. */
export interface RolePromptAccess {
  current(role: string): Promise<number>;
  approach(role: string, version: number): Promise<string>;
  save(role: string, approach: string, source: string): Promise<void>;
}

export interface ProposalDeps {
  store: ProposalStore & Pick<ArtifactStore, 'listArtifacts' | 'listVersions' | 'getAnswers'> & Pick<WorkspaceStore, 'getWorkspace'>;
  strategies: Pick<StrategyService, 'get' | 'current' | 'save' | 'create'>;
  roles: RolePromptAccess;
  clock: Clock;
}

export interface ProposeRequest extends ProposalChange {
  target: ProposalTarget;
  reason: string;
}

/** What `apply` did with each proposal still open. */
export interface ApplyOutcome {
  applied: Array<{ id: string; result: string }>;
  skipped: string[];
  stale: Array<{ id: string; reason: string }>;
  /** No sent answer yet: still proposed. */
  waiting: string[];
}

const settingsLines = (before: Partial<StrategySettings>, after: Partial<StrategySettings>) =>
  (Object.keys(after) as Array<keyof StrategySettings>)
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map((key) => `settings.${key}: ${JSON.stringify(before[key] ?? null)} → ${JSON.stringify(after[key])}`);

export type ProposalService = ReturnType<typeof createProposalService>;

/**
 * Changes to strategies and role prompts, proposed from a retrospective. Proposing only records one; drums
 * applies it from the user's sent answer on its control, and from nothing else, whatever the agent says.
 */
export function createProposalService({ store, strategies, roles, clock }: ProposalDeps) {
  const sourceOf = async (workspace: WorkspaceId) => {
    const found = await store.getWorkspace(workspace);
    const name = found?.title ?? found?.goal ?? workspace;
    return `retrospective of ${name.length > 60 ? `${name.slice(0, 60)}…` : name}`;
  };

  /** The target's current version, or undefined for a new strategy. */
  const baseOf = async (target: ProposalTarget): Promise<number | undefined> => {
    if (target.kind === 'strategy') return (await strategies.get(target.id)).current;
    if (target.kind === 'role') return roles.current(target.id);
    return undefined;
  };

  /** What the proposal would change, as the user reads it. */
  const diffOf = async (proposal: Proposal): Promise<string> => {
    const { target, change } = proposal;
    if (target.kind === 'role') return textDiff(await roles.approach(target.id, proposal.base ?? 0), change.text ?? '');
    if (target.kind === 'new-strategy') return [`new strategy: ${change.name}`, `when to use: ${change.whenToUse}`, ...settingsLines({}, change.settings ?? {}), '', textDiff('', change.text ?? '')].join('\n');
    const current = await strategies.current(target.id);
    return [...settingsLines(current.settings, change.settings ?? {}), ...(change.text ? ['', textDiff(current.playbook, change.text)] : [])].join('\n');
  };

  const validate = ({ target, text, settings, name, whenToUse }: ProposeRequest) => {
    if (target.kind === 'role' && !text) throw new InvalidError('A role proposal needs the new approach as text.');
    if (target.kind === 'strategy' && !text && !settings) throw new InvalidError('A strategy proposal needs a new playbook (text), settings, or both.');
    if (target.kind === 'new-strategy') {
      if (!name || !whenToUse || !text) throw new InvalidError('A new strategy needs a name, whenToUse and a playbook (text).');
      if (!StrategySettingsSchema.safeParse(settings).success) throw new InvalidError('A new strategy needs all its settings: autonomy, reviews and taskSize.');
    }
  };

  /** The latest value the user sent for each control, over every artifact version in the workspace. */
  const sentAnswers = async (workspace: WorkspaceId) => {
    const sent = new Map<string, { value: string; at: string }>();
    for (const artifact of await store.listArtifacts(workspace)) {
      for (const { version } of await store.listVersions(workspace, artifact.id)) {
        const set = await store.getAnswers(workspace, artifact.id, version);
        if (!set?.sentAt) continue;
        for (const { name, value } of set.answers) {
          const before = sent.get(name);
          if (!before || before.at <= set.sentAt) sent.set(name, { value, at: set.sentAt });
        }
      }
    }
    return sent;
  };

  /** Saves the change as exactly one new version of its target. Undefined when the target moved on since. */
  const applyOne = async (proposal: Proposal, source: string): Promise<string | undefined> => {
    const { target, change } = proposal;
    if (target.kind === 'role') {
      if ((await roles.current(target.id)) !== proposal.base) return undefined;
      await roles.save(target.id, change.text!, source);
      return `${target.id} v${await roles.current(target.id)}`;
    }
    if (target.kind === 'new-strategy') {
      const draft: StrategyDraft = { name: change.name!, whenToUse: change.whenToUse!, playbook: change.text!, settings: StrategySettingsSchema.parse(change.settings) };
      const created = await strategies.create(draft, source);
      return `${created.id} v${created.current}`;
    }
    const strategy = await strategies.get(target.id);
    if (strategy.current !== proposal.base) return undefined;
    const current = await strategies.current(target.id);
    const draft: StrategyDraft = {
      name: current.name,
      whenToUse: current.whenToUse,
      playbook: change.text ?? current.playbook,
      settings: StrategySettingsSchema.parse({ ...current.settings, ...change.settings }),
    };
    const saved = await strategies.save(target.id, draft, source);
    return `${saved.id} v${saved.current}`;
  };

  return {
    /** Records a proposal and says what it would change. Nothing is changed until the user sends "apply". */
    async propose(workspace: WorkspaceId, by: AgentId, request: ProposeRequest): Promise<{ proposal: Proposal; diff: string; control: string }> {
      validate(request);
      const { target, reason, ...change } = request;
      const base = await baseOf(target);
      const proposal = await store.createProposal(workspace, {
        by,
        at: clock.now().toISOString(),
        target,
        ...(base === undefined ? {} : { base }),
        change,
        reason,
        status: 'proposed',
      });
      return { proposal, diff: await diffOf(proposal), control: proposalControl(proposal.id) };
    },
    /**
     * Applies exactly the open proposals whose control the user *sent* as "apply", skips those sent as anything
     * else, refuses stale ones, and leaves the unanswered ones open.
     */
    async apply(workspace: WorkspaceId): Promise<ApplyOutcome> {
      const outcome: ApplyOutcome = { applied: [], skipped: [], stale: [], waiting: [] };
      const sent = await sentAnswers(workspace);
      const source = await sourceOf(workspace);
      for (const proposal of await store.listProposals(workspace)) {
        if (proposal.status !== 'proposed') continue;
        const answer = sent.get(proposalControl(proposal.id));
        if (!answer) {
          outcome.waiting.push(proposal.id);
          continue;
        }
        if (answer.value !== APPLY) {
          await store.updateProposal(workspace, proposal.id, (p) => ({ ...p, status: 'skipped' }));
          outcome.skipped.push(proposal.id);
          continue;
        }
        const result = await applyOne(proposal, source).catch((error: unknown) => {
          if (error instanceof NotFoundError) return undefined;
          throw error;
        });
        if (result === undefined) {
          await store.updateProposal(workspace, proposal.id, (p) => ({ ...p, status: 'stale' }));
          outcome.stale.push({ id: proposal.id, reason: 'Its target changed since it was proposed. Propose it again against the current version.' });
          continue;
        }
        await store.updateProposal(workspace, proposal.id, (p) => ({ ...p, status: 'applied', result }));
        outcome.applied.push({ id: proposal.id, result });
      }
      return outcome;
    },
    list: (workspace: WorkspaceId) => store.listProposals(workspace),
  };
}
