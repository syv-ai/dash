import { describe, expectTypeOf, it } from 'vitest';
import type { InvokeMap, SendMap } from '../../index';
import type { ArgsIn, Contract, InvokeChannel, ResponseOf, SendChannel } from '../index';

// While a domain is in both forms, its contract must say what its map entry
// said: the same arguments for the caller and the same answer, key for key
// (an optional key one side drops fails too, which plain assignability lets through).

/** The domains in both forms. */
type Proving = 'autoUpdate' | 'claudeUpdate' | 'devMemory' | 'github' | 'links' | 'telemetry';

type Invokes = Extract<InvokeChannel, `${Proving}:${string}`>;
type Sends = Extract<SendChannel, `${Proving}:${string}`>;

type Legacy<M, C> = C extends keyof M ? M[C] : never;

describe('the contract against the maps it replaces', () => {
  it('takes and answers what each invoke channel did', () => {
    expectTypeOf<{ [C in Invokes]: ArgsIn<Contract[C]> }>().toEqualTypeOf<{
      [C in Invokes]: Legacy<InvokeMap, C>['args'];
    }>();
    expectTypeOf<{ [C in Invokes]: ResponseOf<Contract[C]> }>().toEqualTypeOf<{
      [C in Invokes]: Legacy<InvokeMap, C>['result'];
    }>();
  });

  it('takes what each send channel did', () => {
    expectTypeOf<{ [C in Sends]: ArgsIn<Contract[C]> }>().toEqualTypeOf<{
      [C in Sends]: Legacy<SendMap, C>['args'];
    }>();
  });

  it('proves every channel of a domain in both forms', () => {
    // A contract channel the maps lack would read as `never` on both sides above.
    expectTypeOf<Exclude<Invokes, keyof InvokeMap>>().toEqualTypeOf<never>();
    expectTypeOf<Exclude<Sends, keyof SendMap>>().toEqualTypeOf<never>();
  });
});
