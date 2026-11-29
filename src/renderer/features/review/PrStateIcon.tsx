import type { PrState } from '@shared/types';
import { prStateIcon, prStatusText } from './prStatus';

/** A PR's state icon in its state's colour (D133), for a surface below
 *  review that is handed it (History's PR row). */
export function PrStateIcon({ state }: { state: PrState }) {
  const Icon = prStateIcon(state);
  return <Icon size={14} strokeWidth={1.8} className={prStatusText(state)} aria-hidden />;
}
