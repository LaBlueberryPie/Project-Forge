/**
 * A fake Forge host for tests. @forge/api and @forge/kvs make every call
 * through global.__forge_fetch__, so replacing that one function gives the app
 * a small in-memory Jira and key-value store. No network.
 *
 * The fake Jira behaves like the real one in the ways the app depends on:
 *   - an issue a user cannot browse answers 404 to that user, and links to it
 *     are left out of `issuelinks` on other issues (but stay in the change
 *     history, and the app user may still see them);
 *   - attachment content is served at /attachment/content/{id}?redirect=false.
 */
export const FIELD = { build: 'customfield_10050', result: 'customfield_10051', evidence: 'customfield_10052' };

const FIELD_CATALOG = [
  { id: FIELD.build, name: 'RR Build ID' },
  { id: FIELD.result, name: 'RR Test Result' },
  { id: FIELD.evidence, name: 'RR Evidence Keys' },
];

const LINK_TYPES = [
  { name: 'Release evidence', inward: 'is evidenced by', outward: 'evidences' },
  { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
];

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

let nextId = 1000;

/** A test report issue. `hidden: true` means the user cannot browse it (the app user still can). */
export function reportIssue(key, { build = 'a91f', result = 'Passed', updated = '2026-12-09T12:00:00.000+0000', hidden = false, id } = {}) {
  return {
    id: String(id ?? (nextId += 1)),
    key,
    hidden,
    fields: {
      summary: `Test report ${key}`,
      issuetype: { name: 'Task' },
      labels: ['rr-report'],
      updated,
      [FIELD.build]: build,
      [FIELD.result]: result == null ? null : { value: result },
    },
  };
}

/** A release issue linked to the given report keys by Release evidence links. */
export function releaseIssue(key, {
  build = 'a91f', reports = [], attachments = [], fixVersions = ['checkout-1.4.0'], evidenceKeys = null, labels = ['rr-release'], type = 'Release', id,
} = {}) {
  return {
    id: String(id ?? (nextId += 1)),
    key,
    linkedReports: reports,
    fields: {
      summary: `Release ${key}`,
      issuetype: { name: type },
      labels,
      fixVersions: fixVersions.map((name) => ({ name })),
      attachment: attachments,
      [FIELD.build]: build,
      [FIELD.evidence]: evidenceKeys,
    },
  };
}

/** A change-history entry that records a link being added: "This work item evidences RCPH-2". */
export function linkHistory(reportKey, { phrase = 'evidences', id = '1', created = '2026-12-01T00:00:00.000+0000' } = {}) {
  return { id, created, items: [{ field: 'Link', from: null, fromString: null, to: reportKey, toString: `This work item ${phrase} ${reportKey}` }] };
}

/** The demo world most tests start from: one release, one passing report for the same build. */
export function demoWorld({ attachments = [] } = {}) {
  return [
    releaseIssue('RCPT-1', { id: '100', reports: ['RCPT-4'], attachments }),
    reportIssue('RCPT-4', { id: '200' }),
  ];
}

/**
 * @param {object} options
 * @param {Array} [options.issues]       fake issues (releaseIssue / reportIssue). Defaults to demoWorld().
 * @param {Array} [options.attachments]  shorthand: attachments on the demo release.
 * @param {object} [options.downloads]   attachment id -> { status, body, contentType } or a function returning a Response.
 * @param {object} [options.changelogs]  issue key -> change-history entries.
 * @param {Map} [options.store]          key-value store contents.
 * @param {Function} [options.fault]     (call) => Response | undefined. Return a Response (or throw) to break one call.
 */
export function installFakeForge({ issues, attachments = [], downloads = {}, changelogs = {}, store = new Map(), fault = null } = {}) {
  const world = new Map((issues || demoWorld({ attachments })).map((issue) => [issue.key, issue]));
  const calls = [];

  const visibleTo = (issue, asApp) => Boolean(issue) && (asApp || !issue.hidden);
  const render = (issue, asApp) => {
    const { linkedReports = [], ...rest } = issue;
    delete rest.hidden; // test-only flag, not part of a Jira issue
    const issuelinks = linkedReports
      .map((key) => world.get(key))
      .filter((other) => visibleTo(other, asApp))
      .map((other) => ({ type: { name: 'Release evidence' }, outwardIssue: { id: other.id, key: other.key } }));
    return { ...rest, fields: { ...rest.fields, issuelinks } };
  };

  const jira = (path, init, asApp) => {
    if (path.startsWith('/rest/api/3/field')) return json(FIELD_CATALOG);
    if (path.startsWith('/rest/api/3/issueLinkType')) return json({ issueLinkTypes: LINK_TYPES });
    if (path.startsWith('/rest/api/3/myself')) return json({ accountId: 'acc-1', displayName: 'Rae Releaser' });
    if (path.startsWith('/rest/api/3/search/jql')) {
      const { jql } = JSON.parse(init.body);
      const project = jql.match(/project = ([A-Z0-9]+)/)?.[1];
      const found = [...world.values()].filter((issue) => issue.key.startsWith(`${project}-`)
        && (issue.fields.labels || []).includes('rr-release') && visibleTo(issue, asApp));
      return json({ issues: found.map((issue) => render(issue, asApp)), isLast: true });
    }
    if (path.startsWith('/rest/api/3/issue/bulkfetch')) {
      const { issueIdsOrKeys } = JSON.parse(init.body);
      return json({ issues: issueIdsOrKeys.map((key) => world.get(key)).filter(Boolean).map((issue) => render(issue, asApp)), issueErrors: [] });
    }
    const changelog = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)\/changelog/);
    if (changelog) return json({ values: changelogs[changelog[1]] || [], isLast: true });
    const issuePath = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)/);
    if (issuePath) {
      const issue = world.get(issuePath[1]);
      if (!visibleTo(issue, asApp)) return json({ errorMessages: ['Issue does not exist or you do not have permission to see it.'] }, 404);
      return json(render(issue, asApp));
    }
    const download = path.match(/^\/rest\/api\/3\/attachment\/content\/([^?]+)\?redirect=false$/);
    if (download) {
      const entry = downloads[download[1]];
      if (typeof entry === 'function') return entry();
      if (!entry) return json({ errorMessages: ['Attachment not found'] }, 404);
      return new Response(entry.body, {
        status: entry.status ?? 200,
        headers: { 'content-type': entry.contentType ?? 'application/zip' },
      });
    }
    return json({ errorMessages: [`fake Jira has no route for ${path}`] }, 404);
  };

  const kvs = (path, init) => {
    const body = JSON.parse(init.body);
    if (path === '/api/v1/get') {
      if (!store.has(body.key)) return json({ code: 'KEY_NOT_FOUND', message: 'not found' }, 404);
      return json({ key: body.key, value: store.get(body.key) });
    }
    if (path === '/api/v1/set') {
      store.set(body.key, body.value);
      return new Response('', { status: 200 });
    }
    return json({ code: 'UNKNOWN', message: `fake KVS has no route for ${path}` }, 500);
  };

  const previous = global.__forge_fetch__;
  global.__forge_fetch__ = async (target, path, init = {}) => {
    const call = {
      type: target?.type,
      provider: target?.provider,
      accountId: target?.accountId ?? null,
      path: String(path),
      method: init.method || 'GET',
    };
    calls.push(call);
    const broken = fault ? await fault(call) : undefined;
    if (broken) return broken;
    if (call.type === 'kvs') return kvs(call.path, init);
    return jira(call.path, init, call.provider === 'app');
  };
  return {
    calls,
    store,
    world,
    jiraCalls: () => calls.filter((call) => call.type !== 'kvs'),
    downloadsOf: (id) => calls.filter((call) => call.path.includes(`/attachment/content/${id}?`)).length,
    restore() { global.__forge_fetch__ = previous; },
  };
}
