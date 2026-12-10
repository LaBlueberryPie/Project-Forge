import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { HEADLINES, historyStorageKey, LINK_TYPE_NAME, receiptStorageKey, ROLLUP_LIMIT } from './model.js';
import { resolveFields } from './evidence.js';
import {
  issueFieldIds,
  planFromIssue,
  releaseInput,
  reportsFromResponses,
} from './assemble.js';
import { present } from './present.js';
import { appendHistory, buildFingerprint, dropsSealedPackageBinding, sealedPackageDigest } from './receipt.js';
import { evidenceKeysFromHistory, evidencePhrases } from './history.js';
import { groupRollup, mapLimit, shortReason } from './rollup.js';
import {
  assessDownloadedPackageSize,
  assessPackageBytes,
  interpretAttachmentDownload,
  interpretAttestationDownload,
  loadBundledDemoAttestation,
  packageBindingRequested,
  selectAttestationAttachment,
  selectPackageAttachment,
  verifyPackageQa,
} from './package-binding.js';

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/**
 * The panel and project page run with the viewer present, so asUser() works.
 * A workflow validator runs in the background with no user session; there the
 * transitioning user's accountId is passed in and the request uses offline
 * impersonation (read:jira-work has allowImpersonation in the manifest), so
 * Jira still applies that person's permissions, never the app's.
 */
async function jira(path, options = {}, accountId = null) {
  const actor = accountId ? api.asUser(accountId) : api.asUser();
  return actor.requestJira(path, {
    ...options,
    headers: { ...JSON_HEADERS, ...(options.headers || {}) },
  });
}

export async function loadRelease(issueKey, { accountId = null } = {}) {
  const catalog = await readCatalog(accountId);
  if (!catalog.ok) return releaseInput({ readError: catalog.error });
  const fieldIndex = resolveFields(catalog.fields);
  const issueResponse = await jira(route`/rest/api/3/issue/${issueKey}?fields=${issueFieldIds(fieldIndex).join(',')}`, {}, accountId);
  if (!issueResponse.ok) {
    console.warn(`[release-receipt] issue read failed: HTTP ${issueResponse.status}`);
    return releaseInput({ fieldIndex, readError: 'Jira could not be read, so this release cannot be verified.' });
  }
  const issue = await issueResponse.json();
  const isRelease = releaseInput({ issue, fieldIndex, reports: [] }).isRelease;
  const found = isRelease ? await findHiddenLinks(issue, accountId) : { refs: [], error: null };
  const planned = planFromIssue(issue, fieldIndex, found.refs);
  const draft = releaseInput({ issue, fieldIndex, reports: [], extraRefs: found.refs, historyError: found.error });
  const responses = draft.isRelease ? await Promise.all(planned.items.map((ref) => readReport(ref, fieldIndex, accountId))) : [];
  const reports = reportsFromResponses(planned.items, responses, fieldIndex);
  const stored = draft.isRelease && issue.id ? await readStored(issue.id) : { receipt: null, history: [], storageError: false };
  const packageBinding = draft.isRelease ? await readPackageBinding(issue, accountId) : null;
  return releaseInput({
    issue,
    fieldIndex,
    reports,
    receipt: stored.receipt,
    history: stored.history,
    storageError: stored.storageError,
    extraRefs: found.refs,
    historyError: found.error,
    packageBinding,
  });
}

/**
 * When rr-ship.zip is attached, hash its bytes and check them against a
 * GitHub-signed QA attestation (attachment rr-qa.sigstore.json, or the bundled
 * demo attestation). Uses redirect=false so the download stays on requestJira
 * with no external egress. Releases without that attachment are unchanged.
 */
