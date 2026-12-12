import type { PromptAnatomy, PromptPart, PromptPartItem, RoleId } from '@drums/protocol';
import { reopenedMessage } from '../agents/agent-service.js';
import { handoverMessage } from '../agents/agent-handover.js';
import { nudgesBlock } from '../agents/turn-checks/end-of-turn.js';
import type { TurnCheckRegistry } from '../agents/turn-checks/registry.js';
import { MODEL_BUILDING_RULES, MODEL_READING_RULES, MODEL_TAG_EXAMPLE, modelRuleBlocks } from '../code/model.js';
import { NotFoundError } from '../errors.js';
import { feedbackMessage } from '../feedback/format.js';
import { focusMessage } from '../focus/focus-block.js';
import { imagesMessage } from '../images/pasted-images.js';
import { briefingMessage } from '../orchestration/briefing.js';
import { strategyChangedMessage, strategyPart } from '../orchestration/effective-settings.js';
import { taskMessages } from '../orchestration/task-messages.js';
import { modelRulesFor, modelRulesText, overviewBlock, overviewSections } from '../overview/overview.js';
import type { RoleRegistry } from '../roles/registry.js';
import type { RoleDefinition } from '../roles/role-definition.js';
import type { RolePromptService } from '../roles/role-prompt-service.js';
import { sharedBlocks } from '../roles/shared.js';
import type { ToolRegistry } from '../tools/registry.js';
import { inCore, type MessageBlock } from './block.js';

/** The messages every role may get as it works, then the orchestration ones. */
const messages: readonly MessageBlock[] = [focusMessage, imagesMessage, feedbackMessage, handoverMessage, reopenedMessage];
const orchestrationMessages: readonly MessageBlock[] = [...taskMessages, briefingMessage, strategyChangedMessage];

