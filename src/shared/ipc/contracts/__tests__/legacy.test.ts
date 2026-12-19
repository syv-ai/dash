import { describe, expectTypeOf, it } from 'vitest';
import type { InvokeMap, SendMap } from '../../index';
import type { ArgsIn, Contract, InvokeChannel, ResponseOf, SendChannel } from '../index';

// While a domain is in both forms, its contract must say what its map entry
// said: the same arguments for the caller and the same answer, key for key
// (an optional key one side drops fails too, which plain assignability lets through).

type Legacy<M, C> = C extends keyof M ? M[C] : never;

describe('the contract against the maps it replaces', () => {
  it('takes and answers what each invoke channel did', () => {
    expectTypeOf<{ [C in InvokeChannel]: ArgsIn<Contract[C]> }>().toEqualTypeOf<{
      [C in InvokeChannel]: Legacy<InvokeMap, C>['args'];
    }>();
    expectTypeOf<{ [C in InvokeChannel]: ResponseOf<Contract[C]> }>().toEqualTypeOf<{
      [C in InvokeChannel]: Legacy<InvokeMap, C>['result'];
    }>();
  });

  it('takes what each send channel did', () => {
    expectTypeOf<{ [C in SendChannel]: ArgsIn<Contract[C]> }>().toEqualTypeOf<{
      [C in SendChannel]: Legacy<SendMap, C>['args'];
    }>();
  });
});
