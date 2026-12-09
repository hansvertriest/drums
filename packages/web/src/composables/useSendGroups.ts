import type { AgentId } from '@drums/protocol';
import { computed, type Ref } from 'vue';
import { groupSend, sendCount } from '../orchestration/send';
import { useAgents } from '../stores/agents';
import { useAnswers } from '../stores/answers';
import { useArtifacts } from '../stores/artifacts';
import { useMap } from '../stores/map';

const NONE: Readonly<Record<AgentId, AgentId>> = {};

/** What Send would take now, grouped by recipient (spec §5.2), with the recipients the user picked. */
export function useSendGroups(recipients?: Ref<Readonly<Record<AgentId, AgentId>>>) {
  const artifacts = useArtifacts();
  const answers = useAnswers();
  const map = useMap();
  const agents = useAgents();
  const groups = computed(() =>
    groupSend({
      artifacts: artifacts.artifacts,
      pendingFor: (id) => answers.pendingFor(id),
      repos: map.repos,
      commentsTo: map.commentsTo,
      held: agents.held,
      recipients: recipients?.value ?? NONE,
    }),
  );
  const count = computed(() => sendCount(groups.value));
  return { groups, count };
}
