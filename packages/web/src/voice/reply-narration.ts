/**
 * @mechanic reply-narration
 * @responsibility Decide which sentences of an agent's reply still have to be spoken, so each is said exactly once.
 * @hides How far each draft has been spoken (an offset into its markdown), sentence splitting (while drafting only complete sentences go out), turning markdown into speakable text, matching a landed post to the open draft whose text begins it, and holding back an agent's later drafts until its earlier one lands.
 * @interface `draft(agent, id, textSoFar)` returns the new complete sentences; `landed(post)` returns what is still unspoken of it, or all of it if it was never drafted; `hush(agent)` marks that agent's open drafts as said, so neither more of them nor their posts are read; `abandon(agent)` drops that agent's open drafts.
 * @dependsOn post-draft, post
 * @rejected Speaking the drafts and then the landed post: the reply would be read twice.
 * @rejected Speaking only landed posts: it gives up starting to speak while the agent is still writing.
 * @invariant a sentence is released at most once per reply
 */
import type { Post } from '@drums/protocol';

/** One piece of a reply: where it ends in the markdown, and how it sounds ('' for nothing to say). */
interface Segment {
  end: number;
  speech: string;
}

const FENCE = /^\s*(```|~~~)/;
/** A sentence ends at its punctuation, with closing quotes, brackets or emphasis, once whitespace follows. */
const SENTENCE_END = /[.!?…]+["'”’)\]*_`]*(?=\s)/g;
/** A numbered list marker such as `1.`: not the end of a sentence. */
const LIST_NUMBER = /^\s*\d+$/;
const TABLE_SEPARATOR = /^\s*\|?[\s:|-]+\|?\s*$/;

/** Inline markdown in prose (not code) made plain. */
function plainProse(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<https?:[^>]+>/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/(\*\*|~~)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)(.+?)\*(?!\w)/g, '$1$2')
    .replace(/(^|\W)__?(?=\S)(.+?)__?(?!\w)/g, '$1$2')
    .replace(/\*+/g, '');
}

