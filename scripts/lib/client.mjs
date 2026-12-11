/** Small Jira Cloud client shared by the demo scripts. Reads JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN. */

export const baseUrl = (process.env.JIRA_BASE_URL || '').replace(/\/$/, '');
const email = process.env.JIRA_EMAIL || '';
const apiToken = process.env.JIRA_API_TOKEN || '';

export const projectKey = (process.env.RELEASE_RECEIPT_PROJECT_KEY || 'RCPT').toUpperCase();
export const hiddenProjectKey = (process.env.RELEASE_RECEIPT_HIDDEN_PROJECT_KEY || 'RCPH').toUpperCase();
export const LINK_TYPE = 'Release evidence';
export const LOCKED_SCHEME = 'Release Receipt locked reports';

export function fail(message) {
  console.error(`\n[release-receipt] ${message}`);
  process.exit(1);
}
export const log = (message) => console.log(`[release-receipt] ${message}`);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

if (!baseUrl.startsWith('https://') || !email || !apiToken) {
  fail('Set JIRA_BASE_URL (https://your-site.atlassian.net), JIRA_EMAIL and JIRA_API_TOKEN.');
}
const auth = Buffer.from(`${email}:${apiToken}`).toString('base64');

export async function jira(method, path, body, { allowError = false } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      Authorization: `Basic ${auth}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Atlassian-Token': 'no-check',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
  }
  if (!response.ok && !allowError) {
    throw new Error(`${method} ${path} -> ${response.status} ${(typeof json === 'string' ? json : JSON.stringify(json)).slice(0, 400)}`);
  }
  return { status: response.status, json };
}

/** The issue carrying a seed label such as rr-id-shipping-release. */
export async function issueByLabel(label, project = projectKey, { optional = false } = {}) {
  const found = await jira('POST', '/rest/api/3/search/jql', {
    jql: `project = ${project} AND labels = ${label}`,
    maxResults: 2,
    fields: ['summary', 'status'],
  });
  const issue = found.json?.issues?.[0];
  if (!issue && optional) return null;
  if (!issue) fail(`No issue in ${project} has the label ${label}. Run scripts/seed.mjs first.`);
  return issue;
}

export async function statusOf(key) {
  const response = await jira('GET', `/rest/api/3/issue/${key}?fields=status`);
  return response.json.fields.status.name;
}

/** Move an issue to a status by its name, if it is not there already. Returns the HTTP status, or null when no move was needed. */
export async function moveTo(key, statusName) {
  if ((await statusOf(key)) === statusName) return null;
  const transitions = await jira('GET', `/rest/api/3/issue/${key}/transitions`);
  const transition = (transitions.json.transitions || []).find((item) => item.to?.name === statusName);
  if (!transition) fail(`${key} has no transition to ${statusName}.`);
  const result = await jira('POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: transition.id } }, { allowError: true });
  return { status: result.status, body: result.json };
}

/** Evidence links on a release as this account sees them: [{ id, key }]. */
export async function visibleEvidenceLinks(releaseKey) {
  const issue = await jira('GET', `/rest/api/3/issue/${releaseKey}?fields=issuelinks`);
  return (issue.json.fields.issuelinks || [])
    .filter((item) => item.type?.name === LINK_TYPE)
    .map((item) => ({ id: item.id, key: (item.outwardIssue || item.inwardIssue).key }));
}

export async function link(releaseKey, reportKey) {
  const existing = await visibleEvidenceLinks(releaseKey);
  if (existing.some((item) => item.key === reportKey)) return;
  await jira('POST', '/rest/api/3/issueLink', {
    type: { name: LINK_TYPE },
    inwardIssue: { key: releaseKey },
    outwardIssue: { key: reportKey },
  });
}

export async function unlink(releaseKey, reportKey) {
  for (const item of await visibleEvidenceLinks(releaseKey)) {
    if (item.key === reportKey) await jira('DELETE', `/rest/api/3/issueLink/${item.id}`);
  }
}

/**
 * The hidden project is locked by giving it a permission scheme that only an empty
 * group can browse. Open it to the main project's scheme, run `work`, then lock it
 * again whatever happens.
 */
export async function withHiddenProjectOpen(work) {
  const main = await jira('GET', `/rest/api/3/project/${projectKey}/permissionscheme`);
  const locked = (await jira('GET', '/rest/api/3/permissionscheme')).json.permissionSchemes.find((item) => item.name === LOCKED_SCHEME);
  if (!locked) fail(`The permission scheme "${LOCKED_SCHEME}" does not exist. Run scripts/seed.mjs first.`);
  await jira('PUT', `/rest/api/3/project/${hiddenProjectKey}/permissionscheme`, { id: main.json.id });
  try {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const check = await jira('GET', `/rest/api/3/mypermissions?projectKey=${hiddenProjectKey}&permissions=BROWSE_PROJECTS,LINK_ISSUES`);
      const p = check.json?.permissions || {};
      if (p.BROWSE_PROJECTS?.havePermission && p.LINK_ISSUES?.havePermission) break;
      await sleep(1000);
    }
    return await work();
  } finally {
    await jira('PUT', `/rest/api/3/project/${hiddenProjectKey}/permissionscheme`, { id: locked.id });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const check = await jira('GET', `/rest/api/3/mypermissions?projectKey=${hiddenProjectKey}&permissions=BROWSE_PROJECTS`);
      if (!check.json?.permissions?.BROWSE_PROJECTS?.havePermission) break;
      await sleep(1000);
    }
  }
}

/** Is this issue hidden from the account? */
export async function isHidden(key) {
  const response = await jira('GET', `/rest/api/3/issue/${key}?fields=summary`, undefined, { allowError: true });
  return response.status === 404 || response.status === 403;
}

/**
 * Ask Jira to move a release to Done and report what the Release Receipt gate said.
 * If the gate lets it through, the move is undone so the demo state does not change.
 */
export async function tryDone(key) {
  const before = await statusOf(key);
  const transitions = await jira('GET', `/rest/api/3/issue/${key}/transitions`);
  const transition = (transitions.json.transitions || []).find((item) => item.to?.name === 'Done');
  if (!transition) return { allowed: false, message: `no transition to Done from ${before}`, status: before };
  const result = await jira('POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: transition.id } }, { allowError: true });
  const allowed = result.status === 204 || result.status === 200;
  const message = allowed ? '(allowed)' : (result.json?.errorMessages || []).join(' ') || JSON.stringify(result.json).slice(0, 300);
  let status = await statusOf(key);
  if (allowed && before !== 'Done') {
    await moveTo(key, before);
    status = `${status}, then put back to ${before}`;
  }
  return { allowed, message, status };
}
