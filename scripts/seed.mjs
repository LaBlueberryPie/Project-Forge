#!/usr/bin/env node
/**
 * Creates the fictional Release Receipt demo on a Jira Cloud site.
 * Reads JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN from the environment.
 * Re-running converges on the same labelled issues instead of duplicating them.
 */

import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import {
  issueFieldIds,
  planFromIssue,
  releaseInput,
  reportsFromResponses,
} from '../src/assemble.js';
import { resolveFields } from '../src/evidence.js';
import {
  BUILD_FIELD_NAME,
  EVIDENCE_FIELD_NAME,
  GATE_MODULE_KEY,
  LINK_TYPE_NAME,
  RELEASE_LABEL,
  RELEASE_TYPE_NAME,
  REPORT_LABEL,
  RESULT_FIELD_NAME,
} from '../src/model.js';
import { present } from '../src/present.js';
import {
  extensionAri,
  parseEnvironmentList,
  withReleaseGate,
  workflowUpdateBody,
} from '../src/workflow-gate.js';

const PLACEHOLDER_APP_ID = '00000000-0000-4000-8000-000000000001';
const LOCKED_GROUP = 'rr-release-receipt-locked';
const SECURITY_SCHEME = 'Release Receipt restricted evidence';
const SECURITY_LEVEL = 'Restricted evidence';
const PERMISSION_SCHEME = 'Release Receipt locked reports';

const baseUrl = (process.env.JIRA_BASE_URL || '').replace(/\/$/, '');
const email = process.env.JIRA_EMAIL || '';
const apiToken = process.env.JIRA_API_TOKEN || '';
const projectKey = (process.env.RELEASE_RECEIPT_PROJECT_KEY || 'RCPT').toUpperCase();
const hiddenProjectKey = (process.env.RELEASE_RECEIPT_HIDDEN_PROJECT_KEY || 'RCPH').toUpperCase();

const EXPECTED = {
  'checkout-release': 'Not verified: tests ran on a different build',
  'billing-release': "Can't verify",
  'notes-release': 'Not verified: no linked test report',
  'search-release': 'Not verified: tests failed',
  'profile-release': 'Not verified: release ticket has no build identifier',
  'inventory-release': 'Not verified: linked reports disagree',
  // Passing, readable report on the right build. Nothing is sealed yet.
  'payments-release': 'Verified',
};

// Releases whose verdict depends on a linked report this account cannot see, so
// the REST view the seed has (as the same user) cannot reproduce the app's answer.
const APP_SIDE_ONLY = {
  'shipping-release': "Can't verify",
};

function fail(message) {
  console.error(`\n[release-receipt] ${message}`);
  process.exit(1);
}

if (!baseUrl.startsWith('https://') || !email || !apiToken) {
  fail('Set JIRA_BASE_URL (https://your-site.atlassian.net), JIRA_EMAIL and JIRA_API_TOKEN.');
}

const auth = Buffer.from(`${email}:${apiToken}`).toString('base64');

class JiraError extends Error {
  constructor(method, path, status, body) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    super(`${method} ${path} -> ${status} ${text.slice(0, 500)}`);
    this.status = status;
    this.body = body;
  }
}

async function jira(method, path, body, { allowError = false } = {}) {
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
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location');
    if (!location) return { status: response.status, json: null, headers: response.headers };
    const next = new URL(location, baseUrl);
    if (next.origin !== new URL(baseUrl).origin) {
      throw new JiraError(method, path, response.status, `Redirect left the site: ${next.origin}`);
    }
    return jira('GET', `${next.pathname}${next.search}`);
  }
  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
  }
  if (!response.ok && !allowError) throw new JiraError(method, path, response.status, json ?? text);
  return { status: response.status, json, headers: response.headers };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message) => console.log(`[release-receipt] ${message}`);
const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const labelFor = (id) => `rr-id-${id}`;

function issuesFromSearch(json) {
  return json?.issues || json?.values || [];
}

async function searchJql(jql) {
  const body = { jql, maxResults: 10, fields: ['summary', 'labels', 'status'] };
  let response;
  try {
    response = await jira('POST', '/rest/api/3/search/jql', body);
  } catch (error) {
    if (error.status !== 404 && error.status !== 410) throw error;
    response = await jira('POST', '/rest/api/3/search', body);
  }
  return issuesFromSearch(response.json);
}