async function readPackageBinding(issue, accountId) {
  const attachments = issue?.fields?.attachment || [];
  if (!packageBindingRequested(attachments)) return { requested: false };

  const packPick = selectPackageAttachment(attachments);
  if (!packPick.ok) {
    return { requested: true, result: { ok: false, code: packPick.code, detail: packPick.detail } };
  }
  const pack = packPick.attachment;
  if (!pack?.id) {
    return {
      requested: true,
      result: { ok: false, code: 'invalid', detail: 'The package attachment could not be read, so the bytes about to ship cannot be verified.' },
    };
  }

  try {
    const preCheck = assessPackageBytes(undefined, pack.size);
    if (!preCheck.ok) {
      return {
        requested: true,
        result: { ok: false, code: preCheck.code, detail: preCheck.detail },
        packageFilename: pack.filename,
      };
    }

    const downloaded = await downloadAttachment(pack.id, accountId);
    if (!downloaded.ok) {
      return {
        requested: true,
        result: {
          ok: false,
          code: 'invalid',
          detail: downloaded.detail || 'The package attachment could not be read, so the bytes about to ship cannot be verified.',
        },
        packageFilename: pack.filename,
      };
    }
    const bytes = downloaded.bytes;
    const bytesCheck = assessPackageBytes(bytes, pack.size);
    if (!bytesCheck.ok) {
      return {
        requested: true,
        result: { ok: false, code: bytesCheck.code, detail: bytesCheck.detail },
        packageFilename: pack.filename,
      };
    }
    const sizeCheck = assessDownloadedPackageSize(bytes, pack.size);
    if (!sizeCheck.ok) {
      return {
        requested: true,
        result: { ok: false, code: sizeCheck.code, detail: sizeCheck.detail },
        packageFilename: pack.filename,
      };
    }

    let bundle = null;
    const attPick = selectAttestationAttachment(attachments);
    if (!attPick.ok) {
      return {
        requested: true,
        result: { ok: false, code: attPick.code, detail: attPick.detail },
        packageFilename: pack.filename,
      };
    }
    const att = attPick.attachment;
    if (att?.id) {
      // The attestation is JSON: use the attestation interpreter, which accepts a JSON
      // body. The package interpreter rejects JSON bodies (Jira error payloads).
      const raw = await downloadAttachment(att.id, accountId, { kind: 'attestation' });
      if (!raw.ok) {
        return {
          requested: true,
          result: {
            ok: false,
            code: 'invalid',
            detail: raw.detail || 'rr-qa.sigstore.json could not be read, so the package cannot be verified.',
          },
          packageFilename: pack.filename,
        };
      }
      bundle = raw.bundle;
    }
    if (!bundle) bundle = loadBundledDemoAttestation();
    return {
      requested: true,
      result: verifyPackageQa({ packageBytes: bytes, bundle }),
      packageFilename: pack.filename,
    };
  } catch (error) {
    console.warn(`[release-receipt] package binding read threw: ${error?.name || 'Error'} ${error?.message || ''}`.trim());
    return {
      requested: true,
      result: { ok: false, code: 'invalid', detail: 'The package attachment could not be read, so the bytes about to ship cannot be verified.' },
    };
  }
}

async function downloadAttachment(attachmentId, accountId, { kind = 'package' } = {}) {
  if (!attachmentId) {
    return { ok: false, detail: 'The package attachment could not be read, so the bytes about to ship cannot be verified.' };
  }
  const response = await jira(route`/rest/api/3/attachment/content/${attachmentId}?redirect=false`, {
    headers: { Accept: '*/*' },
  }, accountId);
  const contentType = String(response.headers?.get?.('content-type') || response.headers?.get?.('Content-Type') || '');
  let bytes = null;
  try {
    bytes = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    console.warn(`[release-receipt] attachment body read threw: ${error?.name || 'Error'} ${error?.message || ''}`.trim());
    return { ok: false, detail: 'The package attachment could not be read, so the bytes about to ship cannot be verified.' };
  }
  const interpreted = kind === 'attestation'
    ? interpretAttestationDownload({ status: response.status, contentType, bytes })
    : interpretAttachmentDownload({ status: response.status, contentType, bytes });
  if (!interpreted.ok) {
    console.warn(`[release-receipt] ${kind} attachment download rejected: HTTP ${response.status}`);
  }
  return interpreted;
}

