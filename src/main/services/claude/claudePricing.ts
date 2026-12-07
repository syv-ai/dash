import type { TokenUsage } from '@shared/sessionTypes';

interface Rates {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
}

/** A five-minute cache write costs 1.25× the input rate on every model. */
const CACHE_WRITE_MULTIPLIER = 1.25;

const rates = (input: number, output: number, cacheRead = input / 10): Rates => ({
  inputPerMTok: input,
  outputPerMTok: output,
  cacheReadPerMTok: cacheRead,
});

/**
 * List prices by model id, most specific first: prices change within a family
 * (Opus 4.1 costs three times Opus 4.5), so a family name alone misprices.
 */
const PRICES: readonly (readonly [RegExp, Rates])[] = [
  [/(fable|mythos)-5-2/, rates(8, 40, 0.2)],
  [/fable|mythos/, rates(10, 50)],
  [/opus-5-5/, rates(4, 20, 0.2)],
  [/opus-(5|4-[5-9])/, rates(5, 25)],
  [/opus/, rates(15, 75)],
  [/sonnet-5-5/, rates(2, 10, 0.1)],
  [/sonnet-5/, rates(2, 10)],
  [/haiku-5-5/, rates(0.1, 0.5)],
  [/haiku/, rates(1, 5)],
];

/** Sonnet 4's price, for older Sonnets and any id the table doesn't know. */
const FALLBACK = rates(3, 15);

export function ratesFor(modelId: string | undefined): Rates {
  const id = modelId?.toLowerCase() ?? '';
  return PRICES.find(([pattern]) => pattern.test(id))?.[1] ?? FALLBACK;
}

export function computeCostUsd(usage: TokenUsage | undefined, modelId: string | undefined): number {
  if (!usage) return 0;
  const r = ratesFor(modelId);
  const input = usage.input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  return (
    (input * r.inputPerMTok) / 1_000_000 +
    (output * r.outputPerMTok) / 1_000_000 +
    (cacheRead * r.cacheReadPerMTok) / 1_000_000 +
    (cacheWrite * r.inputPerMTok * CACHE_WRITE_MULTIPLIER) / 1_000_000
  );
}
