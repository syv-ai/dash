import { Skeleton } from '@renderer/ui/primitives';
import { Section } from '../GalleryParts';

/** Placeholders the size of what is loading: a usage ring's column (ring,
 *  label, reset time) and a list row's two lines. */
export function Skeletons() {
  return (
    <Section title="Skeleton">
      <div className="flex items-start gap-6">
        <div className="flex flex-col items-center gap-2">
          <Skeleton shape="circle" className="size-16" />
          <Skeleton className="h-4 w-10" />
          <Skeleton className="h-4 w-14" />
        </div>
        <div className="flex flex-1 flex-col gap-2 pt-1">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
    </Section>
  );
}
