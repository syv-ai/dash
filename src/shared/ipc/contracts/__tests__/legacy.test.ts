import { describe, expectTypeOf, it } from 'vitest';
import type { InvokeMap, SendMap } from '../../index';
import type { ArgsIn, Contract, InvokeChannel, ResponseOf, SendChannel } from '../index';

// While a domain is in both forms, its contract must say what its map entry
// said: the same arguments for the caller and the same answer, key for key
// (an optional key one side drops fails too, which plain assignability lets through).

/** The contract's channels still in a map: the ones being proved. */
type Proving<M, C> = Extract<C, keyof M>;

describe('the contract against the maps it replaces', () => {
  it('takes and answers what each invoke channel did', () => {
    type C = Proving<InvokeMap, InvokeChannel>;
    expectTypeOf<{ [K in C]: ArgsIn<Contract[K]> }>().toEqualTypeOf<{
      [K in C]: InvokeMap[K]['args'];
    }>();
    expectTypeOf<{ [K in C]: ResponseOf<Contract[K]> }>().toEqualTypeOf<{
      [K in C]: InvokeMap[K]['result'];
    }>();
  });

  it('takes what each send channel did', () => {
    type C = Proving<SendMap, SendChannel>;
    expectTypeOf<{ [K in C]: ArgsIn<Contract[K]> }>().toEqualTypeOf<{
      [K in C]: SendMap[K]['args'];
    }>();
  });
});
