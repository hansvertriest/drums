import { ProposalChange, ProposalTarget } from '@drums/protocol';
import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const proposeChangeTool = defineTool({
  id: 'propose_change',
  description: `Propose a change to a strategy, a new strategy, or a role's approach, from the user's feedback on a retrospective. Nothing changes until the user sends "apply" on its control.
Call it once per change, then post a new version of the retrospective artifact with, per proposal, the diff, the reason and a select named by the returned control (options "apply" and "skip", "skip" selected).`,
  input: z.object({
    target: ProposalTarget.describe('{kind:"strategy", id}, {kind:"new-strategy"} or {kind:"role", id}.'),
    text: ProposalChange.shape.text.describe('The new playbook (strategy) or approach (role), whole.'),
    settings: ProposalChange.shape.settings.describe('Strategy settings to change; a new strategy needs autonomy, reviews and taskSize.'),
    name: ProposalChange.shape.name.describe('New strategy only.'),
    whenToUse: ProposalChange.shape.whenToUse.describe('New strategy only.'),
    reason: z.string().min(1).max(1000).describe('Which feedback it answers, and why this change.'),
  }),
  async handle(request, { workspace, agent, services }) {
    const { proposal, diff, control } = await services.proposals.propose(workspace, agent, request);
    return jsonResult({ proposal: proposal.id, control, diff, next: 'Show it in the retrospective artifact with a select of that name: apply or skip, skip selected.' });
  },
});
