import { describe, expect, it } from 'vitest';
import { formatDuration, formatRate, formatTokens, formatUsd } from './format';

describe('format', () => {
  it.each([
    [0, '0s'],
    [45_000, '45s'],
    [600_000, '10m'],
    [3_600_000, '1h'],
    [3_900_000, '1h 5m'],
  ])('duration %i → %s', (ms, text) => expect(formatDuration(ms)).toBe(text));

  it.each([
    [950, '950'],
    [1000, '1k'],
    [1520, '1.5k'],
    [382_400, '382k'],
    [1_200_000, '1.2M'],
    [2_000_000, '2M'],
  ])('tokens %i → %s', (n, text) => expect(formatTokens(n)).toBe(text));

  it('formats money and rates', () => {
    expect(formatUsd(0.4201)).toBe('$0.42');
    expect(formatRate(1.5)).toBe('1.5/h');
    expect(formatRate(2)).toBe('2/h');
    expect(formatRate(12.4)).toBe('12/h');
  });
});