async function ensureProject(key, name) {
  const existing = await jira('GET', `/rest/api/3/project/${key}`, undefined, { allowError: true });
  if (existing.status === 200) {
    log(`Using project ${existing.json.key} (${existing.json.id}).`);
    return existing.json;
  }
  const myself = await jira('GET', '/rest/api/3/myself');
  log(`Creating company-managed project ${key}.`);
  const created = await jira('POST', '/rest/api/3/project', {
    key,
    name,
    description: 'Fictional project for the Release Receipt demo. No production data.',
    leadAccountId: myself.json.accountId,
    projectTypeKey: 'software',
    projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-scrum-template',
    assigneeType: 'UNASSIGNED',
  });
  const id = created.json.id || created.json.projectId;
  return { id: String(id), key, name };
}

async function ensureField(definition) {
  // GET /field leaves out custom fields that are not on a screen yet, so a re-run
  // would create duplicates. The paged search sees every custom field.
  const matches = [];
  let startAt = 0;
  for (;;) {
    const page = await jira('GET', `/rest/api/3/field/search?type=custom&query=${encodeURIComponent(definition.name)}&startAt=${startAt}&maxResults=50`);
    matches.push(...(page.json.values || []).filter((field) => field.name === definition.name));
    if (page.json.isLast !== false || !(page.json.values || []).length) break;
    startAt += page.json.values.length;
  }
  if (matches.length > 1) fail(`More than one Jira field is named ${definition.name}. Rename the extras and run the seed again.`);
  if (matches.length === 1) return matches[0].id;
  const created = await jira('POST', '/rest/api/3/field', definition);
  log(`Created field ${definition.name} (${created.json.id}).`);
  return created.json.id;
}

async function ensureResultOptions(fieldId) {
  const contexts = await jira('GET', `/rest/api/3/field/${fieldId}/context`);
  const contextId = contexts.json.values?.[0]?.id;
  if (!contextId) fail('RR Test Result has no field context.');
  const existing = await jira('GET', `/rest/api/3/field/${fieldId}/context/${contextId}/option`);
  const have = new Set((existing.json.values || []).map((option) => option.value));
  const missing = ['Passed', 'Failed'].filter((value) => !have.has(value));
  if (missing.length) {
    await jira('POST', `/rest/api/3/field/${fieldId}/context/${contextId}/option`, {
      options: missing.map((value) => ({ value })),
    });
  }
}

async function ensureLinkType() {
  const all = await jira('GET', '/rest/api/3/issueLinkType');
  const found = (all.json.issueLinkTypes || []).find((type) => type.name === LINK_TYPE_NAME);
  if (found) return found;
  const created = await jira('POST', '/rest/api/3/issueLinkType', {
    name: LINK_TYPE_NAME,
    inward: 'is evidenced by',
    outward: 'evidences',
  });
  log(`Created link type ${LINK_TYPE_NAME}.`);
  return created.json;
}

async function ensureIssueType(projectId) {
  const types = await jira('GET', '/rest/api/3/issuetype');
  let release = (types.json || []).find((type) => type.name === RELEASE_TYPE_NAME && !type.subtask);
  if (!release) {
    try {
      const created = await jira('POST', '/rest/api/3/issuetype', {
        name: RELEASE_TYPE_NAME,
        description: 'A release ticket checked by Release Receipt.',
        type: 'standard',
      });
      release = created.json;
      log('Created issue type Release.');
    } catch (error) {
      log(`Could not create issue type Release (${error.message}). Releases will be Tasks labelled ${RELEASE_LABEL}.`);
      return 'Task';
    }
  }
  try {
    const schemes = await jira('GET', `/rest/api/3/issuetypescheme/project?projectId=${projectId}`);
    const schemeId = schemes.json.values?.[0]?.issueTypeScheme?.id;
    if (schemeId) {
      await jira('POST', `/rest/api/3/issuetypescheme/${schemeId}/issuetype`, {
        issueTypeIds: [String(release.id)],
      }, { allowError: true });
    }
  } catch (error) {
    log(`Could not add Release to the issue type scheme (${error.message}).`);
    return 'Task';
  }
  return RELEASE_TYPE_NAME;
}

async function addFieldsToScreens(projectId, fieldIds) {
  try {
    const schemes = await jira('GET', `/rest/api/3/issuetypescreenscheme/project?projectId=${projectId}`);
    const schemeId = schemes.json.values?.[0]?.issueTypeScreenScheme?.id;
    if (!schemeId) return;
    const mappings = await jira('GET', `/rest/api/3/issuetypescreenscheme/mapping?issueTypeScreenSchemeId=${schemeId}`);
    const screenSchemeIds = [...new Set((mappings.json.values || []).map((row) => row.screenSchemeId))];
    const screenIds = new Set();
    for (const screenSchemeId of screenSchemeIds) {
      // Jira Cloud has no GET /screenscheme/{id}; the list endpoint filters by id.
      const page = await jira('GET', `/rest/api/3/screenscheme?id=${encodeURIComponent(screenSchemeId)}`);
      for (const scheme of page.json.values || []) {
        for (const screenId of Object.values(scheme.screens || {})) screenIds.add(screenId);
      }
    }
    for (const screenId of screenIds) {
      const tabs = await jira('GET', `/rest/api/3/screens/${screenId}/tabs`);
      const tabId = tabs.json?.[0]?.id;
      if (!tabId) continue;
      for (const fieldId of fieldIds) {
        await jira('POST', `/rest/api/3/screens/${screenId}/tabs/${tabId}/fields`, { fieldId }, { allowError: true });
      }
    }
    log(`Added Release Receipt fields to ${screenIds.size} screen(s).`);
  } catch (error) {
    log(`Could not add fields to screens (${error.message}). The panel can still read them.`);
  }
}

