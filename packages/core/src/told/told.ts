import type { ToldKind, ToldPart } from '@drums/protocol';

/**
 * A message to an agent with what it is made of: `text` is what the agent gets, `parts` label it by block id
 * for "What it was told". Built where the text is put together, never parsed back out of it.
 */
export interface Told {
  text: string;
  parts: ToldPart[];
}

/** What can be sent to an agent: a message in parts, or plain text from drums. */
export type Sayable = string | Told;

export const approxTokens = (text: string) => Math.ceil(text.length / 4);

export function toldPart(fields: { id: string; title: string; kind: ToldKind; text: string; sent?: boolean; switchable?: boolean }): ToldPart {
  const { sent = true, switchable, ...rest } = fields;
  return { ...rest, approxTokens: approxTokens(rest.text), sent, ...(switchable !== undefined ? { switchable } : {}) };
}

/** A message that is one part. */
export const toldAs = (text: string, id: string, title: string, kind: ToldKind): Told => ({ text, parts: text ? [toldPart({ id, title, kind, text })] : [] });

/** Text drums sends without saying what it is made of. */
export const asTold = (said: Sayable): Told => (typeof said === 'string' ? toldAs(said, 'message', 'Message', 'message') : said);

/** Messages one after the other, as the agent reads them. Empty ones are left out, as they are of the text. */
export function joinTold(said: ReadonlyArray<Sayable | undefined>, separator = '\n\n'): Told {
  const all = said.flatMap((entry) => (entry === undefined ? [] : [asTold(entry)])).filter((entry) => entry.text !== '');
  return { text: all.map((entry) => entry.text).join(separator), parts: all.flatMap((entry) => entry.parts) };
}

/** A message in one of drums' formats, under its block id in the anatomy. */
export const toldWrapper = (block: { id: string; title: string }, text: string): Told => toldAs(text, block.id, block.title, 'wrapper');

/** What the user typed, as it reaches the agent. */
export const toldUser = (text: string): Told => toldAs(text, 'user', 'Your message', 'user');