export async function sealRelease(issueKey, accountId) {
  const loaded = await loadRelease(issueKey);
  const presented = present(loaded);
  if (!presented.canSeal || loaded.reports.some((report) => report.accessible && !report.id)) {
    return { ok: false, presented };
  }
  const myself = await readMyself();
  const fingerprint = buildFingerprint({
    release: loaded.release,
    reports: loaded.reports,
    verifier: {
      accountId: accountId || myself?.accountId || 'unknown',
      displayName: myself?.displayName || accountId || 'Unknown user',
    },
    sealedAt: new Date().toISOString(),
    packageDigest: loaded.packageBinding?.result?.ok ? loaded.packageBinding.result.digest : null,
  });
  // Defence in depth: even if the panel offered a seal, never replace a receipt
  // that recorded a package digest with one that has none.
  if (dropsSealedPackageBinding(loaded.receipt, fingerprint)) {
    const sealed = sealedPackageDigest(loaded.receipt);
    return {
      ok: false,
      error: `The existing receipt was sealed with package sha256:${sealed.slice(0, 12)}…, but no verified package is attached now. Nothing was sealed.`,
      presented,
    };
  }
  const history = appendHistory(loaded.history, fingerprint);
  try {
    await kvs.set(receiptStorageKey(loaded.release.id), fingerprint);
    await kvs.set(historyStorageKey(loaded.release.id), { entries: history });
  } catch {
    return { ok: false, error: 'The receipt could not be stored. Nothing was sealed.', presented };
  }
  return { ok: true, presented: present({ ...loaded, receipt: fingerprint, history }) };
}

export async function loadRollup(projectKey) {
  if (!/^[A-Z][A-Z0-9]+$/.test(projectKey || '')) {
    return { projectKey: projectKey || '', groups: [], complete: false, error: "Can't verify. The project key was missing." };
  }
  const catalog = await readCatalog();
  if (!catalog.ok) {
    return { projectKey, groups: [], complete: false, error: "Can't verify. Jira fields could not be read." };
  }
  const fieldIndex = resolveFields(catalog.fields);
  const fields = issueFieldIds(fieldIndex);
  const jql = `project = ${projectKey} AND labels = rr-release ORDER BY key ASC`;
  const response = await jira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: JSON.stringify({ jql, maxResults: ROLLUP_LIMIT, fields }),
  });
  if (!response.ok) {
    return { projectKey, groups: [], complete: false, error: "Can't verify. Release tickets could not be searched." };
  }
  const body = await response.json();
  const issues = body.issues || [];
  const complete = body.isLast !== false && !body.nextPageToken;
  // Releases are checked a few at a time. One at a time took 20 to 30 seconds for eight releases.
  // The link types are the same for every release, so they are read once.
  const shared = { phrases: null };
  // The app's own view of every listed release's links is one bulk read, started now, instead of one read per release.
  shared.appLinks = readAppLinksBulk(issues.map((issue) => issue.key).filter(Boolean));
  const rows = await mapLimit(issues, ROLLUP_CONCURRENCY, (issue) => rollupRow(issue, fieldIndex, shared));
  return { projectKey, groups: groupRollup(rows), complete, error: null };
}

const ROLLUP_CONCURRENCY = 6;

/** One release row on the project page. Any failure is a Can't verify row for that release, never a green one and never a blank page. */
async function rollupRow(issue, fieldIndex, shared) {
  try {
    const draft = releaseInput({ issue, fieldIndex, reports: [] });
    // These reads do not depend on each other, so they run together: the hidden-link search
    // (change history and the app's own view), the stored receipt, and the reports the release itself shows.
    const foundP = findHiddenLinks(issue, null, shared);
    const storedP = issue.id ? readStored(issue.id) : Promise.resolve({ receipt: null, history: [], storageError: false });
    const reportReads = createReportReads(fieldIndex);
    if (draft.isRelease) reportReads.start(planFromIssue(issue, fieldIndex, []).items);
    const found = await foundP;
    const planned = planFromIssue(issue, fieldIndex, found.refs);
    const responses = draft.isRelease ? await Promise.all(planned.items.map((ref) => reportReads.get(ref))) : [];
    const reports = reportsFromResponses(planned.items, responses, fieldIndex);
    const stored = await storedP;
    const packageBinding = draft.isRelease ? await readPackageBinding(issue, null) : null;
    const presented = present(releaseInput({
      issue,
      fieldIndex,
      reports,
      receipt: stored.receipt,
      history: stored.history,
      storageError: stored.storageError,
      extraRefs: found.refs,
      historyError: found.error,
      packageBinding,
    }));
    return {
      key: presented.release.key,
      summary: presented.release.summary,
      fixVersions: presented.release.fixVersions,
      headline: presented.headline,
      reason: presented.headline === HEADLINES.verified && presented.receiptState === 'intact' ? '' : shortReason(presented.detail),
      tone: presented.tone,
      lozenge: presented.lozenge,
      lozengeText: presented.lozengeText,
      receiptState: presented.receiptState,
      urlPath: presented.release.key ? `/browse/${presented.release.key}` : null,
    };
  } catch (error) {
    console.warn(`[release-receipt] rollup row threw: ${error?.name || 'Error'} ${error?.message || ''}`.trim());
    return {
      key: issue?.key || null,
      summary: issue?.fields?.summary || '',
      fixVersions: (issue?.fields?.fixVersions || []).map((version) => version.name).filter(Boolean),
      headline: HEADLINES.cantVerify,
      reason: 'Jira could not be read for this release, so it cannot be verified.',
      tone: 'warning',
      lozenge: 'warning',
      lozengeText: "Can't verify",
      receiptState: 'none',
      urlPath: issue?.key ? `/browse/${issue.key}` : null,
    };
  }
}