/** One line (or part of one) of markdown as it should sound: no markers, links as their text, code as its words. */
export function speakable(markdown: string): string {
  let line = markdown;
  if (/^\s*\|/.test(line)) {
    if (TABLE_SEPARATOR.test(line)) return '';
    line = line
      .split('|')
      .map((cell) => cell.trim())
      .filter(Boolean)
      .join(', ');
  }
  line = line
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/^\s*(>\s?)+/, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/^\s*\[[ xX]\]\s+/, '');
  if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return '';
  // Code spans keep their words as they are; everything around them loses its markdown.
  const spoken = line
    .split(/(`[^`]*`)/)
    .map((part) => (part.startsWith('`') && part.endsWith('`') && part.length > 1 ? part.slice(1, -1) : plainProse(part)))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(spoken) ? spoken : '';
}

/**
 * The pieces of `text` that are complete. While `final` is false the text is still growing, so an
 * unfinished line gives only the sentences in it that whitespace already closed, and a code block
 * nothing until it closes. A piece's end never moves as text is added, so an offset into it stays valid.
 * Code blocks are skipped: they don't read aloud.
 */
export function segments(text: string, final: boolean): Segment[] {
  const out: Segment[] = [];
  let pos = 0;
  let inFence = false;
  while (pos < text.length) {
    const newline = text.indexOf('\n', pos);
    const lineEnd = newline < 0 ? text.length : newline;
    const complete = newline >= 0 || final;
    const next = newline < 0 ? text.length : newline + 1;
    const line = text.slice(pos, lineEnd);
    if (FENCE.test(line) || inFence) {
      if (!complete) break;
      if (FENCE.test(line)) inFence = !inFence;
      out.push({ end: next, speech: '' });
      pos = next;
      continue;
    }
    let cut = 0;
    for (const match of line.matchAll(SENTENCE_END)) {
      const end = match.index + match[0].length;
      if (LIST_NUMBER.test(line.slice(cut, end).replace(/[.)]+$/, ''))) continue;
      out.push({ end: pos + end, speech: speakable(line.slice(cut, end)) });
      cut = end;
    }
    if (!complete) break;
    out.push({ end: next, speech: speakable(line.slice(cut)) });
    pos = next;
  }
  return out;
}

/** What of a post is read aloud: a note's message; for an artifact version only its one-line note. Nothing else. */
export function spokenText(post: Post): string | undefined {
  if (post.kind === 'note' || post.kind === 'version') return post.message;
  return undefined;
}

/** Text as compared between a draft and its post: whitespace runs as one space, none at the ends. */
const normalised = (text: string) => text.replace(/\s+/g, ' ').trim();

interface Draft {
  agent: string;
  /** When it started, among all drafts. */
  order: number;
  /** The markdown so far. */
  text: string;
  /** How far it has been spoken. */
  spoken: number;
  /** A later post of the agent landed first, so this one most likely never will: it no longer holds back the drafts after it. */
  passed: boolean;
}

/**
 * Narration of the replies of a conversation. Each draft remembers how far it has been spoken, so
 * what `draft` released is not said again by `landed`. Only an agent's first open draft speaks: one
 * written after it waits until it lands, so two posts of one message are read in order.
 */
export function createReplyNarration() {
  /** Open drafts in the order they started. */
  const drafts = new Map<string, Draft>();
  /** Drafts that landed or were dropped: a late event for one says nothing. */
  const closed = new Set<string>();
  let started = 0;

  const release = (text: string, from: number, final: boolean) => {
    const fresh = segments(text, final).filter((segment) => segment.end > from);
    return { sentences: fresh.map((segment) => segment.speech).filter(Boolean), spoken: fresh.at(-1)?.end ?? from };
  };

  /** The agent's draft that may speak now: its first open one that wasn't passed. */
  const speaking = (agent: string) => [...drafts].find(([, entry]) => entry.agent === agent && !entry.passed);

  /** What the draft that may speak now has complete and unsaid. */
  const catchUp = (agent: string): string[] => {
    const head = speaking(agent);
    if (!head) return [];
    const { sentences, spoken } = release(head[1].text, head[1].spoken, false);
    head[1].spoken = spoken;
    return sentences;
  };

  return {
    /** The draft `id` of `agent` now reads `textSoFar`: the sentences it completed since last time, if it may speak. */
    draft(agent: string, id: string, textSoFar: string): string[] {
      if (closed.has(id)) return [];
      const entry = drafts.get(id) ?? { agent, order: started++, text: '', spoken: 0, passed: false };
      if (entry.agent !== agent) return [];
      entry.text = textSoFar;
      drafts.set(id, entry);
      return speaking(agent)?.[0] === id ? catchUp(agent) : [];
    },
    /**
     * A post landed: what of it is still to be said, then what the agent's next draft has ready. It ends the
     * open draft it was written as: the one whose text so far begins it (the longest, if several do). Other
     * drafts stay open until `abandon`.
     */
    landed(post: Post): string[] {
      const text = spokenText(post);
      if (text === undefined) return [];
      if (post.kind !== 'note') return release(text, 0, true).sentences;
      const whole = normalised(text);
      let match: [string, Draft] | undefined;
      for (const [id, entry] of drafts) {
        if (entry.agent !== post.agent || !whole.startsWith(normalised(entry.text))) continue;
        if (!match || normalised(entry.text).length > normalised(match[1].text).length) match = [id, entry];
      }
      if (!match) return release(text, 0, true).sentences;
      const [id, entry] = match;
      drafts.delete(id);
      closed.add(id);
      // Posts land in the order they were written: an older draft still open didn't land and won't hold up the rest.
      for (const [, older] of drafts) {
        if (older.agent === post.agent && older.order < entry.order) older.passed = true;
      }
      return [...release(text, entry.spoken, true).sentences, ...catchUp(post.agent)];
    },
    /** The user stopped the agent talking: what its open drafts still write, and the posts they land as, go unsaid. */
    hush(agent: string): void {
      for (const entry of drafts.values()) if (entry.agent === agent) entry.spoken = Number.POSITIVE_INFINITY;
    },
    /** The agent's turn ended or was cut off: its open drafts will not land. */
    abandon(agent: string): void {
      for (const [id, entry] of drafts) {
        if (entry.agent !== agent) continue;
        drafts.delete(id);
        closed.add(id);
      }
    },
  };
}

export type ReplyNarration = ReturnType<typeof createReplyNarration>;
