import { isReleaseIssue } from './model.js';
import {
  applyReportFields,
  planEvidence,
  readField,
  readTextField,
  reportFromFetch,
} from './evidence.js';

export function issueFieldIds(fieldIndex) {
  const custom = [fieldIndex?.build, fieldIndex?.result, fieldIndex?.evidence]
    .filter((field) => field?.ok && /^customfield_\d+$/.test(String(field.id)))
    .map((field) => field.id);
  return ['summary', 'issuetype', 'labels', 'issuelinks', 'attachment', 'updated', 'fixVersions', 'status', ...custom];
}

export function planFromIssue(issue, fieldIndex, extraRefs = []) {
  const evidenceText = fieldIndex?.evidence?.ok ? readTextField(issue.fields, fieldIndex.evidence.id) : null;
  return planEvidence({
    issueId: issue?.id,
    links: issue?.fields?.issuelinks || [],
    evidenceText,
    extraRefs,
  });
}

export function reportsFromResponses(refs, responses, fieldIndex) {
  return (refs || []).map((ref, index) => {
    const response = responses?.[index] || { status: 404, body: null };
    return applyReportFields(reportFromFetch(ref, response.status, response.body), fieldIndex || {});
  });
}

export function releaseInput({
  issue,
  fieldIndex,
  reports = [],
  receipt = null,
  history = [],
  readError = null,
  storageError = false,
  extraRefs = [],
  historyError = null,
  packageBinding = null,
}) {
  if (storageError || readError || !issue) {
    return {
      isRelease: true,
      readError: storageError
        ? 'The receipt store could not be read, so this release cannot be verified.'
        : (readError || 'Jira could not be read, so this release cannot be verified.'),
      release: {
        key: issue?.key || null,
        id: issue?.id ? String(issue.id) : null,
        summary: '',
        buildRaw: null,
        fixVersions: [],
      },
      storageError: Boolean(storageError),
      fields: fieldIndex || emptyFields(),
      evidenceParse: { ok: true, invalid: [], keys: [] },
      reports: [],
      receipt: null,
      history: [],
    };
  }

  const planned = planFromIssue(issue, fieldIndex, extraRefs);
  const labels = issue.fields?.labels || [];
  const typeName = issue.fields?.issuetype?.name || '';
  return {
    isRelease: isReleaseIssue(typeName, labels),
    readError: null,
    release: {
      id: String(issue.id),
      key: issue.key,
      summary: issue.fields?.summary || '',
      buildRaw: fieldIndex?.build?.ok ? readField(issue.fields, fieldIndex.build.id) : null,
      fixVersions: (issue.fields?.fixVersions || []).map((version) => version.name).filter(Boolean),
      attachments: issue.fields?.attachment || [],
    },
    fields: fieldIndex,
    historyError: historyError || null,
    evidenceParse: { ok: planned.parseOk, invalid: planned.invalid, keys: planned.keys },
    reports,
    receipt: receipt || null,
    history: history || [],
    packageBinding,
  };
}

function emptyFields() {
  return {
    build: { ok: false, reason: 'missing', name: 'RR Build ID' },
    result: { ok: false, reason: 'missing', name: 'RR Test Result' },
    evidence: { ok: false, reason: 'missing', name: 'RR Evidence Keys' },
  };
}
