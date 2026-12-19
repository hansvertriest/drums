/** @mechanic voice-conversation */
import { defineStore } from 'pinia';
import { watch } from 'vue';
import { api } from '../api/client';
import type { LiveModuleFactory } from '../live/registry';
import { browserEngines, useSpeechPlayback } from '../voice/speech-playback';
import { useTalkControl } from '../voice/talk-control';
import { createVoiceConversation } from '../voice/voice-conversation';
import { useVoiceListener } from '../voice/voice-listener';
import { createModePreference } from '../voice/voice-mode-preference';
import { useAgents } from './agents';
import { useFocus } from './focus';
import { useSpeech } from './speech';
import { useThreads } from './threads';
import { useUi } from './ui';

/** The one voice conversation of the open workspace, wired to the browser and the server, with its talk control. */
export const useVoice = defineStore('voice', () => {
  const agents = useAgents();
  const threads = useThreads();
  const focus = useFocus();
  const speech = useSpeech();
  const ui = useUi();

  /** The workspace whose thread is loaded (not `useWorkspaces`, which builds the live modules this is one of). */
  const workspace = () => {
    if (!threads.workspace) throw new Error('No workspace is open.');
    return threads.workspace;
  };

  const conversation = createVoiceConversation({
    listener: (events) => useVoiceListener(events),
    playback: useSpeechPlayback({ serverVoice: () => speech.speak, engines: browserEngines() }),
    send: (agent, text) => api.sendMessage(workspace(), agent, text, focus.focus),
    running: (agent) => agents.agents.find((entry) => entry.id === agent)?.status === 'running',
    lastSeq: () => threads.posts.reduce((max, post) => Math.max(max, post.seq), 0),
    report: (message) => ui.report(message),
    preference: createModePreference(),
  });

  // An agent that is closed won't answer: its session ends.
  watch(
    () => !!conversation.agent.value && !agents.open.some((entry) => entry.id === conversation.agent.value),
    (gone) => gone && conversation.stop(),
  );

  // Space and the hold-to-talk button, while a push-to-talk session is on.
  const talk = useTalkControl(conversation);

  return { ...conversation, hold: talk.hold, letGo: talk.letGo };
});

/** The stream's part: the agent's drafts, posts and turns go to the conversation; another workspace ends it. */
export const voiceLive: LiveModuleFactory = () => {
  const voice = useVoice();
  return {
    handlers: {
      'post.drafting': (event) => voice.drafting(event),
      'post.created': (event) => voice.landed(event.post),
      'agent.status': (event) => voice.statusChanged(event.agent, event.status),
    },
    reset: () => voice.stop(),
  };
};
