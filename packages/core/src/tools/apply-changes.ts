import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const applyChangesTool = defineTool({
  id: 'apply_changes',
  description: `Apply the proposed changes the user approved. drums reads their sent answers itself: only proposals sent as "apply" are saved, as new versions; those sent otherwise are skipped; unanswered ones wait.
Call it after the user has sent their answers on the retrospective artifact, then tell them in a post what changed.`,
  input: z.object({}),
  async handle(_input, { workspace, services }) {
    return jsonResult(await services.proposals.apply(workspace));
  },
});
