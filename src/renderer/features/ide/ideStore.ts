import { create } from 'zustand';

/** An IDE main found installed, in its detection order. */
export interface DetectedIde {
  id: string;
  label: string;
}

/** The installed IDEs (`ideModule` detects them once at boot); empty until then. */
export const useIdes = create<{ available: DetectedIde[] }>(() => ({ available: [] }));

/** The installed IDEs, for a picker or an "Open in" label. */
export const useAvailableIdes = (): DetectedIde[] => useIdes((s) => s.available);
