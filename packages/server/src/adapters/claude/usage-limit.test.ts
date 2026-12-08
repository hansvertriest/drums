import { describe, expect, it } from 'vitest';
import { usageLimit } from './usage-limit.js';

/** 2026-12-06 22:15 in Amsterdam (UTC+1 in winter). */
const now = new Date('2026-12-06T21:15:00.000Z');

describe('usageLimit', () => {
  it.each<[string, string, string | undefined | null]>([
    ['the current form, with a zone', "You've hit your limit · resets 6am (Europe/Amsterdam)", '2026-12-07T05:00:00.000Z'],
    ['a named limit, with minutes and pm', "You've hit your Opus limit · resets 11:30pm (Europe/Amsterdam)", '2026-12-06T22:30:00.000Z'],
    ['a 24-hour time in UTC', "You've reached your usage limit · resets 18:00 (UTC)", '2026-12-07T18:00:00.000Z'],
    ['12am is midnight', "You've hit your limit · resets 12am (UTC)", '2026-12-07T00:00:00.000Z'],
    ['the older form with seconds since the epoch', 'Claude AI usage limit reached|1765090800', '2025-12-07T07:00:00.000Z'],
    ['a limit without a reset time', "You're out of extra usage", undefined],
    ['a zone this runtime does not know', "You've hit your limit · resets 6am (Mars/Olympus)", undefined],
    ['an ordinary error', 'Tests crashed', null],
    ['the words in the middle of something else', "The test says You've hit your limit", null],
  ])('%s', (_name, text, until) => {
    const hit = usageLimit(text, now);
    if (until === null) expect(hit).toBeUndefined();
    else expect(hit).toEqual(until === undefined ? {} : { until });
  });

  it('takes the reset from the rate-limit event over the text', () => {
    expect(usageLimit("You've hit your limit · resets 6am (Europe/Amsterdam)", now, 1_780_000_000)).toEqual({ until: new Date(1_780_000_000_000).toISOString() });
  });

  it('reads a reset time without a zone on the machine clock, later today or tomorrow', () => {
    const until = new Date(usageLimit("You've hit your limit · resets 6am", now)!.until!);
    expect(until.getHours()).toBe(6);
    expect(until > now).toBe(true);
    expect(until.getTime() - now.getTime()).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
  });
});
