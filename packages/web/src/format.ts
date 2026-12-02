/** Formatting only: every figure comes computed from the server. */

/** 45s, 12m, 1h 5m. */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

const oneDecimal = (n: number) => n.toFixed(1).replace(/\.0$/, '');

/** 950, 1.5k, 382k, 1.2M. */
export function formatTokens(count: number): string {
  if (count < 1000) return String(Math.round(count));
  if (count < 10_000) return `${oneDecimal(count / 1000)}k`;
  if (count < 1_000_000) return `${Math.round(count / 1000)}k`;
  return `${oneDecimal(count / 1_000_000)}M`;
}

/** $0.42, $12.30. */
export const formatUsd = (usd: number): string => `$${usd.toFixed(2)}`;

/** 1.5/h, 12/h. */
export const formatRate = (perHour: number): string => `${perHour < 10 ? oneDecimal(perHour) : Math.round(perHour)}/h`;
