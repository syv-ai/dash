import { chord, type Chord } from '@shared/keyChord';
import { os, type Os } from '@renderer/lib';

/** A key Monaco keeps in the file, though it is also a Dash command's: what it does there. */
interface EditorKeptKey {
  does: string;
  chord: Chord;
}

/** Monaco's own chords that are also Dash's defaults: the editor keeps them. */
const EDITOR_KEEPS: Readonly<Record<Os, readonly EditorKeptKey[]>> = {
  darwin: [
    { does: 'Delete line', chord: chord('Meta+Shift+k') },
    { does: 'Previous match', chord: chord('Meta+Shift+g') },
  ],
  linux: [
    { does: 'Delete line', chord: chord('Ctrl+Shift+k') },
    { does: 'Block comment', chord: chord('Ctrl+Shift+a') },
  ],
  win32: [{ does: 'Delete line', chord: chord('Ctrl+Shift+k') }],
};

/** The keys the editor keeps on `on`, for Settings to list. */
export const editorKeptKeys = (on: Os = os): readonly EditorKeptKey[] => EDITOR_KEEPS[on];
