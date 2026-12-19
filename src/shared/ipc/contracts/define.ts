import type { z } from 'zod';
import type { IpcFailure, IpcResponse } from '../../ipcResponse';

declare const RESULT: unique symbol;

/** What an invoke channel answers, as a type only: main is the trusted side, so its answers are not parsed. */
export interface Returns<T, Coded extends IpcFailure> {
  readonly [RESULT]?: [T, Coded];
}

/** `T` is the data a success carries; `Coded` names the failures that carry data (`IpcResponse`). */
export const returns = <T = void, Coded extends IpcFailure = never>(): Returns<T, Coded> => ({});

type Schemas = readonly z.ZodType[];

/** A channel the renderer invokes and awaits: one schema per positional argument, and its answer. */
export interface InvokeDef<
  A extends Schemas = Schemas,
  T = unknown,
  Coded extends IpcFailure = IpcFailure,
> {
  readonly kind: 'invoke';
  readonly args: A;
  readonly result: Returns<T, Coded>;
}

/** A channel the renderer sends without awaiting an answer. */
export interface SendDef<A extends Schemas = Schemas> {
  readonly kind: 'send';
  readonly args: A;
}

/** With no `result`, a channel answers no data. An overload, not a default: under `satisfies` a defaulted `T` would be inferred from the contextual type, as `unknown`. */
export function invoke<const A extends Schemas>(args: A): InvokeDef<A, void, never>;
export function invoke<const A extends Schemas, T, Coded extends IpcFailure>(
  args: A,
  result: Returns<T, Coded>,
): InvokeDef<A, T, Coded>;
export function invoke(args: Schemas, result: Returns<unknown, IpcFailure> = {}): InvokeDef {
  return { kind: 'invoke', args, result };
}

export const send = <const A extends Schemas>(args: A): SendDef<A> => ({ kind: 'send', args });

/** A domain's channels: every key is `<domain>:<name>`. */
export type DomainContract<D extends string> = Record<`${D}:${string}`, InvokeDef | SendDef>;

/** A trailing argument whose schema accepts `undefined` may be left out. */
type OptionalTail<T extends unknown[]> = T extends [...infer Head, infer Last]
  ? undefined extends Last
    ? [...OptionalTail<Head>, Last?]
    : T
  : T;

type Inputs<A> = { -readonly [K in keyof A]: z.input<A[K]> };
type Outputs<A> = { -readonly [K in keyof A]: z.output<A[K]> };

/** What the caller passes: each schema's input. */
export type ArgsIn<D> = D extends { readonly args: infer A }
  ? OptionalTail<Extract<Inputs<A>, unknown[]>>
  : never;

/** What the handler gets: each schema's output (defaults applied, unknown keys dropped). */
export type ArgsOut<D> = D extends { readonly args: infer A }
  ? OptionalTail<Extract<Outputs<A>, unknown[]>>
  : never;

/** What a handler returns on success. */
export type DataOf<D> = D extends InvokeDef<Schemas, infer T, IpcFailure> ? T : never;

/** What the caller gets back. */
export type ResponseOf<D> =
  D extends InvokeDef<Schemas, infer T, infer Coded> ? IpcResponse<T, Coded> : never;