async function ensureVersion(projectId, name) {
  const existing = await jira('GET', `/rest/api/3/project/${projectId}/versions`);
  const found = (existing.json || []).find((version) => version.name === name);
  if (found) return found;
  const created = await jira('POST', '/rest/api/3/version', { name, projectId: String(projectId), released: false });
  return created.json;
}

async function ensureGroup() {
  const created = await jira('POST', '/rest/api/3/group', { name: LOCKED_GROUP }, { allowError: true });
  if (created.status === 201 || created.status === 200) return;
  if (created.status === 400) return;
  throw new JiraError('POST', '/rest/api/3/group', created.status, created.json);
}

async function trySecurityScheme(projectId) {
  // A security level can only be set by an account with Set Issue Security in the
  // project. Without it the level never applies, so go straight to the locked project.
  const perms = await jira('GET', `/rest/api/3/mypermissions?projectId=${projectId}&permissions=SET_ISSUE_SECURITY`);
  if (!perms.json?.permissions?.SET_ISSUE_SECURITY?.havePermission) {
    throw new Error('this account does not have Set Issue Security in the project');
  }
  await ensureGroup();
  const listed = await jira('GET', '/rest/api/3/issuesecurityschemes', undefined, { allowError: true });
  if (listed.status === 404 || listed.status === 403) {
    throw new JiraError('GET', '/rest/api/3/issuesecurityschemes', listed.status, listed.json);
  }
  let scheme = (listed.json.issueSecuritySchemes || []).find((item) => item.name === SECURITY_SCHEME);
  if (!scheme) {
    const created = await jira('POST', '/rest/api/3/issuesecurityschemes', {
      name: SECURITY_SCHEME,
      description: 'Holds the Release Receipt report the demo viewer must not be able to read.',
      levels: [{
        name: SECURITY_LEVEL,
        description: 'Members of an empty group only. The demo account is not a member.',
        isDefault: false,
        members: [{ type: 'group', parameter: LOCKED_GROUP }],
      }],
    });
    scheme = { id: created.json.id };
  }
  const full = await jira('GET', `/rest/api/3/issuesecurityschemes/${scheme.id}`);
  let level = (full.json.levels || []).find((item) => item.name === SECURITY_LEVEL);
  if (!level) {
    const page = await jira('GET', `/rest/api/3/issuesecurityschemes/level?schemeId=${scheme.id}`);
    level = (page.json.values || []).find((item) => item.name === SECURITY_LEVEL);
  }
  if (!level) throw new Error('Restricted evidence level was not created.');
  const associated = await jira('PUT', '/rest/api/3/issuesecurityschemes/project', {
    projectId: String(projectId),
    schemeId: String(scheme.id),
  });
  if (associated.json?.id || associated.json?.self) {
    const taskPath = associated.json.self
      ? new URL(associated.json.self).pathname
      : `/rest/api/3/task/${associated.json.id}`;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const task = await jira('GET', taskPath);
      if (task.json?.status === 'COMPLETE' || task.json?.status === 'SUCCESS') break;
      if (['FAILED', 'CANCELLED', 'DEAD'].includes(task.json?.status)) {
        throw new Error(`Security scheme task ${task.json.status}`);
      }
      await sleep(1000);
    }
  }
  return { levelId: String(level.id) };
}

async function ensureIssue(project, issueType, spec, fieldIds) {
  const found = await searchJql(`project = ${project.key} AND labels = ${labelFor(spec.id)}`);
  const fields = issueFields(spec, fieldIds);
  if (found[0]) {
    await jira('PUT', `/rest/api/3/issue/${found[0].key}`, { fields });
    log(`Updated ${found[0].key} (${spec.id}).`);
    return { key: found[0].key, id: found[0].id };
  }
  const payload = {
    ...fields,
    project: { key: project.key },
    summary: spec.summary,
    issuetype: { name: issueType },
    labels: spec.labels,
    description: adf(spec.description),
  };
  try {
    const created = await jira('POST', '/rest/api/3/issue', { fields: payload });
    log(`Created ${created.json.key} (${spec.id}).`);
    return { key: created.json.key, id: created.json.id };
  } catch (error) {
    if (issueType !== 'Task') {
      const created = await jira('POST', '/rest/api/3/issue', {
        fields: { ...payload, issuetype: { name: 'Task' } },
      });
      log(`Created ${created.json.key} as a Task labelled ${RELEASE_LABEL}.`);
      return { key: created.json.key, id: created.json.id };
    }
    throw error;
  }
}

