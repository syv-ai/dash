import { toast } from '@renderer/platform';

/** Runs an input to a session; what that refused shows as a toast. False when it was. */
export async function tell(title: string, input: Promise<unknown>): Promise<boolean> {
  try {
    await input;
    return true;
  } catch (err) {
    toast.failure(title, err);
    return false;
  }
}
