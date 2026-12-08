/**
 * Recognising the account's usage limit in what the CLI says when a turn fails, and when it resets.
 * The texts come from the CLI and change over time: everything about them stays in this one file, with a
 * test table, and anything unrecognised is an ordinary error.
 */

/** How a limit message starts (the CLI's own list, `USAGE_LIMIT_ERROR_PREFIXES`, plus the older form). */
const LIMIT_PREFIXES = [
  "You've hit your",
  "You've reached your",
  "You're out of usage credits",
  "You're out of extra usage",
  'Your org is out of usage',
  'Claude AI usage limit reached',
];

/** The older form carries the reset as seconds since the epoch: `Claude AI usage limit reached|1733540400`. */
const EPOCH = /usage limit reached\|(\d{9,13})/i;
/** `resets 6am`, `resets 6:30pm`, `resets 18:00`, each optionally followed by `(Europe/Amsterdam)`. */
const RESETS_AT = /resets(?: at)? (\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([^)]+)\))?/i;

export interface LimitHit {
  /** When it resets, if it could be read. ISO. */
  until?: string;
}

const fromEpoch = (value: number) => new Date(value < 1e12 ? value * 1000 : value);

/** The offset of `timeZone` from UTC at `instant`, in ms. Undefined for a zone this runtime doesn't know. */
function offsetOf(timeZone: string, instant: Date): number | undefined {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(instant);
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - Math.floor(instant.getTime() / 1000) * 1000;
  } catch {
    return undefined;
  }
}

/** The next moment after `now` when the clock in `timeZone` (or the machine's own) reads hour:minute. */
function nextClockTime(hour: number, minute: number, timeZone: string | undefined, now: Date): Date | undefined {
  for (let day = 0; day <= 1; day++) {
    if (timeZone) {
      const offset = offsetOf(timeZone, now);
      if (offset === undefined) return undefined;
      const local = new Date(now.getTime() + offset);
      const guess = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + day, hour, minute) - offset;
      // The offset may differ at the target time (a DST change between now and then).
      const settled = guess - ((offsetOf(timeZone, new Date(guess)) ?? offset) - offset);
      if (settled > now.getTime()) return new Date(settled);
    } else {
      const candidate = new Date(now);
      candidate.setDate(candidate.getDate() + day);
      candidate.setHours(hour, minute, 0, 0);
      if (candidate > now) return candidate;
    }
  }
  return undefined;
}

/**
 * Whether `text` says the usage limit was reached, and when it resets. `resetsAt` is what the CLI's last
 * rate-limit event said, which wins over the text. Undefined if `text` is no limit message.
 */
export function usageLimit(text: string, now: Date, resetsAt?: number): LimitHit | undefined {
  const trimmed = text.trim();
  if (!LIMIT_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) return undefined;
  if (resetsAt !== undefined) return { until: fromEpoch(resetsAt).toISOString() };
  const epoch = EPOCH.exec(trimmed);
  if (epoch) return { until: fromEpoch(Number(epoch[1])).toISOString() };
  const resets = RESETS_AT.exec(trimmed);
  if (!resets) return {};
  let hour = Number(resets[1]);
  const minute = Number(resets[2] ?? 0);
  const meridiem = resets[3]?.toLowerCase();
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return {};
  const until = nextClockTime(hour, minute, resets[4]?.trim(), now);
  return until ? { until: until.toISOString() } : {};
}
