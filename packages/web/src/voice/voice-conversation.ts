/**
 * @mechanic voice-conversation
 * @responsibility Run one hands-free conversation with one agent: send what the user says to it, read its replies aloud, and let the user cut in.
 * @hides The voice-session state machine, which posts and drafts belong to the agent, the barge-in decision (stop playback, and stop the agent only if its turn is still running), and not listening while the browser's own voice speaks, which echo cancellation can't take out of the mic.
 * @interface `start(agent)`, `stop()`, `interrupt()` (barge-in by tap), `toggleMute()`, the session's `agent`, `state` and `muted`; the live stream feeds it `drafting`, `landed` and `statusChanged`. Heard text goes out through `send`, the existing message path; barge-in through `stopTurn`, the existing stop path (rule r6).
 * @dependsOn voice-listener, speech-playback, reply-narration, voice-session, post-draft, post, agent
 * @rejected Conversation logic inside Composer or MicButton: the turn state and barge-in would be spread over UI components.
 */
import type { AgentStatus, Post, PostDraftingEvent } from '@drums/protocol';
import { computed, ref, watch } from 'vue';
import { createReplyNarration } from './reply-narration';
import type { SpeechPlayback } from './speech-playback';
import type { ListenerState, VoiceListenerEvents } from './voice-listener';

/**
 * @entity voice-session
 * @holds Browser state of the conversation: the talked-to agent, its state (off, starting, listening, hearing, transcribing, waiting, speaking) and whether output is muted.
 * @dependsOn agent
 * @invariant at most one session, bound to one agent; only that agent's posts and drafts made while it is on are read aloud
 */
export type VoiceState = 'off' | 'starting' | 'listening' | 'hearing' | 'transcribing' | 'waiting' | 'speaking';

/** The part of a voice listener the conversation drives. */
export interface ConversationListener {
  state: { readonly value: ListenerState };
  start(): Promise<void>;
  stop(): void;
  pause(): Promise<void>;
  resume(): Promise<void>;
  setPlayback(on: boolean): void;
}

export interface ConversationDeps {
  listener(events: VoiceListenerEvents): ConversationListener;
  playback: Pick<SpeechPlayback, 'playing' | 'browserVoice' | 'enqueue' | 'stop' | 'unlock' | 'onDrained'>;
  /** The existing send-message path. */
  send(agent: string, text: string): Promise<unknown>;
  /** The existing stop path: ends the agent's running turn. */
  stopTurn(agent: string): Promise<unknown>;
  /** Whether the agent's turn is running now. Read reactively. */
  running(agent: string): boolean;
  /** The highest post seq the thread has: posts up to it were there before the session. */
  lastSeq(): number;
  report(message: string): void;
}

export function createVoiceConversation(deps: ConversationDeps) {
  const agent = ref<string>();
  const muted = ref(false);
  /** A heard message on its way: thinking until the agent's turn starts. */
  const sending = ref(false);
  let narration = createReplyNarration();
  let since = 0;
  /** After a barge-in that stopped the agent: what is left of that turn is not read. */
  let silenced = false;

  const listener = deps.listener({
    speechStart: () => bargeIn(),
    utterance: (text) => void heard(text),
    error: (message) => deps.report(message),
  });

  const state = computed<VoiceState>(() => {
    if (!agent.value) return 'off';
    const heard = listener.state.value;
    if (heard === 'off' || heard === 'starting') return 'starting';
    if (heard === 'hearing') return 'hearing';
    if (deps.playback.playing.value) return 'speaking';
    if (heard === 'transcribing') return 'transcribing';
    if (sending.value || deps.running(agent.value)) return 'waiting';
    return 'listening';
  });

  watch(
    () => deps.playback.playing.value,
    (on) => listener.setPlayback(on),
  );
  // The browser's voice plays outside the page, so the mic would hear it as the user cutting in: no barge-in by voice
  // while it speaks (a tap still stops it). The server's voice plays in the page, and the raised thresholds do.
  watch(
    () => deps.playback.browserVoice.value,
    (on) => void (on ? listener.pause() : listener.resume()),
  );

  const say = (sentences: string[]) => {
    if (!muted.value && !silenced) deps.playback.enqueue(sentences);
  };

  /** The user started talking: their voice wins. */
  function bargeIn() {
    const who = agent.value;
    if (!who || !deps.playback.playing.value) return; // Speech over silence is just the next message.
    deps.playback.stop();
    narration.abandon(who);
    if (deps.running(who)) {
      silenced = true;
      void deps.stopTurn(who).catch(() => deps.report('Could not stop the agent.'));
    }
  }

  async function heard(text: string) {
    const who = agent.value;
    if (!who) return;
    sending.value = true;
    try {
      await deps.send(who, text);
    } catch {
      sending.value = false;
      deps.report('Your message could not be sent.');
    }
  }

  function stop() {
    if (!agent.value) return;
    listener.stop();
    deps.playback.stop();
    agent.value = undefined;
    sending.value = false;
  }

  return {
    agent,
    state,
    muted,
    /** Talk with `to`. Within the user's tap: it unlocks audio and asks for the microphone. */
    start(to: string) {
      if (agent.value === to) return;
      stop();
      agent.value = to;
      narration = createReplyNarration();
      since = deps.lastSeq();
      silenced = false;
      deps.playback.unlock();
      void listener.start();
    },
    stop,
    /** The user tapped to cut in: the same as starting to talk over the agent. */
    interrupt: () => bargeIn(),
    toggleMute() {
      muted.value = !muted.value;
      if (muted.value) deps.playback.stop();
    },
    /** A post being written: its new complete sentences are read. */
    drafting(event: PostDraftingEvent) {
      if (event.agent !== agent.value) return;
      sending.value = false;
      say(narration.draft(event.agent, event.draftId, event.text));
    },
    /** A post landed: what is still unsaid of it is read. */
    landed(post: Post) {
      if (post.agent !== agent.value || post.seq <= since) return;
      since = post.seq;
      if (post.kind !== 'message') sending.value = false;
      say(narration.landed(post));
    },
    statusChanged(who: string, status: AgentStatus) {
      if (who !== agent.value) return;
      sending.value = false;
      if (status !== 'running') {
        // The turn is over: a draft that didn't land won't, and the next turn is heard again.
        narration.abandon(who);
        silenced = false;
      }
    },
  };
}

export type VoiceConversation = ReturnType<typeof createVoiceConversation>;
