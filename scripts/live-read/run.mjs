#!/usr/bin/env node
/**
 * Runs the app's real backend code (panel, gate, Rovo actions) on this machine
 * against a real Jira site, read-only. Forge's fetch is replaced by one that
 * forwards Jira reads to the site; the receipt store is an empty in-memory one.
 *
 *   JIRA_BASE_URL=https://your-site.atlassian.net JIRA_EMAIL=... JIRA_API_TOKEN=... \
 *     node scripts/live-read/run.mjs [PROJECT_KEY]
 *
 * What this proves: the code reads what Jira really returns (fields, change
 * history, links, search) and the agent agrees with the panel and the gate.
 * What it cannot prove: anything about Forge itself. Every read is made as the
 * one account above, including the reads the app would make as itself, and
 * receipts sealed in the deployed app are not visible (so nothing is "intact").
 * It refuses any request that is not a read.
 */
const base = (process.env.JIRA_BASE_URL || '').replace(/\/$/, '');
const email = process.env.JIRA_EMAIL || '';
const token = process.env.JIRA_API_TOKEN || '';
if (!/^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(base)) {
  console.error('Set JIRA_BASE_URL to https://your-site.atlassian.net');
  process.exit(2);
}
const projectKey = (process.argv[2] || 'RCPT').toUpperCase();
const auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
const READ_POSTS = ['/rest/api/3/search/jql', '/rest/api/3/issue/bulkfetch'];
const store = new Map();
let reads = 0;

global.__forge_fetch__ = async (target, path, init = {}) => {
  const url = String(path);
  if (target?.type === 'kvs') {
    const body = JSON.parse(init.body);
    if (url === '/api/v1/get') {
      return store.has(body.key)
        ? Response.json({ key: body.key, value: store.get(body.key) })
        : Response.json({ code: 'KEY_NOT_FOUND', message: 'not found' }, { status: 404 });
    }
    throw new Error(`live-read is read-only; refused store call ${url}`);
  }
  const method = (init.method || 'GET').toUpperCase();
  const isRead = method === 'GET' || (method === 'POST' && READ_POSTS.some((allowed) => url.startsWith(allowed)));
  if (!isRead || !url.startsWith('/rest/api/3/')) throw new Error(`live-read is read-only; refused ${method} ${url}`);
  reads += 1;
  return fetch(`${base}${url}`, {
    method,
    body: init.body,
    redirect: 'manual',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: auth },
  });
};

const { handler } = await import('../../src/index.js');
const { run } = await import('../../src/validator.js');
const agent = await import('../../src/agent.js');

const me = await (await fetch(`${base}/rest/api/3/myself`, { headers: { Authorization: auth, Accept: 'application/json' } })).json();
if (!me.accountId) { console.error('Could not read /myself; check the credentials.'); process.exit(2); }
const who = { principal: { accountId: me.accountId } };

let failures = 0;
const check = (ok, text) => { if (!ok) failures += 1; console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); };

const list = await agent.listReleases({ projectKey }, who);
check(list.error === null, `list-project-releases ${projectKey}: ${list.error || `${list.versions.length} fix versions, complete=${list.complete}`}`);
const page = await handler({ call: { functionKey: 'getRollup' }, context: { extension: { project: { key: projectKey } } } }, who);
const rows = (page.groups || []).flatMap((group) => group.rows);
const listed = list.versions.flatMap((version) => version.releases);
check(JSON.stringify(listed.map((r) => [r.key, r.headline, r.receipt])) === JSON.stringify(rows.map((r) => [r.key, r.headline, r.receiptState])), 'agent list equals the project page');

const keys = [...new Set(rows.map((row) => row.key))];
for (const key of keys) {
  const context = { extension: { issue: { key }, project: { key: projectKey } } };
  const panel = await handler({ call: { functionKey: 'getReceipt' }, context }, who);
  const gate = await run({ issue: { key }, user: { accountId: me.accountId } });
  const answer = await agent.checkRelease({ issueKey: key }, who);
  const row = rows.find((item) => item.key === key);
  const agree = answer.headline === panel.headline && row.headline === panel.headline
    && answer.doneGate.allowed === gate.result && answer.readyToShip === (gate.result === true);
  check(agree, `${key}: ${panel.headline} | Done ${gate.result ? 'allowed' : 'blocked'} | reports ${answer.reports.map((r) => `${r.key || '?'}:${r.status}`).join(', ') || 'none'}`);
  if (!agree) console.log(`     panel="${panel.headline}" page="${row.headline}" agent="${answer.headline}" gate=${gate.result} agentGate=${answer.doneGate.allowed}`);
  console.log(`     ${String(panel.detail || '').slice(0, 220)}`);
}
check(keys.length > 0, `${keys.length} release tickets checked, ${reads} Jira reads, 0 writes`);
process.exit(failures ? 1 : 0);