function issueFields(spec, fieldIds) {
  const fields = {};
  if (spec.build !== undefined) fields[fieldIds.build] = spec.build === '' ? null : spec.build;
  if (spec.result) fields[fieldIds.result] = { value: spec.result };
  // RR Evidence Keys is a paragraph field, which the v3 API only accepts as ADF.
  if (spec.evidence !== undefined) fields[fieldIds.evidence] = spec.evidence ? adf(spec.evidence) : null;
  if (spec.version) fields.fixVersions = [{ name: spec.version }];
  return fields;
}

async function removeLink(releaseKey, reportKey) {
  const issue = await jira('GET', `/rest/api/3/issue/${releaseKey}?fields=issuelinks`);
  for (const link of issue.json.fields.issuelinks || []) {
    const pointsAtReport = link.outwardIssue?.key === reportKey || link.inwardIssue?.key === reportKey;
    if (pointsAtReport && link.type?.name === LINK_TYPE_NAME) {
      await jira('DELETE', `/rest/api/3/issueLink/${link.id}`);
    }
  }
}

async function removeOtherEvidenceLinks(releaseKey, keepKey) {
  const issue = await jira('GET', `/rest/api/3/issue/${releaseKey}?fields=issuelinks`);
  for (const link of issue.json.fields.issuelinks || []) {
    const other = link.outwardIssue?.key || link.inwardIssue?.key;
    if (link.type?.name === LINK_TYPE_NAME && other && other !== keepKey) {
      await jira('DELETE', `/rest/api/3/issueLink/${link.id}`);
    }
  }
}

async function ensureLink(releaseKey, reportKey) {
  const issue = await jira('GET', `/rest/api/3/issue/${releaseKey}?fields=issuelinks`);
  const linked = (issue.json.fields.issuelinks || []).some((link) => (
    link.type?.name === LINK_TYPE_NAME
    && (link.outwardIssue?.key === reportKey || link.inwardIssue?.key === reportKey)
  ));
  if (linked) return;
  await jira('POST', '/rest/api/3/issueLink', {
    type: { name: LINK_TYPE_NAME },
    inwardIssue: { key: releaseKey },
    outwardIssue: { key: reportKey },
  });
}

async function isHidden(key) {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const response = await jira('GET', `/rest/api/3/issue/${key}?fields=summary`, undefined, { allowError: true });
    if (response.status === 404 || response.status === 403) return true;
    await sleep(1000);
  }
  return false;
}

async function lockProject(project) {
  // The locked scheme names an empty group. On a site that never created it (a fresh
  // site that has no issue security), Jira rejects the scheme, so create the group first.
  await ensureGroup();
  const listed = await jira('GET', '/rest/api/3/permissionscheme');
  let scheme = (listed.json.permissionSchemes || []).find((item) => item.name === PERMISSION_SCHEME);
  if (!scheme) {
    const created = await jira('POST', '/rest/api/3/permissionscheme', {
      name: PERMISSION_SCHEME,
      description: 'Browse Projects is granted only to an empty group, so the demo account cannot read the hidden test report.',
      permissions: [
        { permission: 'BROWSE_PROJECTS', holder: { type: 'group', parameter: LOCKED_GROUP } },
        { permission: 'ADMINISTER_PROJECTS', holder: { type: 'projectLead' } },
      ],
    });
    scheme = created.json;
  }
  await jira('PUT', `/rest/api/3/project/${project.key}/permissionscheme`, { id: scheme.id });
}

