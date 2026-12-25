/**
 * How a store writes the person's changes to main while it shows them at once
 * (an optimistic write), and reads main's rows back beside those writes.
 *
 * Main answers calls in the order they are made. Two rules follow:
 * - one thing's writes go one after another (`keyedQueue`), so each is built
 *   on what the one before it got back (a revision, a version), never on one
 *   it has moved past;
 * - a read asked before a write, or answered while one is still unanswered,
 *   may lack it while the store already shows it (`writeStamps`): such a read
 *   is dropped and asked again once main has answered every write.
 *
 * A write refused because someone else changed the thing first (the agent)
 * leaves the store showing theirs; `offerMine` offers the person's back.
 */
import { caught } from '@shared/caught';
import { toast } from './toast';

/** Runs each key's jobs one after another. */
export interface KeyedQueue {
  /** Run `job` once every job queued for `key` before it has settled, however
   *  it settled. With none in flight it starts at once, so its call to main
   *  goes in order with the caller's other calls. */
  run<T>(key: string, job: () => Promise<T>): Promise<T>;
}

/** Per key, the jobs queued and not yet settled. */
export function keyedQueue(): KeyedQueue {
  const tails = new Map<string, Promise<unknown>>();
  return {
    run<T>(key: string, job: () => Promise<T>): Promise<T> {
      // A job that throws at once settles as one that rejects, either way.
      const start = () => new Promise<T>((resolve) => resolve(job()));
      const prev = tails.get(key);
      const queued = prev ? prev.then(start, start) : start();
      tails.set(key, queued);
      const settled = () => {
        if (tails.get(key) === queued) tails.delete(key);
      };
      void queued.then(settled, settled);
      return queued;
    },
  };
}

/** Per key, the writes made and the ones main has not answered yet. */
export interface WriteStamps {
  /** A write of `key`'s is sent: the returned call says main answered it
   *  (only the first call counts). */
  begin(key: string): () => void;
  /** Before asking main for `key`'s rows: the stamp `stale` takes back. */
  ask(key: string): number;
  /** Whether a reply to a read asked at `asked` may lack one of the person's
   *  writes: one was made since, or one is unanswered still. */
  stale(key: string, asked: number): boolean;
  /** Resolves once main has answered every write of `key` begun so far. */
  settled(key: string): Promise<void>;
  /** Send a write of `key`'s now, as `begin` and its answer: a failure is
   *  the caller's to show (the store already shows the write). */
  send(key: string, call: () => Promise<unknown>): void;
  /** Read `key`'s rows again with `fetch` once main has answered its writes,
   *  for a reply `stale` dropped: one read however many replies were dropped
   *  meanwhile (the first `fetch` given). */
  reask(key: string, fetch: () => Promise<void>): Promise<void>;
}

export function writeStamps(): WriteStamps {
  type Stamp = { made: number; open: number; drained: Array<() => void> };
  const stamps = new Map<string, Stamp>();
  const reasks = new Map<string, Promise<void>>();
  const of = (key: string): Stamp => {
    let s = stamps.get(key);
    if (!s) stamps.set(key, (s = { made: 0, open: 0, drained: [] }));
    return s;
  };
  const begin = (key: string) => {
    const s = of(key);
    s.made += 1;
    s.open += 1;
    let answered = false;
    return () => {
      if (answered) return;
      answered = true;
      s.open -= 1;
      if (s.open === 0) for (const resume of s.drained.splice(0)) resume();
    };
  };
  const settled = (key: string) =>
    new Promise<void>((resume) => {
      const s = stamps.get(key);
      if (!s || s.open === 0) resume();
      else s.drained.push(resume);
    });
  return {
    begin,
    ask: (key) => of(key).made,
    stale: (key, asked) => {
      const s = stamps.get(key);
      return (s?.made ?? 0) !== asked || (s?.open ?? 0) > 0;
    },
    settled,
    send: (key, call) => {
      const done = begin(key);
      // A bridge that throws at once rejects here, and the write is answered still.
      void new Promise((resolve) => resolve(call()))
        .catch((err: unknown) => caught('writes.send', err))
        .finally(done);
    },
    reask: (key, fetch) => {
      let asked = reasks.get(key);
      if (!asked) {
        asked = settled(key).then(() => {
          // Gone before the read: a reply it drops asks again.
          reasks.delete(key);
          return fetch();
        });
        reasks.set(key, asked);
      }
      return asked;
    },
  };
}

/** A line of the text a conflict toast quotes. */
const QUOTE_CHARS = 80;

export interface MineOffer {
  /** One toast per thing: a later conflict on it replaces the toast. */
  key: string;
  /** What the toast quotes (cut to a line): the person's text, or theirs;
   *  null when they cleared it. */
  quote: string | null;
  /** Whose text `quote` is, said before it ("Theirs"); none for the person's own. */
  whose?: string;
  /** The action's label: 'Use mine', or 'Restore mine' for a thing deleted. */
  label?: string;
  /** Write the person's text over theirs. */
  use: () => void;
}

/**
 * The person's write was refused: someone else changed the thing first, and
 * the store shows theirs. A sticky toast offers the person's text back,
 * since it lives only there until they choose; its ✕ keeps theirs.
 */
export function offerMine(title: string, o: MineOffer): void {
  const { quote, whose } = o;
  const cut =
    quote === null ? null : quote.length > QUOTE_CHARS ? `${quote.slice(0, QUOTE_CHARS)}…` : quote;
  toast.offer(title, {
    key: o.key,
    sticky: true,
    description: cut === null ? 'They cleared it.' : whose ? `${whose}: ${cut}` : cut,
    action: { label: o.label ?? 'Use mine', onClick: o.use },
  });
}