const HISTORY_PAGE = 100;
const HISTORY_MAX_PAGES = 20;

/**
 * Jira drops a link from `issuelinks` when the viewer cannot browse the other
 * issue, and RR Evidence Keys only helps if someone remembered to fill it in.
 * Two more places still know about the link: the release's change history
 * (written when the link was made, whoever can see it) and the app's own view.
 * Anything found there that the viewer cannot read becomes Can't verify.
 */
async function findHiddenLinks(issue, accountId, shared = null) {
  const issueKey = issue?.key;
  if (!issueKey) return { refs: [], error: null };
  const refs = [];
  // The app's own view does not depend on the change history, so it is read alongside it.
  // Its result is only used when the history was read in full, as before.
  const appLinksP = readAppLinks(issueKey, shared);
  const fromHistory = await readLinkHistory(issueKey, accountId, shared);
  if (!fromHistory.ok) {
    return {
      refs,
      error: "The release's change history could not be read in full, so a linked report that Jira hides from you cannot be ruled out. This release is not verified.",
    };
  }
  for (const key of fromHistory.keys) refs.push({ key, via: "the release's change history" });
  for (const key of await appLinksP) refs.push({ key, via: "the app's own view of the release" });
  return { refs, error: null };
}

async function readLinkHistory(issueKey, accountId, shared = null) {
  try {
    let phrases;
    if (shared && shared.phrases !== null) {
      phrases = await shared.phrases;
    } else {
      const reading = (async () => {
        const typesResponse = await jira(route`/rest/api/3/issueLinkType`, {}, accountId);
        return typesResponse.ok ? evidencePhrases((await typesResponse.json()).issueLinkTypes) : null;
      })();
      if (shared) shared.phrases = reading;
      phrases = await reading;
    }
    const histories = [];
    for (let page = 0; page < HISTORY_MAX_PAGES; page += 1) {
      const response = await jira(route`/rest/api/3/issue/${issueKey}/changelog?startAt=${page * HISTORY_PAGE}&maxResults=${HISTORY_PAGE}`, {}, accountId);
      if (!response.ok) {
        console.warn(`[release-receipt] change history read failed: HTTP ${response.status}`);
        return { ok: false, keys: [] };
      }
      const body = await response.json();
      histories.push(...(body.values || []));
      if (body.isLast !== false || !(body.values || []).length) {
        return { ok: true, keys: evidenceKeysFromHistory(histories, phrases) };
      }
    }
    console.warn('[release-receipt] change history is longer than the app reads');
    return { ok: false, keys: [] };
  } catch (error) {
    console.warn(`[release-receipt] change history read threw: ${error?.name || 'Error'} ${error?.message || ''}`.trim());
    return { ok: false, keys: [] };
  }
}

function evidenceLinkKeys(links) {
  return (links || [])
    .filter((link) => String(link.type?.name || '').toLowerCase() === LINK_TYPE_NAME.toLowerCase())
    .map((link) => (link.outwardIssue || link.inwardIssue)?.key)
    .filter(Boolean);
}

/**
 * Report reads shared within one project-page request, so a report the release already shows is
 * read once even though the full plan (with hidden links) is built later.
 */
