export { openTerminalFileLink, setFileLinkOpener } from './engine/fileLinkOpener';
export type { LinkFolders } from './engine/fileLinkOpener';
export { linkRange } from './engine/fileLinkTarget';
export { pathsIn } from './engine/pathsInText';
export { TERMINAL_FONTS, resolveTerminalFontValue } from './engine/terminalFonts';
export { TERMINAL_THEMES, resolveTheme } from './engine/terminalThemes';
/** @internal Test seam: the default chords test checks no default is a key the terminal keeps. */
export { terminalKeyAction } from './engine/terminalKeys';
export { terminalKeptKeys } from './engine/terminalKeys';
