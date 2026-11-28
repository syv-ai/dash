import { useEffect } from 'react';
import { useWizardToasts } from '@renderer/features/ports/views';
import { useMergedPrToast } from './useMergedPrToast';
import { useReleaseNotesToast } from './useReleaseNotesToast';
import { useReviewCommentsToast } from './useReviewCommentsToast';
import { toast } from '@renderer/platform';

/** The features that raise toasts on their own (store subscriptions, the
 *  ports wizard) and the bridge for toasts main raises. Renders nothing. */
export function ToastSources() {
  useWizardToasts();
  useReleaseNotesToast();
  useMergedPrToast();
  useReviewCommentsToast();
  useEffect(() => window.electronAPI.onToast(toast.fromMain), []);
  return null;
}
