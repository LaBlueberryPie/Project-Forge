#!/usr/bin/env node
/**
 * Headless render check for the UI Kit entries (src/frontend/index.jsx and rollup.jsx).
 * Bundles each real entry with esbuild, swapping @forge/react and @forge/bridge for
 * browser stubs, loads it in headless Chrome with resolver data built by the real
 * present() function, and checks the visible text. Needs Chrome or Chromium.
 *
 *   node scripts/ui-check/run.mjs
 */
import { build } from 'esbuild';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { present } from '../../src/present.js';
import { groupRollup, shortReason } from '../../src/rollup.js';
import { HEADLINES } from '../../src/model.js';
import { releaseInput, report } from '../../test/helpers.js';
import { buildFingerprint } from '../../src/receipt.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = process.env.RR_UI_ROOT || join(here, '..', '..');
const work = mkdtempSync(join(tmpdir(), 'rr-ui-check-'));
const chrome = ['google-chrome', 'chromium', 'chromium-browser', process.env.CHROME].filter(Boolean)
  .find((bin) => { try { execFileSync('which', [bin], { stdio: 'ignore' }); return true; } catch { return false; } });
if (!chrome) { console.error('No Chrome or Chromium found.'); process.exit(2); }

const stubs = {
  name: 'forge-stubs',
  setup(b) {
    b.onResolve({ filter: /^@forge\/react$/ }, () => ({ path: join(here, 'stub-react.jsx') }));
    b.onResolve({ filter: /^@forge\/bridge$/ }, () => ({ path: join(here, 'stub-bridge.js') }));
  },
};

async function bundle(entry, real) {
  const out = await build({
    entryPoints: [join(root, entry)], bundle: true, write: false, format: 'iife', jsx: 'automatic', platform: 'browser',
    loader: { '.js': 'jsx' }, plugins: real ? [] : [stubs],
    define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' }, logLevel: 'silent',
  });
  return out.outputFiles[0].text;
}

// "real" mode keeps the real @forge/react reconciler and @forge/bridge, and fakes only
// the host: window.__bridge.callBridge answers invoke and collects the forgeDoc that
// UI Kit sends to Jira with the 'reconcile' command.
const FAKE_HOST = `window.__docs = [];
window.__bridge = { callBridge: async (cmd, data) => {
  if (cmd === 'reconcile') { window.__rrRendered = (window.__rrRendered || 0) + 1; window.__docs.push(data.forgeDoc); return; }
  if (cmd === 'invoke') {
    const f = (window.__RR_FIXTURE || {})[data.functionKey];
    if (!f || f.hang) return new Promise(() => {});
    if (f.error) throw new Error(f.error);
    return f.value;
  }
  if (cmd === 'onError') { console.error('UI Kit onError', JSON.stringify(data).slice(0, 300)); return; }
  if (cmd === 'getContext') return { siteUrl: 'https://example.atlassian.net', extension: {} };
  return undefined;
} };
window.__docText = () => {
  const doc = window.__docs[window.__docs.length - 1];
  const out = [];
  const walk = (n) => { if (!n) return; if (n.type === 'String') out.push(n.props && n.props.text);
    for (const k of ['title', 'label']) if (n.props && typeof n.props[k] === 'string') out.push(n.props[k]);
    (n.children || []).forEach(walk); };
  walk(doc);
  return out.filter(Boolean).join(' ');
};`;

const wrong = present(releaseInput({ reports: [report()] }));
const verified = present(releaseInput({ reports: [report({ key: 'RCPT-2', buildRaw: 'a91f' })] }));
const hidden = present(releaseInput({ reports: [report({ key: 'RCPH-1', accessible: false, buildRaw: null, resultRaw: null, status: 404 })] }));
const rollup = {
  projectKey: 'RCPT', complete: true, error: null,
  groups: groupRollup([wrong, verified, hidden].map((p, i) => ({
    key: `RCPT-${7 + i}`, summary: p.release.summary, fixVersions: ['checkout-1.4.0'], headline: p.headline, reason: p.headline === 'Verified' ? '' : shortReason(p.detail),
    tone: p.tone, lozenge: p.lozenge, lozengeText: p.lozengeText, receiptState: p.receiptState, urlPath: `/browse/RCPT-${7 + i}`,
  }))),
};

