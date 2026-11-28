import { useState } from 'react';
import { ipc } from '@renderer/platform';
import { saveAdoConfig } from './adoConfig';

function normalizeUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

/** A failed test carries main's message saying what to fix (PAT, project, network). */
export type AdoTestOutcome = 'success' | { error: string };

interface AdoConnectionState {
  orgUrl: string;
  setOrgUrl: (v: string) => void;
  project: string;
  setProject: (v: string) => void;
  pat: string;
  setPat: (v: string) => void;
  testing: boolean;
  testResult: AdoTestOutcome | null;
  setTestResult: (v: AdoTestOutcome | null) => void;
  saving: boolean;
  isUrlValid: boolean;
  canSubmit: boolean;
  handleTest: () => Promise<void>;
  handleSave: () => Promise<void>;
}

interface UseAdoConnectionOptions {
  projectId?: string;
  initialOrgUrl?: string;
  initialProject?: string;
  initialPat?: string;
  onSaved?: () => void;
}

export function useAdoConnection({
  projectId,
  initialOrgUrl = '',
  initialProject = '',
  initialPat = '',
  onSaved,
}: UseAdoConnectionOptions): AdoConnectionState {
  const [orgUrl, setOrgUrl] = useState(initialOrgUrl);
  const [project, setProject] = useState(initialProject);
  const [pat, setPat] = useState(initialPat);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AdoTestOutcome | null>(null);
  const [saving, setSaving] = useState(false);

  const isUrlValid = orgUrl.startsWith('https://');
  const canSubmit = isUrlValid && !!project && !!pat;

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const resp = await ipc().adoTestConnection({
        organizationUrl: normalizeUrl(orgUrl),
        project,
        pat,
      });
      setTestResult(
        resp.success
          ? 'success'
          : { error: resp.error || 'Connection failed. Check the details above.' },
      );
    } catch (err) {
      setTestResult({ error: String(err) });
    } finally {
      setTesting(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      const normalized = normalizeUrl(orgUrl);
      await saveAdoConfig(projectId ?? '', { organizationUrl: normalized, project, pat });
      setOrgUrl(normalized);
      onSaved?.();
    } catch (err) {
      setTestResult({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  return {
    orgUrl,
    setOrgUrl,
    project,
    setProject,
    pat,
    setPat,
    testing,
    testResult,
    setTestResult,
    saving,
    isUrlValid,
    canSubmit,
    handleTest,
    handleSave,
  };
}
