/**
 * A fake Forge host for tests of src/load.js. @forge/api and @forge/kvs make
 * every call through global.__forge_fetch__, so replacing that one function
 * gives load.js a small in-memory Jira and key-value store. No network.
 */
const FIELD_CATALOG = [
  { id: 'customfield_10050', name: 'RR Build ID' },
  { id: 'customfield_10051', name: 'RR Test Result' },
  { id: 'customfield_10052', name: 'RR Evidence Keys' },
];

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/**
 * @param {object} options
 * @param {Array} [options.attachments]  Jira attachment metadata on the release.
 * @param {object} [options.downloads]   attachment id -> { status, body, contentType } or a function returning a Response.
 * @param {Map} [options.store]          key-value store contents.
 */
export function installFakeForge({ attachments = [], downloads = {}, store = new Map() } = {}) {
  const calls = [];
  const report = {
    id: '200',
    key: 'RCPT-4',
    fields: {
      summary: 'Test report for checkout service build a91f',
      updated: '2026-12-09T12:00:00.000+0000',
      customfield_10050: 'a91f',
      customfield_10051: { value: 'Passed' },
    },
  };
  const release = {
    id: '100',
    key: 'RCPT-1',
    fields: {
      summary: 'Release checkout service',
      issuetype: { name: 'Release' },
      labels: ['rr-release'],
      fixVersions: [{ name: 'checkout-1.4.0' }],
      issuelinks: [{ type: { name: 'Release evidence' }, outwardIssue: { id: '200', key: 'RCPT-4' } }],
      attachment: attachments,
      customfield_10050: 'a91f',
    },
  };

  const jira = (path) => {
    if (path.startsWith('/rest/api/3/field')) return json(FIELD_CATALOG);
    if (path.startsWith('/rest/api/3/issueLinkType')) {
      return json({ issueLinkTypes: [{ name: 'Release evidence', inward: 'is evidence for', outward: 'has evidence' }] });
    }
    if (path.startsWith('/rest/api/3/issue/RCPT-1/changelog')) return json({ values: [], isLast: true });
    if (path.startsWith('/rest/api/3/issue/RCPT-1')) return json(release);
    if (path.startsWith('/rest/api/3/issue/RCPT-4')) return json(report);
    if (path.startsWith('/rest/api/3/myself')) return json({ accountId: 'acc-1', displayName: 'Rae Releaser' });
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
    const text = String(path);
    calls.push({ type: target?.type, path: text, method: init.method || 'GET' });
    return target?.type === 'kvs' ? kvs(text, init) : jira(text);
  };
  return {
    calls,
    store,
    downloadsOf: (id) => calls.filter((call) => call.path.includes(`/attachment/content/${id}?`)).length,
    restore() { global.__forge_fetch__ = previous; },
  };
}
