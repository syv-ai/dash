import { z } from 'zod';
import type { PrProvider } from './pr';
import { HIDEABLE_TABS } from './sidebarTabs';
import { countBucket } from './telemetryBuckets';

/** A count the renderer reports, bucketed in main so its exact value never leaves there. */
const count = z.number().int().min(0).transform(countBucket);
const provider = z.enum(['github', 'ado'] satisfies PrProvider[]);

/**
 * The events the renderer sends, each with all it may carry (docs/telemetry.md).
 * The renderer imports only their types (`track`), as zod stays out of its bundle;
 * main holds what arrives to the schema.
 */
export const RENDERER_EVENTS = {
  file_opened: z.strictObject({}),
  html_scripts_answered: z.strictObject({ answer: z.enum(['file', 'always', 'not_now']) }),
  project_switched: z.strictObject({}),
  terminal_drawer_opened: z.strictObject({}),
  task_finder_opened: z.strictObject({}),
  sidebar_mode_changed: z.strictObject({ mode: z.enum(['rail', 'narrow', 'expanded']) }),
  sidebar_tab_shown: z.strictObject({ tab: z.enum(['files', ...HIDEABLE_TABS]) }),
  sidebar_tab_hidden: z.strictObject({
    tab: z.enum(HIDEABLE_TABS),
    level: z.enum(['task', 'project', 'app']),
  }),
  context_window_shown: z.strictObject({}),
  memory_opened: z.strictObject({ surface: z.enum(['task', 'project', 'new_button']) }),
  conversation_screen_reported: z.strictObject({}),
  conversation_name_picked: z.strictObject({ kind: z.enum(['command', 'file', 'agent']) }),
  conversation_message_recalled: z.strictObject({ from: z.enum(['history', 'queue']) }),
  conversation_widget_run: z.strictObject({}),
  conversation_widget_drafted: z.strictObject({}),
  conversation_files_attached: z.strictObject({ count }),
  pr_opened: z.strictObject({ provider }),
  branch_merged: z.strictObject({ provider }),
  memory_warning_acted: z.strictObject({
    source: z.enum(['warning', 'health_row']),
    task_count: count,
  }),
  review_comments_offered: z.strictObject({ count }),
  review_comments_sent: z.strictObject({ count }),
};

export type RendererEvents = typeof RENDERER_EVENTS;
export type RendererEventName = keyof RendererEvents;

/** What follows an event's name where it is captured: its properties, or nothing for
 *  one that has none (`strictObject({})` takes a record of no keys). */
export type EventArgs<S extends z.ZodType> = string extends keyof z.input<S>
  ? []
  : [properties: z.input<S>];
