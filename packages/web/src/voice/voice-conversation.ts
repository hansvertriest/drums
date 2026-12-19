/**
 * @mechanic voice-conversation
 * @responsibility Run one voice conversation with one agent in either mode, hands-free or push to talk: send what the user says to it, read its replies aloud, and let the user stop the reading.
 * @hides The voice-session state machine for both modes (hands-free: listening ⇄ hearing → transcribing → waiting → speaking → listening; push-to-talk: ready → hearing while held → transcribing → waiting → speaking → ready), which posts and drafts belong to the agent, not listening while a reply is read in hands-free mode (the mic would hear it, and echo cancellation misses the browser's voice), that pressing to talk stops the reading exactly as stopTalking does, holding back new reading while the talk control is held and starting it on release, switching the listener's capture when the mode changes mid-session, reading and writing the mode preference, and what stopping the reading drops: the queue and the rest of the agent's open drafts, never its turn.
 * @interface A browser service with `start(agent)`, `stop()`, `stopTalking()`, `toggleMute()`, `setMode(mode)`, `press()` and `release()` (push-to-talk only, ignored otherwise), and the session's `agent`, `mode`, `state`, `muted`, `held` and `talking` (its reply is sounding now); the live stream feeds it `drafting`, `landed` and `statusChanged`. Heard text goes out through `send`, the existing message path.
 * @dependsOn voice-listener, speech-playback, reply-narration, voice-session, voice-mode-preference, post-draft, post, agent
 * @rejected Conversation logic inside Composer or MicButton: the turn state would be spread over UI components.
 * @rejected Cutting in by voice while a reply plays: the mic hears the reply, and telling it from the user proved unreliable.
 * @rejected A second, push-to-talk conversation next to the hands-free one: both would copy which drafts belong to the agent, narration and stop-talking, and switching modes mid-session would mean tearing one down and starting the other.
 */
import type { AgentStatus, Post, PostDraftingEvent } from '@drums/protocol';
import { computed, ref, watch } from 'vue';
import { createReplyNarration } from './reply-narration';
import type { SpeechPlayback } from './speech-playback';
import type { Capture, ListenerState, VoiceListenerEvents } from './voice-listener';
import type { ModePreference, VoiceMode } from './voice-mode-preference';

/**
 * @entity voice-session
 * @holds Browser state of the conversation: the talked-to agent, its mode (hands-free or push-to-talk), its state (off, starting, listening, ready, hearing, transcribing, waiting, speaking), whether output is muted, and whether the talk control is held.
 * @dependsOn agent
 * @invariant at most one session, bound to one agent; only that agent's posts and drafts made while it is on are read aloud
 * @invariant listening occurs only in hands-free mode, ready only in push-to-talk mode
 * @invariant in push-to-talk mode the microphone is captured only while the talk control is held, so hearing there means held
 * @invariant nothing is read aloud while the talk control is held
 */
export type VoiceState = 'off' | 'starting' | 'listening' | 'ready' | 'hearing' | 'transcribing' | 'waiting' | 'speaking';

const CAPTURE: Record<VoiceMode, Capture> = { 'hands-free': 'voice', 'push-to-talk': 'held' };

/** The part of a voice listener the conversation drives. */
export interface ConversationListener {
  state: { readonly value: ListenerState };
  start(capture: Capture): Promise<void>;
  stop(): void;
  setCapture(capture: Capture): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  begin(): void;
  end(cancel?: boolean): void;
}

export interface ConversationDeps {
  listener(events: VoiceListenerEvents): ConversationListener;
  playback: Pick<SpeechPlayback, 'playing' | 'audible' | 'enqueue' | 'stop' | 'unlock'>;
  /** The existing send-message path. */
  send(agent: string, text: string): Promise<unknown>;
  /** Whether the agent's turn is running now. Read reactively. */
  running(agent: string): boolean;
  /** The highest post seq the thread has: posts up to it were there before the session. */
  lastSeq(): number;
  report(message: string): void;
  preference: ModePreference;
}