function createReportReads(fieldIndex) {
  const reads = new Map();
  const keyOf = (ref) => (ref.unresolved ? 'unresolved' : String(ref.key || ref.id || ''));
  const start = (refs) => {
    for (const ref of refs || []) {
      const key = keyOf(ref);
      if (!reads.has(key)) {
        const reading = readReport(ref, fieldIndex);
        // A read started early is awaited later; mark it handled so a failure in between is not an unhandled rejection.
        reading.catch(() => {});
        reads.set(key, reading);
      }
    }
  };
  return {
    start,
    get(ref) {
      start([ref]);
      return reads.get(keyOf(ref));
    },
  };
}

const BULK_ISSUE_LIMIT = 100;

/**
 * Project page only. Reads the app's own view of the links on every listed release in as few
 * calls as possible (POST /rest/api/3/issue/bulkfetch, as the app). Resolves to a Map of issue
 * key -> link keys, or null when the bulk read cannot be trusted (a failed call, an issue Jira
 * did not return, or errors). A null map makes each row fall back to its own single read, which
 * is the same read as before, so nothing is lost and nothing is assumed.
 */
async function readAppLinksBulk(issueKeys) {
  const wanted = [...new Set((issueKeys || []).filter(Boolean))];
  if (wanted.length === 0) return new Map();
  const byKey = new Map();
  try {
    for (let start = 0; start < wanted.length; start += BULK_ISSUE_LIMIT) {
      const chunk = wanted.slice(start, start + BULK_ISSUE_LIMIT);
      const response = await api.asApp().requestJira(route`/rest/api/3/issue/bulkfetch`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ issueIdsOrKeys: chunk, fields: ['issuelinks'] }),
      });
      if (!response.ok) return null;
      const body = await response.json();
      if ((body.issueErrors || []).length) return null;
      for (const issue of body.issues || []) {
        // An issue returned without its link list is not trusted; the row reads it on its own.
        if (issue?.key && Array.isArray(issue.fields?.issuelinks)) byKey.set(issue.key, evidenceLinkKeys(issue.fields.issuelinks));
      }
    }
  } catch {
    return null;
  }
  return wanted.every((key) => byKey.has(key)) ? byKey : null;
}

/** Best effort. The app user may be allowed to browse more than the viewer. A failure adds nothing and blocks nothing. */
async function readAppLinks(issueKey, shared = null) {
  if (shared?.appLinks) {
    const bulk = await shared.appLinks;
    if (bulk && bulk.has(issueKey)) return bulk.get(issueKey);
  }
  try {
    const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=issuelinks`, { headers: JSON_HEADERS });
    if (!response.ok) return [];
    const body = await response.json();
    return evidenceLinkKeys(body.fields?.issuelinks);
  } catch {
    return [];
  }
}

async function readCatalog(accountId = null) {
  try {
    const response = await jira(route`/rest/api/3/field`, {}, accountId);
    if (!response.ok) {
      console.warn(`[release-receipt] field catalog read failed: HTTP ${response.status}`);
      return { ok: false, error: 'fields' };
    }
    return { ok: true, fields: await response.json() };
  } catch (error) {
    console.warn(`[release-receipt] field catalog read threw: ${error?.name || 'Error'} ${error?.message || ''}`.trim());
    return { ok: false, error: 'fields' };
  }
}

async function readReport(ref, fieldIndex, accountId = null) {
  if (ref.unresolved || (!ref.key && !ref.id)) return { status: 404, body: null };
  const target = ref.key || ref.id;
  const response = await jira(route`/rest/api/3/issue/${target}?fields=${issueFieldIds(fieldIndex).join(',')}`, {}, accountId);
  if (!response.ok) return { status: response.status, body: null };
  return { status: 200, body: await response.json() };
}

async function readStored(issueId) {
  try {
    const [receipt, history] = await Promise.all([
      kvs.get(receiptStorageKey(issueId)),
      kvs.get(historyStorageKey(issueId)),
    ]);
    return {
      receipt: receipt || null,
      history: Array.isArray(history?.entries) ? history.entries : [],
      storageError: false,
    };
  } catch (error) {
    console.warn(`[release-receipt] receipt store read threw: ${error?.name || 'Error'} ${error?.message || ''}`.trim());
    return { receipt: null, history: [], storageError: true };
  }
}

async function readMyself() {
  try {
    const response = await jira(route`/rest/api/3/myself`);
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}
