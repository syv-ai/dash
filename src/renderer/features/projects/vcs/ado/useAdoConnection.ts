import { caught } from '@shared/caught';
import { trimEnd } from '@shared/trimChars';
import { errorText } from '@renderer/lib';
import { useState } from 'react';
import type { AdoTokenKept } from '@shared/ado';
import { adoOrganizationKey } from '@shared/urls';
import { ipc } from '@renderer/platform';
import { saveAdoConfig } from './adoConfig';

function normalizeUrl(url: string): string {
  return trimEnd(url, '/');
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
  /** Main holds a token for the organization typed, which a blank field keeps. */
  savedToken: boolean;
  isUrlValid: boolean;
  canSubmit: boolean;
  handleTest: () => Promise<void>;
  handleSave: () => Promise<void>;
}

interface UseAdoConnectionOptions {
  projectId: string;
  initialOrgUrl?: string;
  initialProject?: string;
  /** The organization main holds a usable token for, if any: the field may
   *  stay blank while the organization is that one (main checks it too). */
  savedTokenOrg?: string | null;
  onSaved?: (tokenKept: AdoTokenKept) => void;
}

export function useAdoConnection({
  projectId,
  initialOrgUrl = '',
  initialProject = '',
  savedTokenOrg = null,
  onSaved,
}: UseAdoConnectionOptions): AdoConnectionState {
  const [orgUrl, setOrgUrl] = useState(initialOrgUrl);
  const [project, setProject] = useState(initialProject);
  const [pat, setPat] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AdoTestOutcome | null>(null);
  const [saving, setSaving] = useState(false);

  const isUrlValid = orgUrl.startsWith('https://');
  const org = adoOrganizationKey(orgUrl);
  const savedToken =
    org != null && savedTokenOrg != null && org === adoOrganizationKey(savedTokenOrg);
  const canSubmit = isUrlValid && !!project && (!!pat || savedToken);

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const resp = await ipc().invoke(
        'ado:testConnection',
        { organizationUrl: normalizeUrl(orgUrl), project, pat },
        projectId,
      );
      setTestResult(
        resp.success
          ? 'success'
          : { error: resp.error || 'Connection failed. Check the details above.' },
      );
    } catch (err) {
      caught('adoConnection.test', err);
      setTestResult({ error: errorText(err) });
    } finally {
      setTesting(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      const normalized = normalizeUrl(orgUrl);
      const tokenKept = await saveAdoConfig(projectId, {
        organizationUrl: normalized,
        project,
        pat,
      });
      setOrgUrl(normalized);
      onSaved?.(tokenKept);
    } catch (err) {
      caught('adoConnection.save', err);
      setTestResult({ error: errorText(err) });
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
    savedToken,
    isUrlValid,
    canSubmit,
    handleTest,
    handleSave,
  };
}
