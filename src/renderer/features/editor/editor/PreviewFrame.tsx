import { useMemo, useReducer } from 'react';
import { roleColor } from '../monacoTheme';
import { askToRunScripts, useScriptState, type FileVersion } from './htmlScripts';
import {
  previewDocument,
  previewImageSources,
  runningDocument,
  type PreviewKind,
  type PreviewPalette,
} from './previewDocument';
import { RunningFrame } from './RunningFrame';
import { hasScripts } from './scriptsIn';
import { mountedWith, srcdocNavigation, stallDeadline } from './srcdocNavigation';
import { usePreviewImages } from './usePreviewImages';
import { clock, usePassed } from '@renderer/platform';
import { Banner, sheetSurface } from '@renderer/ui/blocks';
import { useMeasure } from '@renderer/ui/hooks';
import { cn } from '@renderer/lib';

interface PreviewFrameProps {
  kind: PreviewKind;
  /** The editor's root and the file's path in it: its relative images
   *  resolve from the file's folder (`usePreviewImages`). */
  cwd: string;
  filePath: string;
  /** The file's text (the live buffer, so unsaved edits show). */
  text: string;
  /** The version of the file shown, which is what may run its scripts. */
  version: FileVersion;
  /** `text` is this version's: while a tab step or another view loads it, the editor still holds
   *  the last one's, which must not run on this one's permission. */
  textIsVersions: boolean;
  isDark: boolean;
  /** The editor's background, which the Markdown page takes. */
  background: string | undefined;
}

/** A role token resolved from the page; empty (the declaration then drops,
 *  leaving the browser's default) when it can't be read. */
const token = (name: string) => roleColor(name, '');

/** Dash's role tokens as the preview document wants them (read when the
 *  theme changes, as the Monaco theme reads them). */
function palette(isDark: boolean, background: string | undefined): PreviewPalette {
  return {
    dark: isDark,
    ground: background ?? token('--well'),
    ink: token('--ink'),
    muted: token('--ink-2'),
    line: token('--line'),
    codeBg: token('--select'),
    link: token('--link'),
    codeInk: token('--code-ink'),
  };
}

/**
 * A file rendered from its text (Markdown or HTML), untrusted content shown
 * in a sandboxed iframe: no `allow-same-origin` (an opaque origin: no
 * access to Dash, its storage or `window.electronAPI`), no `allow-scripts`
 * and no `allow-forms`. `allow-popups` only lets a link's click become a
 * window-open request, which main hands to its link opener and denies
 * (`window.ts`); main also stops the frame navigating anywhere. The
 * document's own CSP blocks the network (`previewDocument`): a relative
 * image comes inlined, read through main (`usePreviewImages`). HTML shows as
 * authored on a neutral white page, as a browser shows it; once the person
 * lets its scripts run (`htmlScripts`), in a `RunningFrame`.
 */
export function PreviewFrame({
  kind,
  cwd,
  filePath,
  text,
  version,
  textIsVersions,
  isDark,
  background,
}: PreviewFrameProps) {
  const images = usePreviewImages(cwd, filePath, kind, text);
  const scripts = useScriptState(version);
  const scripted = useMemo(
    () => kind === 'html' && textIsVersions && hasScripts(text),
    [kind, textIsVersions, text],
  );
  const running = scripted && scripts.state === 'on';
  const doc = useMemo(() => {
    if (!running) return previewDocument(kind, text, palette(isDark, background), images);
    const reading = previewImageSources(kind, text).some((src) => images(src)?.kind === 'pending');
    return reading ? null : runningDocument(text, images);
  }, [running, kind, text, isDark, background, images]);
  // The frame mounts only while it has a size: one made out of sight (the
  // narrow sidebar keeps the editor mounted, hidden) never painted once shown.
  const [box, size] = useMeasure<HTMLDivElement>();
  const shown = !!size && size.width > 0 && size.height > 0;
  return (
    <div className={cn('flex h-full w-full flex-col', sheetSurface)}>
      {scripted && !running && (
        <Banner
          className="m-2 shrink-0"
          actions={[
            {
              label: scripts.asks ? 'Run scripts…' : 'Run scripts',
              onAction: () => void askToRunScripts(version),
            },
          ]}
        >
          {scripts.state === 'stopped'
            ? 'Scripts were stopped: Dash didn’t answer while this file ran them.'
            : 'Scripts are off in this file.'}
        </Banner>
      )}
      <div ref={box} className="min-h-0 w-full flex-1">
        {shown &&
          (running ? (
            <RunningFrame key={scripts.key} version={scripts.key} html={doc} />
          ) : (
            <SrcdocFrame kind={kind} doc={doc ?? ''} />
          ))}
      </div>
    </div>
  );
}

/** The sandboxed frame, given one document at a time (`srcdocNavigation`); busy while it loads. */
function SrcdocFrame({ kind, doc }: { kind: PreviewKind; doc: string }) {
  const [nav, dispatch] = useReducer(srcdocNavigation, doc, mountedWith);
  const stallDue = usePassed(stallDeadline(nav));
  // Set during render (React's state-from-props pattern): `latest` is the last doc passed.
  if (nav.latest !== doc) dispatch({ type: 'want', doc, at: clock.now() });
  else if (stallDue) dispatch({ type: 'stalled' });
  return (
    <iframe
      key={nav.frame}
      title={kind === 'html' ? 'HTML preview' : 'Markdown preview'}
      srcDoc={nav.given}
      sandbox="allow-popups"
      aria-busy={nav.loading}
      onLoad={() => dispatch({ type: 'loaded' })}
      className={cn('h-full w-full border-0', kind === 'html' && 'bg-white')}
    />
  );
}
