import { create } from 'zustand';

/** The task's terminal drawer's `animate` flag: set as a move starts (the
 *  shell's toggle, the rail's open), cleared once it has eased. */
export const useShellDrawer = create<{ animating: boolean }>(() => ({ animating: false }));

export const setShellDrawerAnimating = (animating: boolean): void =>
  useShellDrawer.setState({ animating });