async function hideReport({ report, security, linkHidden, mainProjectKey }) {
  if (security && report.key) {
    const updated = await jira('PUT', `/rest/api/3/issue/${report.key}`, {
      fields: { security: { id: security.levelId } },
    }, { allowError: true });
    if ((updated.status === 204 || updated.status === 200) && await isHidden(report.key)) {
      log(`${report.key} is hidden by issue security.`);
      return report;
    }
    log('Issue security did not hide the report from this account. Locking a second project instead.');
  }
  const hiddenProject = await ensureProject(hiddenProjectKey, 'Release Receipt hidden');
  // Jira will not link to an issue this account cannot see, so the hidden project
  // is opened with the main project's permission scheme, linked, then locked again.
  await unlockProject(hiddenProject, mainProjectKey);
  const label = report.labels.find((item) => item.startsWith('rr-id-'));
  const found = (await searchJql(`project = ${hiddenProject.key} AND labels = ${label}`))[0];
  let moved;
  if (found) {
    await jira('PUT', `/rest/api/3/issue/${found.key}`, { fields: report.fields || {} });
    moved = { key: found.key, id: found.id };
    log(`Updated ${found.key} (${label}).`);
  } else {
    const created = await jira('POST', '/rest/api/3/issue', {
      fields: {
        project: { key: hiddenProject.key },
        summary: report.summary,
        issuetype: { name: 'Task' },
        labels: report.labels,
        description: adf(report.description),
        ...(report.fields || {}),
      },
    });
    moved = { key: created.json.key, id: created.json.id };
    log(`Created ${moved.key} (${label}).`);
  }
  moved = { ...moved, summary: report.summary, labels: report.labels, description: report.description };
  await linkHidden(moved.key);
  await lockProject(hiddenProject);
  if (!(await isHidden(moved.key))) {
    fail(`${moved.key} is still readable by ${email}. Case 3 needs a report this account cannot open. Check issue security (Premium) or project permissions, then run the seed again.`);
  }
  log(`${moved.key} is hidden because ${hiddenProject.key} cannot be browsed by this account.`);
  return moved;
}

async function unlockProject(project, mainProjectKey) {
  const current = await jira('GET', `/rest/api/3/project/${project.key}/permissionscheme`);
  if (current.json?.name !== PERMISSION_SCHEME) return;
  const main = await jira('GET', `/rest/api/3/project/${mainProjectKey}/permissionscheme`);
  await jira('PUT', `/rest/api/3/project/${project.key}/permissionscheme`, { id: main.json.id });
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const check = await jira('GET', `/rest/api/3/mypermissions?projectKey=${project.key}&permissions=BROWSE_PROJECTS,CREATE_ISSUES,LINK_ISSUES`);
    const p = check.json?.permissions || {};
    if (p.BROWSE_PROJECTS?.havePermission && p.CREATE_ISSUES?.havePermission && p.LINK_ISSUES?.havePermission) return;
    await sleep(1000);
  }
}

