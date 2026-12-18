/**
 * @mechanic reply-narration
 * @responsibility Decide which sentences of an agent's reply still have to be spoken, so each is said exactly once.
 * @hides How far each draft has been spoken (an offset into its markdown), sentence splitting (while drafting only complete sentences go out), turning markdown into speakable text, and matching a landed post to its draft by agent.
 * @interface `draft(agent, id, textSoFar)` returns the new complete sentences; `landed(post)` returns what is still unspoken of it, or all of it if it was never drafted; `abandon(agent)` drops that agent's open drafts.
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

/**
 * Narration of the replies of a conversation. Each draft remembers how far it has been spoken, so
 * what `draft` released is not said again by `landed`.
 */
export function createReplyNarration() {
  /** Open drafts in the order they started: who writes it and how far its markdown has been spoken. */
  const drafts = new Map<string, { agent: string; spoken: number }>();
  /** Drafts that landed or were dropped: a late event for one says nothing. */
  const closed = new Set<string>();

  const release = (text: string, from: number, final: boolean) => {
    const fresh = segments(text, final).filter((segment) => segment.end > from);
    return { sentences: fresh.map((segment) => segment.speech).filter(Boolean), spoken: fresh.at(-1)?.end ?? from };
  };

  return {
    /** The draft `id` of `agent` now reads `textSoFar`: the sentences it completed since last time. */
    draft(agent: string, id: string, textSoFar: string): string[] {
      if (closed.has(id)) return [];
      const entry = drafts.get(id) ?? { agent, spoken: 0 };
      if (entry.agent !== agent) return [];
      const { sentences, spoken } = release(textSoFar, entry.spoken, false);
      drafts.set(id, { agent, spoken });
      return sentences;
    },
    /** A post landed: what of it is still to be said. It ends the agent's oldest open draft, which was this post being written. */
    landed(post: Post): string[] {
      const text = spokenText(post);
      if (text === undefined) return [];
      let from = 0;
      if (post.kind === 'note') {
        const open = [...drafts].find(([, entry]) => entry.agent === post.agent);
        if (open) {
          from = open[1].spoken;
          drafts.delete(open[0]);
          closed.add(open[0]);
        }
      }
      return release(text, from, true).sentences;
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