// A broken receipt as the 2.12.0 resolver returned it: old detail plus a separate re-seal note.
const sealedFp = buildFingerprint({
  release: { id: '100', key: 'RCPT-15', buildRaw: 'a91f' },
  reports: [report({ id: '201', key: 'RCPT-8', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-10T08:32:20.494+0000' })],
  verifier: { accountId: 'acct-1', displayName: 'Ada Lovelace' },
  sealedAt: '2026-12-10T08:32:30.000Z',
});
const brokenNow = present(releaseInput({
  reports: [report({ id: '201', key: 'RCPT-8', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-10T10:33:16.783+0000' })],
  receipt: sealedFp,
}));
const brokenOld = {
  ...brokenNow,
  detail: 'The sealed receipt no longer matches the evidence. Seal a new receipt to record it again.',
  note: 'Seal a new receipt if you accept the evidence as it stands now.',
};

const cases = [
  { name: 'panel: different build', entry: 'src/frontend/index.jsx', fixture: { getReceipt: { value: wrong } }, expect: [HEADLINES.differentBuild || 'Not verified: tests ran on a different build', '7b42'] },
  { name: 'panel: matching build', entry: 'src/frontend/index.jsx', fixture: { getReceipt: { value: verified } }, expect: ['Verified', 'a91f', 'Seal receipt'] },
  { name: "panel: can't verify", entry: 'src/frontend/index.jsx', fixture: { getReceipt: { value: hidden } }, expect: ["Can't verify", 'RCPH-1'] },
  { name: 'panel: broken receipt, 2.12.0 resolver payload merged to one line', entry: 'src/frontend/index.jsx', fixture: { getReceipt: { value: brokenOld } },
    expect: ['Receipt broken', 'The sealed receipt no longer matches the evidence. If you accept the evidence as it stands now, seal a new receipt.'],
    count: { 'record it again': 0, 'seal a new receipt': 1 } },
  { name: 'panel: broken receipt, current resolver payload', entry: 'src/frontend/index.jsx', fixture: { getReceipt: { value: brokenNow } },
    expect: ['Receipt broken', 'The sealed receipt no longer matches the evidence. If you accept the evidence as it stands now, seal a new receipt.'],
    count: { 'record it again': 0, 'seal a new receipt': 1 } },
  { name: 'panel: resolver throws', entry: 'src/frontend/index.jsx', fixture: { getReceipt: { error: 'Resolver exploded' } }, expect: ["Can't verify", 'could not load this release', 'Details: Resolver exploded', 'Check again'] },
  { name: 'panel: resolver never answers', entry: 'src/frontend/index.jsx', fixture: { getReceipt: { hang: true } }, expect: ["Can't verify", 'No answer from the app after 25 seconds'] },
  { name: 'project page: rollup', entry: 'src/frontend/rollup.jsx', fixture: { getRollup: { value: rollup } }, expect: ['Release Receipt', 'checkout-1.4.0', 'RCPT-7', 'Not verified: tests ran on a different build', "Can't verify", 'RCPH-1 is not visible to you', 'Hidden evidence cannot count as a pass'],
    // The Can't verify row has the lozenge only, not a second "Can't verify" headline line under it.
    count: { "Can't verify": 1 } },
  { name: 'project page: resolver throws', entry: 'src/frontend/rollup.jsx', fixture: { getRollup: { error: 'Resolver exploded' } }, expect: ['Release tickets could not be read', 'Details: Resolver exploded'] },
];


// A tiny Chrome DevTools Protocol client (Node 22 has a global WebSocket). `--dump-dom`
// does not exit on this box, so the page is driven over CDP instead.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function startChrome() {
  const profile = join(work, 'profile');
  const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i += 1) await sleep(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  let targets = [];
  for (let i = 0; i < 50; i += 1) {
    targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    if (targets.some((t) => t.type === 'page')) break;
    await sleep(100);
  }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } else events.push(msg);
  });
  const send = (method, params = {}) => new Promise((r) => { id += 1; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  return { proc, ws, send, events };
}

const cdp = await startChrome();
let failed = 0;
const bundles = {};
const only = process.env.RR_UI_ONLY;
const runs0 = [...cases.map((c) => ({ ...c, real: false })), ...cases.map((c) => ({ ...c, real: true, name: `${c.name} (real UI Kit reconciler)` }))];
const runs = only ? runs0.filter((r) => r.name.includes(only)) : runs0;
try {
  for (const item of runs) {
    const bundleKey = `${item.entry}|${item.real}`;
    bundles[bundleKey] ||= await bundle(item.entry, item.real);
    const page = join(work, `${runs.indexOf(item)}.html`);
    const host = item.real ? FAKE_HOST : '';
    writeFileSync(page, `<!doctype html><html><body><div id="root"></div><script>window.__RR_FIXTURE=${JSON.stringify(item.fixture)};${host}</script><script>${bundles[bundleKey].replace(/<\/script/g, '<\\/script')}</script></body></html>`);
    cdp.events.length = 0;
    await cdp.send('Page.navigate', { url: `file://${page}` });
    const waitMs = item.fixture.getReceipt?.hang || item.fixture.getRollup?.hang ? 27000 : 1500;
    await sleep(waitMs);
    const evaluated = await cdp.send('Runtime.evaluate', { expression: `JSON.stringify({ text: ${item.real ? 'window.__docText()' : 'document.body.innerText'}, rendered: window.__rrRendered || 0 })`, returnByValue: true });
    const { text: raw, rendered } = JSON.parse(evaluated.result.result.value);
    const text = raw.replace(/\s+/g, ' ');
    const errors = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error')
      || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error'))
      .map((e) => (e.params.exceptionDetails?.exception?.description || e.params.entry?.text || JSON.stringify(e.params.args || e.params)).slice(0, 400));
    const missing = item.expect.filter((needle) => !text.includes(needle));
    for (const [needle, want] of Object.entries(item.count || {})) {
      const got = text.split(needle).length - 1;
      if (got !== want) missing.push(`${needle} x${want} (found ${got})`);
    }
    const ok = missing.length === 0 && errors.length === 0 && rendered > 0 && !/Checking release evidence|Checking releases/.test(text);
    if (!ok) failed += 1;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${item.name} [${item.real ? 'reconcile messages to Jira' : 'ForgeReconciler.render calls'}: ${rendered}]: ${text.trim().slice(0, 220) || '(empty page)'}`);
    if (!ok) console.log(`     missing: ${JSON.stringify(missing)}${errors.length ? ` errors: ${errors.join(' | ')}` : ''}`);
  }
} finally {
  cdp.ws.close();
  cdp.proc.kill();
}
console.log(failed ? `${failed} UI check(s) failed.` : 'All UI checks passed.');
process.exit(failed ? 1 : 0);
