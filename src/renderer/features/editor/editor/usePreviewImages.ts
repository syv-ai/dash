import { useCallback, useMemo } from 'react';
import type { PreviewImage } from '@shared/editor';
import { useTreeVersion, isOutsideWorktree } from '@renderer/features/files';
import { createResource, ipc, useResource } from '@renderer/platform';
import { previewImageSources, type PreviewKind } from './previewDocument';
import { resolveImageSrc, type ImageShown } from './previewImages';

const REFUSED: Record<Extract<PreviewImage, { refused: unknown }>['refused'], string> = {
  outside: 'Not shown: outside this project',
  type: 'Not shown: not a PNG, JPEG, GIF, WebP, SVG or AVIF image',
  size: 'Not shown: too big to preview',
  missing: 'Not found',
};

interface ImagesKey {
  cwd: string;
  /** The files, sorted and distinct. */
  paths: readonly string[];
  /** The tree's version under `cwd`: a change there reads them again. */
  treeVersion: number;
}

interface ImagesRead {
  cwd: string;
  images: ReadonlyMap<string, PreviewImage>;
}

/** A preview's local images, read through main in one call per set, so main
 *  holds the document to its cap. A failed read shows each as missing. */
const previewImages = createResource<ImagesKey, ImagesRead>({
  name: 'preview images',
  key: ({ cwd, paths, treeVersion }) => JSON.stringify([cwd, treeVersion, paths]),
  fetch: async ({ cwd, paths }) => {
    const resp = await ipc().invoke('editor:readImages', { cwd, paths: [...paths] });
    const images: PreviewImage[] =
      resp.success && resp.data ? resp.data : paths.map(() => ({ refused: 'missing' }));
    return { cwd, images: new Map(paths.map((p, i) => [p, images[i]!])) };
  },
  // Data URIs are big: hold the last set beside the one shown, no more.
  keep: 1,
});

/**
 * What the preview of `text` (the file `filePath` in `cwd`) shows for each
 * `<img src>`: its local files read through main, and read again when a file
 * under `cwd` changes (the tree's watch; an outside document's folder isn't
 * watched). A read in flight keeps the last one's images (`keepPrevious`),
 * so typing doesn't flash them.
 */
export function usePreviewImages(
  cwd: string,
  filePath: string,
  kind: PreviewKind,
  text: string,
): (src: string) => ImageShown | null {
  const { bySrc, paths } = useMemo(() => {
    const bySrc = new Map(
      previewImageSources(kind, text).map((src) => [src, resolveImageSrc(filePath, src)]),
    );
    const paths = [
      ...new Set([...bySrc.values()].flatMap((r) => (r.kind === 'file' ? [r.path] : []))),
    ].sort();
    return { bySrc, paths };
  }, [kind, text, filePath]);

  const watching = paths.length > 0 && !isOutsideWorktree(filePath);
  const treeVersion = useTreeVersion(cwd, watching);
  const { data: read } = useResource(
    previewImages,
    paths.length > 0 ? { cwd, paths, treeVersion } : null,
    { keepPrevious: true },
  );

  return useCallback(
    (src: string): ImageShown | null => {
      const ref = bySrc.get(src);
      if (!ref || ref.kind === 'data') return null;
      if (ref.kind === 'remote') return ref;
      if (ref.kind === 'refused') return { kind: 'missing', reason: REFUSED.outside };
      // Kept from another set while this one reads: only a read of this folder counts.
      const image = read?.cwd === cwd ? read.images.get(ref.path) : undefined;
      if (!image) return { kind: 'pending' };
      return 'dataUri' in image
        ? { kind: 'data', uri: image.dataUri }
        : { kind: 'missing', reason: REFUSED[image.refused] };
    },
    [bySrc, read, cwd],
  );
}
