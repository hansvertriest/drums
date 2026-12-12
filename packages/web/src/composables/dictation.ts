import { nextTick } from 'vue';

/** Recording types to try, best first: Safari records mp4, the others webm or ogg. */
const RECORDING_TYPES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];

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

/**
 * Puts what was dictated into a textarea's model, at its cursor or else at the end, without focusing
 * it: on an iPad that would bring up the keyboard dictation is there to avoid.
 */
export function insertInto(field: HTMLTextAreaElement | undefined, value: string, heard: string): string {
  const focused = !!field && document.activeElement === field;
  const start = focused ? field.selectionStart : value.length;
  const end = focused ? field.selectionEnd : value.length;
  const result = insertDictated(value, heard, start, end);
  if (focused) void nextTick(() => field.setSelectionRange(result.caret, result.caret));
  return result.value;
}