export function createVoiceConversation(deps: ConversationDeps) {
  const agent = ref<string>();
  const muted = ref(false);
  const mode = ref<VoiceMode>(deps.preference.read());
  /** Push to talk: the talk control is held, so the mic records and nothing new is read. */
  const held = ref(false);
  /** Sentences that came while held: read on release. */
  let heldBack: string[] = [];
  /** A heard message on its way: thinking until the agent's turn starts. */
  const sending = ref(false);
  let narration = createReplyNarration();
  let since = 0;

  const listener = deps.listener({
    utterance: (text) => void heard(text),
    error: (message) => deps.report(message),
  });

  const state = computed<VoiceState>(() => {
    if (!agent.value) return 'off';
    const heard = listener.state.value;
    if (heard === 'off' || heard === 'starting') return 'starting';
    if (held.value) return 'hearing';
    if (deps.playback.playing.value) return 'speaking';
    if (heard === 'hearing') return 'hearing';
    if (heard === 'transcribing') return 'transcribing';
    if (sending.value || deps.running(agent.value)) return 'waiting';
    return mode.value === 'push-to-talk' ? 'ready' : 'listening';
  });

  // Hands-free: the mic would hear the reply as the user talking, so it is off while one is read, by either voice,
  // and back once the queue is said or stopped. Push to talk records only while held, and a press stops the reading.
  watch(
    () => deps.playback.playing.value,
    (on) => {
      if (mode.value === 'hands-free') void (on ? listener.pause() : listener.resume());
    },
  );

  const say = (sentences: string[]) => {
    if (muted.value) return;
    if (held.value) heldBack.push(...sentences);
    else deps.playback.enqueue(sentences);
  };

  /** The user stopped the reading: what is queued and the rest of the agent's open drafts go unsaid. Its turn goes on. */
  function stopTalking() {
    const who = agent.value;
    if (!who || (!deps.playback.playing.value && !heldBack.length)) return;
    heldBack = [];
    deps.playback.stop();
    narration.hush(who);
  }

  /** Push to talk: the user holds the talk control. Stops the reading like `stopTalking`, then records. */
  function press() {
    if (mode.value !== 'push-to-talk' || !agent.value || held.value) return;
    const heard = listener.state.value;
    if (heard === 'off' || heard === 'starting') return;
    stopTalking();
    held.value = true;
    listener.begin();
  }

  /** Push to talk: the user let go. What they said is sent once the listener has recorded its short tail, and what came meanwhile is read. */
  function release() {
    if (!held.value) return;
    held.value = false;
    listener.end();
    const waiting = heldBack;
    heldBack = [];
    if (waiting.length) say(waiting);
  }

  function setMode(next: VoiceMode) {
    if (next === mode.value) return;
    release();
    mode.value = next;
    deps.preference.write(next);
    if (!agent.value) return;
    // A pause wanted now holds once the VAD is there.
    if (next === 'hands-free') void (deps.playback.playing.value ? listener.pause() : listener.resume());
    void listener.setCapture(CAPTURE[next]);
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
    held.value = false;
    heldBack = [];
  }

  return {
    agent,
    mode,
    state,
    muted,
    held,
    /** The agent's reply is sounding now. */
    talking: computed(() => !!agent.value && deps.playback.audible.value),
    /** Talk with `to`. Within the user's tap: it unlocks audio and asks for the microphone. */
    start(to: string) {
      if (agent.value === to) return;
      stop();
      agent.value = to;
      narration = createReplyNarration();
      since = deps.lastSeq();
      mode.value = deps.preference.read();
      deps.playback.unlock();
      void listener.start(CAPTURE[mode.value]);
    },
    stop,
    stopTalking,
    setMode,
    press,
    release,
    toggleMute() {
      muted.value = !muted.value;
      if (muted.value) {
        heldBack = [];
        deps.playback.stop();
      }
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
        // The turn is over: a draft that didn't land won't.
        narration.abandon(who);
      }
    },
  };
}

export type VoiceConversation = ReturnType<typeof createVoiceConversation>;
