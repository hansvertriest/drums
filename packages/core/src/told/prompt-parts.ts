import type { ToldPart } from '@drums/protocol';
import { sharedBlocks } from '../roles/shared.js';
import { strategyPart } from '../orchestration/effective-settings.js';
import { toldPart } from './told.js';

/**
 * A session's system prompt in the parts `composePrompt` joins (approach, extras such as the strategy, shared blocks),
 * then the tools it is given. Under the anatomy's ids. Fixed for the life of the session, so never switchable.
 */
export function promptParts({ approach, strategy, shared, tools }: { approach: string; strategy: string; shared: readonly string[]; tools: ReadonlyArray<{ id: string; description: string }> }): ToldPart[] {
  return [
    toldPart({ id: 'approach', title: 'Approach', kind: 'prompt', text: approach }),
    ...(strategy ? [toldPart({ id: strategyPart.id, title: strategyPart.title, kind: 'prompt', text: strategy })] : []),
    ...shared.map((text, index) => {
      const known = sharedBlocks.find((block) => block.text === text);
      return toldPart({ id: known?.id ?? `shared:${index}`, title: known?.title ?? text.split('\n')[0]!.replace(/^#\s*/, ''), kind: 'prompt', text });
    }),
    ...tools.map(({ id, description }) => toldPart({ id: `tool:${id}`, title: id, kind: 'tool', text: description })),
  ];
}
