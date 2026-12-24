import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock electron to avoid native module issues in tests
vi.mock('electron', () => ({
  default: {},
}));

import { contextUsageService, RawStatusLinePayload } from '../ContextUsageService';

describe('ContextUsageService', () => {
  beforeEach(() => {
    contextUsageService.stop();
  });

  describe('updateFromStatusLine', () => {
    it('ignores payloads without context_window', () => {
      contextUsageService.updateFromStatusLine('pty1', {} as RawStatusLinePayload);
      const all = contextUsageService.getAllStatusLine();
      expect(all['pty1']).toBeUndefined();
    });

    it('parses current_usage as a raw number', () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: {
          context_window_size: 200000,
          current_usage: 100000,
        },
      });
      const sl = contextUsageService.getAllStatusLine()['pty1']!;
      expect(sl.contextUsage!.used).toBe(100000);
      expect(sl.contextUsage!.total).toBe(200000);
      expect(sl.contextUsage!.percentage).toBeCloseTo(50, 0);
    });

    it("counts the last request's input, cached or not, and names its four parts", () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: {
          context_window_size: 200000,
          current_usage: {
            input_tokens: 50000,
            output_tokens: 30000,
            cache_creation_input_tokens: 20000,
            cache_read_input_tokens: 10000,
          },
        },
      });
      // The output isn't in the window: Claude Code's percentage leaves it out.
      expect(contextUsageService.getAllStatusLine()['pty1']!.contextUsage).toEqual({
        used: 80000,
        total: 200000,
        percentage: 40,
        lastRequest: { input: 50000, output: 30000, cacheWrite: 20000, cacheRead: 10000 },
      });
    });

    it('names no parts of a request that is not there: not broken out in full, or all 0 after a compact', () => {
      const none = {
        input_tokens: 0,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      };
      for (const current_usage of [none, { input_tokens: 5 }, 5, null]) {
        contextUsageService.updateFromStatusLine('pty1', {
          context_window: { context_window_size: 200000, current_usage },
        });
        const usage = contextUsageService.getAllStatusLine()['pty1']!.contextUsage;
        expect(usage).toBeDefined();
        expect(usage).not.toHaveProperty('lastRequest');
      }
    });

    // A 1M model's lines as Claude Code 2.1.357 sends them: used_percentage is a
    // whole number of the auto-compact window, context_window_size the model's.
    const line = (input: number, used_percentage: number) => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: {
          context_window_size: 1_000_000,
          total_input_tokens: input,
          current_usage: { input_tokens: 2, cache_read_input_tokens: input - 2 },
          used_percentage,
        },
      });
      return contextUsageService.getAllStatusLine()['pty1']!.contextUsage;
    };

    it("takes Claude Code's percentage, and names the auto-compact window beside the model's", () => {
      expect(line(336_000, 56)).toEqual({
        used: 336_000,
        total: 1_000_000,
        percentage: 56,
        compactWindow: 600_000,
      });
      expect(line(26_242, 13)).toMatchObject({ percentage: 13, compactWindow: 200_000 });
    });

    it("names no auto-compact window when the percentage is of the model's own", () => {
      expect(line(336_000, 34)).toEqual({ used: 336_000, total: 1_000_000, percentage: 34 });
    });

    it('names no auto-compact window while too little is used to tell its size', () => {
      expect(line(26_274, 7)).toEqual({ used: 26_274, total: 1_000_000, percentage: 7 });
    });

    it('names the auto-compact window within 10%, however the share was rounded', () => {
      for (let window = 100_000; window <= 600_000; window += 2_500) {
        for (const share of [9.5, 10.49, 12.5, 33.3, 66.6, 99.4]) {
          const named = line(Math.round((window * share) / 100), Math.round(share))?.compactWindow;
          expect(Math.abs(named! / window - 1)).toBeLessThanOrEqual(0.1);
        }
      }
    });

    it('names no auto-compact window at 100%, where the share may be capped', () => {
      expect(line(700_000, 100)).toEqual({ used: 700_000, total: 1_000_000, percentage: 100 });
    });

    it('counts the tokens from the total when the usage is not broken out', () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: {
          context_window_size: 1_000_000,
          total_input_tokens: 300_000,
          current_usage: null,
          used_percentage: 75,
        },
      });
      expect(contextUsageService.getAllStatusLine()['pty1']!.contextUsage).toMatchObject({
        used: 300_000,
        percentage: 75,
      });
    });

    it('works out no tokens from a percentage alone, as its window is not named', () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: { context_window_size: 1_000_000, used_percentage: 75 },
      });
      expect(contextUsageService.getAllStatusLine()['pty1']!.contextUsage).toBeUndefined();
    });

    it('reads null usage (no API response yet) as empty, without a warning', () => {
      const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: { context_window_size: 200000, current_usage: null, used_percentage: null },
      });
      const sl = contextUsageService.getAllStatusLine()['pty1']!;
      expect(sl.contextUsage!.used).toBe(0);
      expect(sl.contextUsage!.percentage).toBe(0);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('clamps percentage to [0, 100]', () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: {
          context_window_size: 100,
          current_usage: 200, // 200% of total
        },
      });
      const sl = contextUsageService.getAllStatusLine()['pty1']!;
      expect(sl.contextUsage!.percentage).toBe(100);
    });

    it('reads no context without a window size, keeping the rest of the line', () => {
      for (const context_window_size of [0, undefined]) {
        contextUsageService.updateFromStatusLine('pty1', {
          context_window: { context_window_size, current_usage: null },
          rate_limits: { five_hour: { used_percentage: 12, resets_at: 1 } },
        });
        const sl = contextUsageService.getAllStatusLine()['pty1']!;
        expect(sl.contextUsage).toBeUndefined();
        expect(sl.rateLimits?.fiveHour?.usedPercentage).toBe(12);
      }
    });

    it('parses cost fields', () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: { context_window_size: 200000, current_usage: 100000 },
        cost: {
          total_cost_usd: 1.5,
          total_duration_ms: 60000,
          total_api_duration_ms: 45000,
          total_lines_added: 100,
          total_lines_removed: 50,
        },
      });
      const sl = contextUsageService.getAllStatusLine()['pty1']!;
      expect(sl.cost).toEqual({
        totalCostUsd: 1.5,
        totalDurationMs: 60000,
        totalApiDurationMs: 45000,
        totalLinesAdded: 100,
        totalLinesRemoved: 50,
      });
    });

    it('parses rate limits', () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: { context_window_size: 200000, current_usage: 100000 },
        rate_limits: {
          five_hour: { used_percentage: 42, resets_at: 1700000000 },
          seven_day: { used_percentage: 15, resets_at: 1700100000 },
        },
      });
      const sl = contextUsageService.getAllStatusLine()['pty1']!;
      expect(sl.rateLimits?.fiveHour).toEqual({ usedPercentage: 42, resetsAt: 1700000000 });
      expect(sl.rateLimits?.sevenDay).toEqual({ usedPercentage: 15, resetsAt: 1700100000 });
    });

    it('parses model as a string', () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: { context_window_size: 200000, current_usage: 100000 },
        model: 'claude-sonnet-4-20250514',
      });
      const sl = contextUsageService.getAllStatusLine()['pty1']!;
      expect(sl.model).toBe('claude-sonnet-4-20250514');
    });

    it('parses model as an object with display_name', () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: { context_window_size: 200000, current_usage: 100000 },
        model: { display_name: 'Claude Sonnet', id: 'claude-sonnet-4-20250514' },
      });
      const sl = contextUsageService.getAllStatusLine()['pty1']!;
      expect(sl.model).toBe('Claude Sonnet');
    });

    it('parses model object falling back to id', () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: { context_window_size: 200000, current_usage: 100000 },
        model: { id: 'claude-sonnet-4-20250514' },
      });
      const sl = contextUsageService.getAllStatusLine()['pty1']!;
      expect(sl.model).toBe('claude-sonnet-4-20250514');
    });

    it('handles malformed cost gracefully (non-numeric fields)', () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: { context_window_size: 200000, current_usage: 100000 },
        cost: {
          total_cost_usd: 'not a number' as unknown as number,
          total_duration_ms: null as unknown as number,
        },
      });
      const sl = contextUsageService.getAllStatusLine()['pty1']!;
      expect(sl.cost).toEqual({
        totalCostUsd: 0,
        totalDurationMs: 0,
        totalApiDurationMs: 0,
        totalLinesAdded: 0,
        totalLinesRemoved: 0,
      });
    });
  });

  describe('unregister', () => {
    it('removes status line data for a PTY', () => {
      contextUsageService.updateFromStatusLine('pty1', {
        context_window: { context_window_size: 200000, current_usage: 100000 },
      });
      expect(contextUsageService.getAllStatusLine()['pty1']).toBeDefined();
      contextUsageService.unregister('pty1');
      expect(contextUsageService.getAllStatusLine()['pty1']).toBeUndefined();
    });
  });
});