const camel = (id: string) => id.replace(/[-_]([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** A built-in role is `roles/<id>.ts → <id>Role`; a custom one is its folder in the drums home. Checked by the anatomy tests. */
export const roleSource = (id: RoleId, builtIn: boolean) => (builtIn ? inCore(`roles/${id}.ts`, `${camel(id)}Role`) : `~/.drums/roles/${id}/role.json`);

/** A tool is `tools/<id with dashes>.ts → <id>Tool`. Checked by the anatomy tests. */
export const toolSource = (id: string) => inCore(`tools/${id.replace(/_/g, '-')}.ts`, `${camel(id)}Tool`);

const tokens = (text: string | undefined) => (text ? Math.ceil(text.length / 4) : 0);

const MODEL_WHEN = 'only for a repo with @mechanic/@entity tags or a design';

export type PromptAnatomyService = ReturnType<typeof createPromptAnatomy>;

/**
 * Everything an agent of a role gets, in order, built from the same definitions drums sends: the prompt
 * (approach, strategy, shared blocks, tools), the overview and model rules with every message, the
 * message formats, and the end-of-turn nudges. Read-only: it changes nothing.
 */
export function createPromptAnatomy({ roles, tools, turnChecks, rolePrompts }: { roles: RoleRegistry; tools: ToolRegistry; turnChecks: TurnCheckRegistry; rolePrompts: RolePromptService }) {
  return {
    async of(id: RoleId, modelAware: boolean): Promise<PromptAnatomy> {
      if (!roles.has(id)) throw new NotFoundError(`No role ${id}.`);
      const role = roles.get(id);
      const builtIn = roles.isBuiltIn(id);
      const { version, approach } = await rolePrompts.get(id);
      const sent = (needsModel?: boolean) => !needsModel || modelAware;
      const item = (fields: Omit<PromptPartItem, 'approxTokens' | 'sent'>): PromptPartItem => ({ ...fields, approxTokens: tokens(fields.text), sent: sent(fields.needsModel) });
      const part = (fields: Omit<PromptPart, 'approxTokens' | 'sent'>): PromptPart => {
        const items = fields.items?.map((entry) => ({ ...entry, sent: entry.sent && sent(fields.needsModel) }));
        return {
          ...fields,
          ...(items ? { items } : {}),
          // A group with its own text (the model rules as rendered) counts that; one without counts its items.
          approxTokens: fields.text ? tokens(fields.text) : (items ?? []).reduce((sum, entry) => sum + entry.approxTokens, 0),
          sent: sent(fields.needsModel),
        };
      };
      const message = (block: MessageBlock) =>
        item({ id: block.id, title: block.title, kind: 'protocol', where: block.where, when: block.when, source: block.source, description: block.description, ...(block.text ? { text: block.text } : {}) });
      const forRole = (block: MessageBlock) => block.appliesTo?.(role) ?? true;
      const source = roleSource(id, builtIn);

      const parts: PromptPart[] = [
        part({
          id: 'approach',
          title: 'Approach',
          kind: 'editable',
          where: 'prompt',
          when: 'always, first in the prompt; new agents start on the current version',
          source: version === 0 ? `${source}${builtIn ? '.approach' : ' (approach, or approach.md beside it)'}` : `~/.drums/roles/${id}/v${version}.md`,
          text: approach,
        }),
      ];
      if (role.orchestrates) {
        parts.push(
          part({ ...strategyPart, kind: 'editable', where: 'prompt', when: 'in an orchestrated workspace: the strategy it runs, edited in Settings → Strategies', description: 'The strategy\'s settings in words (autonomy, reviews, task size, budget), then its playbook.' }),
        );
      }
      for (const text of role.shared) {
        const known = sharedBlocks.find((block) => block.text === text);
        parts.push(
          part({
            id: known?.id ?? `shared:${parts.length}`,
            title: known?.title ?? text.split('\n')[0]!.replace(/^#\s*/, ''),
            kind: 'locked',
            where: 'prompt',
            when: 'always, in the prompt',
            source: known?.source ?? `${source}.shared`,
            text,
          }),
        );
      }
      parts.push(
        part({
          id: 'tools',
          title: `Tools (${role.tools.length})`,
          kind: 'protocol',
          where: 'prompt',
          when: 'always, sent with the tools; which ones is the role\'s definition, the wording is code',
          source: inCore('tools/registry.ts', 'tools'),
          items: role.tools.filter((tool) => tools.has(tool)).map((tool) => item({ id: `tool:${tool}`, title: tool, kind: 'protocol', where: 'prompt', when: 'always', source: toolSource(tool), text: tools.get(tool).description })),
        }),
      );

      parts.push(
        part({
          ...overviewBlock,
          kind: 'automatic',
          where: 'every-turn',
          when: 'in front of every message to the agent',
          description: 'Pointers, not content, built from the workspace for this agent.',
          items: overviewSections
            .filter((section) => section.role?.(role) ?? true)
            .map(({ id: sectionId, title, when, needsModel }) => item({ id: sectionId, title, kind: 'automatic', where: 'every-turn', when, source: overviewBlock.source, ...(needsModel ? { needsModel } : {}) })),
        }),
      );
      const rules = modelRulesFor(role);
      if (rules.length > 0) parts.push(part({ id: 'model-rules', title: 'Working in the model', kind: 'automatic', where: 'every-turn', when: `in the overview, ${MODEL_WHEN}`, source: inCore('overview/overview.ts', 'modelRulesFor'), text: modelRulesText(rules), needsModel: true, items: modelRuleItems(role, source).map((entry) => item({ ...entry, kind: 'automatic', where: 'every-turn', when: MODEL_WHEN, needsModel: true })) }));

      const own = messages.filter(forRole).map(message);
      if (own.length > 0) parts.push(part({ id: 'messages', title: 'Message wrappers', kind: 'protocol', where: 'on-event', when: 'around messages from the user and other agents', source: 'see each message', items: own }));
      const orchestration = orchestrationMessages.filter(forRole).map(message);
      if (orchestration.length > 0) parts.push(part({ id: 'orchestration-messages', title: 'Orchestration messages', kind: 'protocol', where: 'on-event', when: role.orchestrates ? 'as tasks run, gates are answered and the strategy changes' : 'in an orchestrated workspace, for an agent started by a task', source: 'see each message', items: orchestration }));

      const checks = turnChecks.list().filter((check) => check.appliesTo?.(role) ?? true);
      if (checks.length > 0) {
        parts.push(
          part({
            ...nudgesBlock,
            kind: 'automatic',
            where: 'end-of-turn',
            when: 'when a turn ends and a check finds something undone; at most one nudge per check, and none after the turn that answers them',
            items: checks.map((check) => item({ id: `nudge:${check.id}`, title: check.title, kind: 'automatic', where: 'end-of-turn', when: check.when, source: check.source, text: check.nudge })),
          }),
        );
      }

      return { role: id, version, modelAware, parts, approxTokens: parts.reduce((sum, entry) => sum + (entry.sent ? entry.approxTokens : 0), 0) };
    },
  };
}

/** `modelRulesFor`, split into the lists it joins, so each has its own id and source. */
function modelRuleItems(role: RoleDefinition, source: string): Array<{ id: string; title: string; source: string; text: string }> {
  const own = role.modelRules ?? [];
  const ownItem = own.length > 0 ? [{ ...modelRuleBlocks.role, source: `${source}.modelRules`, text: own.join('\n') }] : [];
  if (role.orchestrates) return ownItem;
  const building = MODEL_BUILDING_RULES.filter((rule) => rule !== MODEL_TAG_EXAMPLE);
  return [
    { ...modelRuleBlocks.reading, text: MODEL_READING_RULES.join('\n') },
    ...(role.needsRepo ? [{ ...modelRuleBlocks.building, text: building.join('\n') }, { ...modelRuleBlocks.tagExample, text: MODEL_TAG_EXAMPLE }] : []),
    ...ownItem,
  ];
}
