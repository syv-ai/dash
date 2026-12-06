import { Star } from 'lucide-react';
import { RowMark } from '@renderer/ui/components';

/**
 * A favourite task's mark beside its name: lucide `Star` as an outline,
 * stroked in the `changed` gold like the main-checkout M before it.
 * A label, not a control: favouriting is a menu item.
 */
export function FavoriteStar() {
  return (
    <RowMark tip="Favourite" label="Favourite" tone="changed">
      <Star size={11} strokeWidth={1.8} />
    </RowMark>
  );
}
