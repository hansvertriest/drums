import { inCore, type MessageBlock } from '../anatomy/block.js';
import type { Artifact, Focus, Task } from '@drums/protocol';
import { NotFoundError } from '../errors.js';
import { escapeXml } from '../text/escape-xml.js';

type NameOf = (agent: string) => string;

/** What the user looks at, as the block sent in front of their text (spec §4.2): an artifact version, a task, or both. */
export function focusBlock(focus: Focus | undefined, artifact: Artifact | undefined, nameOf: NameOf, task?: Task): string | undefined {
  const lines = [...(focus && artifact ? [artifactLine(focus, artifact, nameOf)] : []), ...(task ? [`  task: ${task.id} "${escapeXml(task.title)}", ${task.status}`] : [])];
  return lines.length > 0 ? ['<drums-focus>', ...lines, '</drums-focus>'].join('\n') : undefined;
}

export const focusMessage: MessageBlock = {
  id: 'message:drums-focus',
  title: '<drums-focus>',
  source: inCore('focus/focus-block.ts', 'focusBlock'),
  where: 'every-turn',
  when: 'in front of a message from the user who was looking at an artifact or a task',
  description: 'The artifact and version, or the task, on the user\'s screen when they wrote.',
};

/** Refuses a version that doesn't exist. */
function artifactLine(focus: Focus, artifact: Artifact, nameOf: NameOf): string {
  const viewing = artifact.versions.find((v) => v.version === focus.version);
  const latest = artifact.versions.at(-1);
  if (!viewing || !latest) throw new NotFoundError(`Artifact ${focus.artifact} has no version ${focus.version}.`);
  const where =
    viewing === latest
      ? `latest, by ${nameOf(viewing.by)}`
      : `by ${nameOf(viewing.by)}; the latest is v${latest.version}, by ${nameOf(latest.by)}`;
  return `  artifact: ${artifact.id} "${escapeXml(artifact.title)}", viewing v${viewing.version} (${escapeXml(where)})`;
}
