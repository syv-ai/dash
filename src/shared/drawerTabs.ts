export type TabKind = 'shell' | 'tui' | 'service';

export interface Tab {
  id: string;
  taskId: string;
  kind: TabKind;
  featureId: string | null;
  label: string;
  position: number;
  createdAt: number;
}

interface AddTabBase {
  label?: string;
  featureId?: string;
}

/**
 * A new tab. A shell may come without an id (it gets a fresh one); a TUI or a
 * service tab names the PTY main already runs for it.
 */
export type AddTabOpts =
  | (AddTabBase & { kind: 'shell'; id?: string })
  | (AddTabBase & { kind: 'tui' | 'service'; id: string });