function appAndEnvironment() {
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const appId = manifest.match(/ari:cloud:ecosystem::app\/([0-9a-f-]{36})/i)?.[1] || null;
  let environmentId = process.env.FORGE_ENVIRONMENT_ID || null;
  if (!environmentId) {
    try {
      const text = execSync('forge environments list --non-interactive', {
        encoding: 'utf8',
        timeout: 20000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      environmentId = parseEnvironmentList(text);
    } catch {
      environmentId = null;
    }
  }
  return { appId, environmentId };
}

/**
 * Jira lists the Forge rules installed on the site, with the exact id the workflow API
 * needs. That is how a site that only installed the app (no Forge CLI, no app id) finds it.
 */
async function findGateAri(workflowId) {
  const capabilities = await jira('GET', `/rest/api/3/workflows/capabilities?workflowId=${encodeURIComponent(workflowId)}`, undefined, { allowError: true });
  const rule = (capabilities.json?.forgeRules || []).find((item) => item.ruleType === 'Validator' && String(item.id).endsWith(`/static/${GATE_MODULE_KEY}`));
  return rule?.id || null;
}

async function attachGate(projectId) {
  const { appId, environmentId } = appAndEnvironment();
  const fallbackAri = appId && environmentId && appId !== PLACEHOLDER_APP_ID
    ? extensionAri({ appId, environmentId, moduleKey: GATE_MODULE_KEY })
    : null;
  try {
    const scheme = await jira('GET', `/rest/api/3/workflowscheme/project?projectId=${projectId}`);
    // Jira Cloud returns { values: [{ projectIds, workflowScheme }] } here.
    const workflowScheme = scheme.json.values?.[0]?.workflowScheme || scheme.json.workflowScheme;
    const names = new Set([
      workflowScheme?.defaultWorkflow,
      ...Object.values(workflowScheme?.issueTypeMappings || {}),
    ].filter(Boolean));
    if (names.size === 0) {
      log('Could not find the workflow used by the project.');
      printManualGate();
      return;
    }
    for (const name of names) {
      const searched = await jira('GET', `/rest/api/3/workflows/search?queryString=${encodeURIComponent(name)}&projectId=${projectId}&expand=values.transitions`);
      const workflow = (searched.json.values || []).find((item) => item.name === name) || searched.json.values?.[0];
      // Without expand=values.transitions the search returns an empty transitions array.
      if (!workflow?.transitions?.length || !workflow.version) {
        log(`Workflow ${name} did not include transitions. Add the gate by hand.`);
        continue;
      }
      const ari = (await findGateAri(workflow.id)) || fallbackAri;
      if (!ari) {
        log('Jira does not list the Release Receipt gate for this workflow. Install the app on this site first (the install link), then run the seed again.');
        printManualGate(name);
        continue;
      }
      const gated = withReleaseGate(workflow, searched.json.statuses || [], { extensionAri: ari, ruleId: randomUUID() });
      if (gated.added === 0) {
        log(`Release Receipt gate is already on ${name}: ${gated.transitionNames.join(', ') || 'no Done transition found'}.`);
        continue;
      }
      const body = {
        ...workflowUpdateBody(gated.workflow, searched.json.statuses || []),
        workflows: [{
          ...workflowUpdateBody(gated.workflow, []).workflows[0],
          version: workflow.version,
          changeSummary: 'Add the Release Receipt gate to Done transitions.',
        }],
      };
      // The validation endpoint wraps the update request in { payload }.
      const validation = await jira('POST', '/rest/api/3/workflows/update/validation', { payload: body }, { allowError: true });
      const validationErrors = (validation.json?.errors || []).filter((item) => item?.level !== 'WARNING');
      if (validation.status >= 400 || validationErrors.length) {
        log(`Jira rejected the workflow update for ${name}: ${JSON.stringify(validation.json).slice(0, 400)}`);
        printManualGate(name);
        continue;
      }
      const updated = await jira('POST', '/rest/api/3/workflows/update', body, { allowError: true });
      if (updated.status >= 400) {
        log(`Workflow update failed for ${name}: ${JSON.stringify(updated.json).slice(0, 400)}`);
        printManualGate(name);
        continue;
      }
      log(`Attached the gate on ${name} to: ${gated.transitionNames.join(', ')}.`);
    }
  } catch (error) {
    log(`Could not attach the workflow gate (${error.message}).`);
    printManualGate();
  }
}

function printManualGate(workflowName) {
  log([
    'Add the gate once, before the recording:',
    `1. Jira settings → Work items → Workflows${workflowName ? ` → ${workflowName}` : ''}.`,
    '2. Edit the workflow used by the Release Receipt project.',
    '3. Select the transition into Done (and Released, if you have one).',
    '4. Validators → Add validator → Release Receipt gate → Add.',
    '5. Update the draft, then publish it.',
    'The gate allows issues that are not release tickets, so other work in the same workflow can still move to Done.',
  ].join('\n'));
}

async function evaluate(issueKey, fieldIndex) {
  const fields = issueFieldIds(fieldIndex).join(',');
  const issueResponse = await jira('GET', `/rest/api/3/issue/${issueKey}?fields=${fields}`);
  const issue = issueResponse.json;
  const planned = planFromIssue(issue, fieldIndex);
  const responses = [];
  for (const ref of planned.items) {
    if (ref.unresolved || (!ref.key && !ref.id)) {
      responses.push({ status: 404, body: null });
      continue;
    }
    const target = ref.key || ref.id;
    const response = await jira('GET', `/rest/api/3/issue/${target}?fields=${fields}`, undefined, { allowError: true });
    responses.push({ status: response.status, body: response.status === 200 ? response.json : null });
  }
  const reports = reportsFromResponses(planned.items, responses, fieldIndex);
  return present(releaseInput({ issue, fieldIndex, reports }));
}

async function main() {
  const myself = await jira('GET', '/rest/api/3/myself');
  log(`Seeding as ${myself.json.displayName} (${myself.json.emailAddress || email}).`);
  const project = await ensureProject(projectKey, 'Release Receipt');
  const buildId = await ensureField({
    name: BUILD_FIELD_NAME,
    description: 'Build identifier covered by this release or test report.',
    type: 'com.atlassian.jira.plugin.system.customfieldtypes:textfield',
    searcherKey: 'com.atlassian.jira.plugin.system.customfieldtypes:textsearcher',
  });
  const resultId = await ensureField({
    name: RESULT_FIELD_NAME,
    description: 'Release Receipt result for a test report. Passed or Failed.',
    type: 'com.atlassian.jira.plugin.system.customfieldtypes:select',
    searcherKey: 'com.atlassian.jira.plugin.system.customfieldtypes:multiselectsearcher',
  });
  const evidenceId = await ensureField({
    name: EVIDENCE_FIELD_NAME,
    description: 'Issue keys of test reports the viewer might not be allowed to open. Release Receipt unions these with Release evidence links.',
    type: 'com.atlassian.jira.plugin.system.customfieldtypes:textarea',
    searcherKey: 'com.atlassian.jira.plugin.system.customfieldtypes:textsearcher',
  });
  await ensureResultOptions(resultId);
  await ensureLinkType();
  const issueType = await ensureIssueType(project.id);
  await addFieldsToScreens(project.id, [buildId, resultId, evidenceId, 'security']);
  const fieldIds = { build: buildId, result: resultId, evidence: evidenceId };
  for (const name of ['checkout-1.4.0', 'billing-2.0.0', 'platform-3.1.0', 'payments-1.0.0']) {
    await ensureVersion(project.id, name);
  }

  let security = null;
  try {
    security = await trySecurityScheme(project.id);
    log('Issue security scheme is on the project.');
  } catch (error) {
    log(`Issue security is not available here (${error.message}). The hidden report will go in ${hiddenProjectKey}.`);
  }

  const catalog = await jira('GET', '/rest/api/3/field');
  const fieldIndex = resolveFields(catalog.json);
  if (!fieldIndex.build.ok || !fieldIndex.result.ok || !fieldIndex.evidence.ok) {
    fail('The Release Receipt fields are missing or duplicated after creation.');
  }

  const created = {};
  const report = (id, summary, build, result) => ({
    id,
    summary,
    build,
    result,
    labels: ['rr-seed', REPORT_LABEL, labelFor(id)],
    description: `Fictional test report. RR Build ID ${build}. RR Test Result ${result}.`,
  });
  const reports = {
    wrong: report('report-7b42', 'Test report for checkout service build 7b42', '7b42', 'Passed'),
    good: report('report-a91f', 'Test report for checkout service build a91f', 'a91f', 'Passed'),
    hidden: report('report-billing', 'Test report for billing service build a91f', 'a91f', 'Passed'),
    failed: report('report-search-fail', 'Test report for search service build a91f', 'a91f', 'Failed'),
    profile: report('report-profile', 'Test report for profile service build a91f', 'a91f', 'Passed'),
    inventoryPass: report('report-inventory-pass', 'Test report for inventory service build a91f', 'a91f', 'Passed'),
    inventoryFail: report('report-inventory-fail', 'Test report for inventory service build a91f', 'a91f', 'Failed'),
    shipPass: report('report-shipping-pass', 'Test report for shipping service build a91f', 'a91f', 'Passed'),
    shipHidden: report('report-shipping-restricted', 'Restricted test report for shipping service build a91f', 'a91f', 'Passed'),
    payments: report('report-payments', 'Test report for payments service build a91f', 'a91f', 'Passed'),
  };
  for (const spec of Object.values(reports)) {
    if (spec.id === 'report-billing' || spec.id === 'report-shipping-restricted') continue;
    created[spec.id] = await ensureIssue(project, 'Task', spec, fieldIds);
  }

  const releases = [
    {
      id: 'checkout-release',
      summary: 'Release checkout service',
      build: 'a91f',
      version: 'checkout-1.4.0',
      links: ['report-7b42'],
      description: 'Placeholder',
    },
    {
      id: 'billing-release',
      summary: 'Release billing service',
      build: 'a91f',
      version: 'billing-2.0.0',
      links: [],
      description: 'This release points at a test report the current account cannot read. The panel must say Can\'t verify.',
    },
    {
      id: 'notes-release',
      summary: 'Release notifications service',
      build: 'c31e',
      version: 'platform-3.1.0',
      links: [],
      description: 'No test report is linked. The panel must not say Verified.',
    },
    {
      id: 'search-release',
      summary: 'Release search service',
      build: 'a91f',
      version: 'platform-3.1.0',
      links: ['report-search-fail'],
      description: 'The linked report covers this build and failed.',
    },
    {
      id: 'profile-release',
      summary: 'Release profile service',
      build: '',
      version: 'platform-3.1.0',
      links: ['report-profile'],
      description: 'The build field is empty. A passing report must not verify it.',
    },
    {
      id: 'shipping-release',
      summary: 'Release shipping service',
      build: 'a91f',
      version: 'platform-3.1.0',
      links: ['report-shipping-pass'],
      description: 'A passing report on a91f is linked and readable. A second report was added later in a project this account cannot browse, and RR Evidence Keys was not updated. Jira leaves that link out of what this account sees. The panel must say Can\'t verify, and the gate must block Done.',
    },
    {
      id: 'payments-release',
      summary: 'Release payments service',
      build: 'a91f',
      version: 'payments-1.0.0',
      links: ['report-payments'],
      description: 'The gate demo. Verified at first. Seal the receipt, move it to Done (allowed), reopen it, change the report to Failed, then try Done again (blocked). scripts/demo-reset.mjs puts it back.',
    },
    {
      id: 'inventory-release',
      summary: 'Release inventory service',
      build: 'a91f',
      version: 'platform-3.1.0',
      links: ['report-inventory-pass', 'report-inventory-fail'],
      description: 'One linked report passed and one failed, both on a91f.',
    },
  ];

  for (const spec of releases) {
    created[spec.id] = await ensureIssue(project, issueType, {
      ...spec,
      evidence: spec.id === 'billing-release' ? '' : '',
      labels: ['rr-seed', RELEASE_LABEL, labelFor(spec.id)],
    }, fieldIds);
  }

  for (const spec of releases) {
    for (const reportId of spec.links) {
      await ensureLink(created[spec.id].key, created[reportId].key);
    }
  }
  const hiddenScenarios = [
    // Only evidence, and RR Evidence Keys names it.
    { releaseId: 'billing-release', spec: reports.hidden, onlyEvidence: true, writeKeys: true },
    // A visible passing report plus a later hidden one. RR Evidence Keys is left empty on purpose.
    { releaseId: 'shipping-release', spec: reports.shipHidden, onlyEvidence: false, writeKeys: false },
  ];
  const hiddenKeys = {};
  for (const scenario of hiddenScenarios) {
    const releaseKey = created[scenario.releaseId].key;
    const linkHidden = async (key) => {
      if (scenario.onlyEvidence) await removeOtherEvidenceLinks(releaseKey, key);
      await ensureLink(releaseKey, key);
      if (scenario.writeKeys) {
        await jira('PUT', `/rest/api/3/issue/${releaseKey}`, { fields: { [evidenceId]: adf(key) } });
      }
    };
    const hiddenSpec = {
      summary: scenario.spec.summary,
      labels: scenario.spec.labels,
      description: scenario.spec.description,
      projectKey: project.key,
      fields: issueFields(scenario.spec, fieldIds),
    };
    let hiddenReport = { ...hiddenSpec, key: null, id: null };
    if (security) {
      const visibleHidden = await ensureIssue(project, 'Task', scenario.spec, fieldIds);
      await linkHidden(visibleHidden.key);
      hiddenReport = { ...hiddenSpec, ...visibleHidden };
    }
    const hiddenIssue = await hideReport({ report: hiddenReport, security, linkHidden, mainProjectKey: project.key });
    created[scenario.spec.id] = hiddenIssue;
    hiddenKeys[scenario.spec.id] = hiddenIssue.key;
  }
  const hidden = created[reports.hidden.id];
  await jira('PUT', `/rest/api/3/issue/${created['checkout-release'].key}`, {
    fields: {
      description: adf(
        `Demo release for build a91f. ${created['report-7b42'].key} passed, but it covers 7b42. Unlink ${created['report-7b42'].key}, link ${created['report-a91f'].key} (build a91f, Passed), seal the receipt, edit ${created['report-a91f'].key}, then move this ticket to Done.`,
      ),
    },
  });

  if (!(await isHidden(hidden.key))) {
    fail(`${hidden.key} is still readable. The Can't verify case is not ready.`);
  }

  await attachGate(project.id);

  log('Checking the same verdict function the app uses:');
  const results = [];
  for (const [id, headline] of Object.entries(APP_SIDE_ONLY)) {
    log(`skip ${created[id].key} ${id}: the app answers "${headline}"; this script reads as the same user and cannot see the hidden link. Prove it with scripts/prove-hidden.mjs.`);
  }
  for (const [id, headline] of Object.entries(EXPECTED)) {
    const presented = await evaluate(created[id].key, fieldIndex);
    const ok = presented.headline === headline;
    results.push({ id, key: created[id].key, expected: headline, actual: presented.headline, ok });
    log(`${ok ? 'ok' : 'FAIL'} ${created[id].key} ${id}: ${presented.headline}`);
    if (!ok) fail(`Expected ${headline} for ${id}, got ${presented.headline}.`);
  }

  const output = {
    site: baseUrl,
    projectKey,
    issues: Object.fromEntries(Object.entries(created).map(([id, issue]) => [id, issue.key])),
    results,
    goodReport: created['report-a91f'].key,
    wrongReport: created['report-7b42'].key,
    hiddenReport: hidden.key,
    hiddenReports: hiddenKeys,
  };
  await writeFile(new URL('./last-seed.json', import.meta.url), JSON.stringify(output, null, 2));
  log('Demo tickets:');
  log(`  Wrong build:  ${baseUrl}/browse/${created['checkout-release'].key}`);
  log(`  Replace with: ${baseUrl}/browse/${created['report-a91f'].key}`);
  log(`  Can't verify: ${baseUrl}/browse/${created['billing-release'].key}`);
  log('Open the checkout release, then follow DEMO.md.');
}

main().catch((error) => fail(error.stack || error.message));
