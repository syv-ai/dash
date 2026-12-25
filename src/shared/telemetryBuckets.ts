/**
 * Coarse buckets for analytics (docs/telemetry.md): no event carries a count
 * or timing precise enough to fingerprint an install.
 */

export const DURATION_BUCKETS = ['lt_10s', '10s_1m', '1m_5m', '5m_15m', '15m_1h', 'gt_1h'] as const;

/** A duration in ms. */
export function durationBucket(ms: number): (typeof DURATION_BUCKETS)[number] {
  if (ms < 10_000) return 'lt_10s';
  if (ms < 60_000) return '10s_1m';
  if (ms < 5 * 60_000) return '1m_5m';
  if (ms < 15 * 60_000) return '5m_15m';
  if (ms < 60 * 60_000) return '15m_1h';
  return 'gt_1h';
}

export const AGE_BUCKETS = ['lt_1h', '1h_4h', '4h_1d', '1d_7d', 'gt_7d'] as const;

/** How long something has run, in seconds. */
export function ageBucket(sec: number): (typeof AGE_BUCKETS)[number] {
  const hours = sec / 3600;
  if (!(hours >= 1)) return 'lt_1h';
  if (hours < 4) return '1h_4h';
  if (hours < 24) return '4h_1d';
  if (hours < 7 * 24) return '1d_7d';
  return 'gt_7d';
}

export const BOOT_BUCKETS = ['lt_500ms', '500ms_1s', '1s_2s', '2s_5s', 'gt_5s'] as const;

/** Launch time in ms, process start to the window ready to show. */
export function bootBucket(ms: number): (typeof BOOT_BUCKETS)[number] {
  if (ms < 500) return 'lt_500ms';
  if (ms < 1_000) return '500ms_1s';
  if (ms < 2_000) return '1s_2s';
  if (ms < 5_000) return '2s_5s';
  return 'gt_5s';
}

export const COUNT_BUCKETS = ['0', '1', '2_3', '4_5', '6_10', '11_20', '21_50', 'gt_50'] as const;

/** A count (projects, tasks, sessions, tool calls). One, two-three and four-five stay apart: that is where parallel work shows. */
export function countBucket(n: number): (typeof COUNT_BUCKETS)[number] {
  if (!(n >= 1)) return '0';
  if (n < 2) return '1';
  if (n <= 3) return '2_3';
  if (n <= 5) return '4_5';
  if (n <= 10) return '6_10';
  if (n <= 20) return '11_20';
  if (n <= 50) return '21_50';
  return 'gt_50';
}

export const MINUTES_BUCKETS = [
  '0',
  'lt_15m',
  '15m_1h',
  '1h_2h',
  '2h_4h',
  '4h_8h',
  'gt_8h',
] as const;

/** Minutes in a day. */
export function minutesBucket(minutes: number): (typeof MINUTES_BUCKETS)[number] {
  if (!(minutes >= 1)) return '0';
  if (minutes < 15) return 'lt_15m';
  if (minutes < 60) return '15m_1h';
  if (minutes < 120) return '1h_2h';
  if (minutes < 240) return '2h_4h';
  if (minutes < 480) return '4h_8h';
  return 'gt_8h';
}

export const MEMORY_BUCKETS = ['lt_2gb', '2_4gb', '4_8gb', '8_16gb', '16_32gb', 'gt_32gb'] as const;

/** Memory in bytes, in GB bands. */
export function memoryBucket(bytes: number): (typeof MEMORY_BUCKETS)[number] {
  const gb = bytes / 1024 ** 3;
  if (!(gb >= 2)) return 'lt_2gb';
  if (gb < 4) return '2_4gb';
  if (gb < 8) return '4_8gb';
  if (gb < 16) return '8_16gb';
  if (gb < 32) return '16_32gb';
  return 'gt_32gb';
}

export const WINDOW_BUCKETS = ['cleared', '100k_200k', 'gt_200k'] as const;

/** An auto-compact window in tokens, of which Claude Code takes 100k or more; none is a cleared one. */
export function windowBucket(tokens: number | undefined): (typeof WINDOW_BUCKETS)[number] {
  if (tokens === undefined) return 'cleared';
  return tokens <= 200_000 ? '100k_200k' : 'gt_200k';
}
