import React, { useEffect, useRef } from 'react';
import type { editor as monacoEditor } from 'monaco-editor';
import { Loader2 } from 'lucide-react';
import type { LoadState } from './useFileLoad';
import { DiffEditorHost } from './DiffEditorHost';
import type { EditorTheme } from '../binding/extensions/appearance';
import { EASE, MOTION_MS, reducedMotion } from '@renderer/lib';

/** The opacity a newly shown file settles in from. */
const FILE_SETTLE_FROM = 0.4;

interface Props {
  displayed: LoadState;
  currentState: LoadState;
  /** The diff widget's options (`diffOptions`). */
  options: monacoEditor.IDiffEditorConstructionOptions;
  theme: EditorTheme;
  /** The widget mounted (null: it is going); see `DiffEditorHost`. */
  onMount(
    editor: monacoEditor.IStandaloneDiffEditor | null,
    monaco?: typeof import('monaco-editor'),
  ): void;
  /** Caller passes a ref-callback so it can render comment widgets and the
   *  inline-input popover into the editor area. */
  areaRef: (el: HTMLDivElement | null) => void;
  /** Bumped each time the user opens a new file, once it has loaded: the
   *  Monaco wrapper settles in place with the content swap. Monaco itself
   *  stays mounted to preserve the no-flash behavior. */
  fileFadeNonce: number;
  /** Extra children rendered inside the editor area (after Monaco). Used for
   *  the loading pill, save button, comment widgets, etc. */
  children?: React.ReactNode;
}

export function EditorViewport({
  displayed,
  currentState,
  options,
  theme,
  onMount,
  areaRef,
  fileFadeNonce,
  children,
}: Props) {
  // The new file settles in place (U6): its opacity eases up from
  // FILE_SETTLE_FROM, never from clear (a blink) and never with a move (a
  // page of code sliding is dizzying). On the wrapper, so Monaco's DOM stays.
  const monacoWrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = monacoWrapRef.current;
    if (fileFadeNonce === 0 || !el || reducedMotion()) return;
    el.getAnimations().forEach((a) => a.cancel());
    el.animate([{ opacity: FILE_SETTLE_FROM }, { opacity: 1 }], {
      duration: MOTION_MS.calm,
      easing: EASE.settle,
    });
  }, [fileFadeNonce]);

  return (
    <div ref={areaRef} className="flex-1 relative overflow-hidden">
      {currentState.kind === 'loading' && displayed.kind !== 'loaded' && (
        <div className="flex items-center justify-center h-full">
          <div className="flex items-center gap-3">
            <Loader2 size={16} className="animate-spin text-primary" />
            <span className="text-base text-muted-fade-50">Loading…</span>
          </div>
        </div>
      )}
      {currentState.kind === 'empty' && (
        <div className="flex items-center justify-center h-full">
          <span className="text-base text-muted-fade-50">Select a file from the sidebar</span>
        </div>
      )}
      {currentState.kind === 'error' && (
        <div className="flex items-center justify-center h-full">
          <span className="text-base text-destructive">{currentState.message}</span>
        </div>
      )}
      {displayed.kind === 'loaded' && displayed.isBinary && (
        <div className="flex items-center justify-center h-full">
          <span className="text-base text-muted-fade-40">Binary file — cannot display diff</span>
        </div>
      )}
      {displayed.kind === 'loaded' && displayed.isLargeFile && (
        <div className="flex items-center justify-center h-full">
          <span className="text-base text-muted-fade-40">
            File too large to preview here (&gt;5 MB).
          </span>
        </div>
      )}
      {displayed.kind === 'loaded' && !displayed.isBinary && !displayed.isLargeFile && (
        // pl-2: a slice of room between the sheet's edge and the line numbers,
        // outside Monaco (it measures its own box, so hit-testing holds).
        <div ref={monacoWrapRef} className="absolute inset-0 pl-2">
          <DiffEditorHost options={options} theme={theme} onMount={onMount} />
        </div>
      )}
      {children}
    </div>
  );
}
