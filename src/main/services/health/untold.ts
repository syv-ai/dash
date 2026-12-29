import { isExpected } from '@shared/caught';

/** Whether a failure of a read every sample makes is still to be told: an expected one and a
 *  fault once a run each, so a timeout doesn't keep a fault after it quiet. */
export function untold(): (err: unknown) => boolean {
  const told = { expected: false, fault: false };
  return (err) => {
    const kind = isExpected(err) ? 'expected' : 'fault';
    const isFirst = !told[kind];
    told[kind] = true;
    return isFirst;
  };
}
