import { z } from 'zod';
import type { AppMenuModel } from '../../appMenu';
import type { ControlInfo } from '../../control';
import { isAbsolutePath } from '../../paths';
import type { SecretStorage } from '../../taskEnv';
import { invoke, returns, send, type DomainContract } from './define';

const chordSchema = z.object({
  meta: z.boolean(),
  ctrl: z.boolean(),
  alt: z.boolean(),
  shift: z.boolean(),
  key: z.string().min(1),
  physical: z.boolean().optional(),
});
const menuEntrySchema = z.union([
  z.object({
    id: z.string(),
    label: z.string(),
    chord: chordSchema.nullable(),
    enabled: z.boolean(),
  }),
  z.object({ separator: z.literal(true) }),
]);
const menuSchema: z.ZodType<AppMenuModel, AppMenuModel> = z.object({
  file: z.array(menuEntrySchema),
  go: z.array(menuEntrySchema),
});

/** App info, dialogs, the clipboard, external/editor/IDE launch, the app menu and control info. */
export const appContract = {
  'app:getVersion': invoke([], returns<string>()),
  /** How this run keeps the secrets Dash saves: encrypted or not, and whether it may write them. */
  'app:secretStorage': invoke([], returns<SecretStorage>()),
  'app:showOpenDialog': invoke([], returns<string[]>()),
  /** The files the person picks, the dialog opening in `folder`; none when they cancel. */
  'app:pickFiles': invoke([z.object({ folder: z.string() })], returns<string[]>()),
  'app:clipboardReadText': invoke([], returns<string>()),
  'app:clipboardHasImage': invoke([], returns<boolean>()),
  /** Writes the picture on the clipboard to a temporary file; its path, or null where there is none. */
  'app:clipboardSaveImage': invoke([], returns<string | null>()),
  'app:openInEditor': invoke([
    z.object({
      cwd: z.string(),
      filePath: z.string(),
      line: z.number().optional(),
      col: z.number().optional(),
    }),
  ]),
  'app:openInIDE': invoke([
    z.object({
      folderPath: z.string(),
      ide: z.string().optional(),
      customCommand: z.object({ path: z.string(), args: z.array(z.string()) }).optional(),
    }),
  ]),
  'app:detectAvailableIDEs': invoke([], returns<Array<{ id: string; label: string }>>()),
  'app:pickExecutable': invoke([], returns<string | null>()),
  'app:getControlInfo': invoke([], returns<ControlInfo>()),
  'app:clipboardWriteText': send([z.string()]),
  /** Reveal an absolute path in the OS file manager (Finder on macOS). */
  'app:showItemInFolder': send([z.string().refine(isAbsolutePath, 'must be a full path')]),
  /** The person's Allow / Deny for an `app:orchestratorAccessRequest`. */
  'app:orchestratorAccessAnswer': send([z.object({ id: z.string(), allowed: z.boolean() })]),
  /** The app menu's command items, whenever a command or its key changes. */
  'app:setMenu': send([menuSchema]),
  /** Dash's chords that a frame in the sender's window leaves to it, as the keyboard goes into one: each
   *  comes back as `app:frameKey` when it is pressed there. */
  'app:setFrameChords': send([z.array(chordSchema)]),
  /** Close the sender's window (the Close window command). */
  'app:closeWindow': send([]),
} satisfies DomainContract<'app'>;
