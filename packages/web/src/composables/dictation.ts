import { nextTick, ref, type Ref } from 'vue';

/** Recording types to try, best first: Safari records mp4, the others webm or ogg. */
const RECORDING_TYPES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];

/** The recorder hands over a chunk this often, so there is something to send while recording. */
export const CHUNK_MS = 1000;
/** How often the recording so far goes to Whisper for a live preview. */
export const PARTIAL_EVERY_MS = 2000;
/** A piece longer than this is made final and a new one started, so partials stay quick. */
export const PIECE_MS = 25_000;

/**
 * The chunks of one recorder, from its first, make one playable file: the first chunk carries the
 * header (WebM's EBML header and tracks; fragmented MP4's `ftyp` and `moov` in Safari) and the
 * rest are clusters or `moof`/`mdat` fragments that follow it. That is why a partial sends all of
 * them, and why a new piece needs a new recorder rather than dropping chunks.
 */
export const recordingSoFar = (parts: Blob[], type: string) => new Blob(parts, { type });

export const recordingType = (): string | undefined =>
  typeof MediaRecorder.isTypeSupported === 'function' ? RECORDING_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) : undefined;

/** `heard` put between `start` and `end` of `value`, with a space either side where words would touch. */
export function insertDictated(value: string, heard: string, start = value.length, end = start): { value: string; caret: number } {
  const text = heard.trim();
  if (!text) return { value, caret: end };
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead = before !== '' && !/\s$/.test(before) ? ' ' : '';
  const trail = after !== '' && !/^\s/.test(after) ? ' ' : '';
  const inserted = `${lead}${text}${trail}`;
  return { value: before + inserted + after, caret: before.length + inserted.length };
}

/** Like `insertDictated`, but empty text takes out what was between `start` and `end`. */
export function replaceDictated(value: string, heard: string, start: number, end: number): { value: string; caret: number } {
  if (!heard.trim()) return { value: value.slice(0, start) + value.slice(end), caret: start };
  return insertDictated(value, heard, start, end);
}

/**
 * Puts live dictation into a textarea's model, without focusing it: on an iPad that would bring up
 * the keyboard dictation is there to avoid. It goes at the cursor when the box has focus, else at the end.
 *
 * - `partial`: what was heard so far; it replaces the previous partial, keeping the text around it.
 * - `piece`: a piece of a long dictation is final; the next piece goes right after it.
 * - `heard`: the dictation is over and this is the last of it.
 *
 * `live` is true while a partial is in the box, so it can be shown muted.
 */
export function useLiveDictation(field: Ref<HTMLTextAreaElement | undefined>, text: Ref<string>) {
  /** Where the dictated text sits in `text`, and what it was, to find it again if the user edited around it. */
  let range: { start: number; end: number; shown: string } | undefined;
  const live = ref(false);

  const locate = (value: string): { start: number; end: number } => {
    if (range && range.end <= value.length && value.slice(range.start, range.end) === range.shown) return range;
    const found = range?.shown ? value.lastIndexOf(range.shown) : -1;
    if (range && found >= 0) return { start: found, end: found + range.shown.length };
    const el = field.value;
    if (el && document.activeElement === el) return { start: el.selectionStart, end: el.selectionEnd };
    return { start: value.length, end: value.length };
  };

  const place = (heard: string) => {
    const { start, end } = locate(text.value);
    const result = replaceDictated(text.value, heard, start, end);
    text.value = result.value;
    range = { start, end: result.caret, shown: result.value.slice(start, result.caret) };
    const el = field.value;
    if (el && document.activeElement === el) void nextTick(() => el.setSelectionRange(result.caret, result.caret));
    return result.caret;
  };

  return {
    live,
    partial(heard: string) {
      place(heard);
      live.value = range!.shown !== '';
    },
    piece(heard: string) {
      const caret = place(heard);
      range = { start: caret, end: caret, shown: '' };
      live.value = false;
    },
    heard(heard: string) {
      place(heard);
      range = undefined;
      live.value = false;
    },
  };
}
