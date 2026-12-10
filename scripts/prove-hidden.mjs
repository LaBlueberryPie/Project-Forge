#!/usr/bin/env node
/**
 * Live proof for the "report added after setup" case. It uses the release the seed
 * made for it (rr-id-shipping-release): one passing report this account can read,
 * plus a second report in the locked project RCPH that Jira leaves out of its view.
 *
 *   1. as seeded: the hidden report is linked  -> the gate must refuse with Can't verify
 *   2. the hidden link is removed              -> the gate falls back to the visible report
 *   3. the hidden link is added again          -> Can't verify again (the seeded state)
 *
 * The project RCPH is opened for the minute it takes to add or remove a link, and is
 * locked again afterwards, also when something fails. Nothing is deleted.
 */
import {
  fail, hiddenProjectKey, isHidden, issueByLabel, jira, link, log, tryDone, unlink, visibleEvidenceLinks, withHiddenProjectOpen,
} from './lib/client.mjs';

const release = await issueByLabel('rr-id-shipping-release');
const hidden = await issueByLabel('rr-id-report-shipping-restricted', hiddenProjectKey, { optional: true });
const hiddenKey = hidden?.key || (await withHiddenProjectOpen(async () => (await issueByLabel('rr-id-report-shipping-restricted', hiddenProjectKey)).key));
if (!(await isHidden(hiddenKey))) fail(`${hiddenKey} is readable by this account, so this proof would mean nothing. Lock ${hiddenProjectKey} (run scripts/seed.mjs).`);

async function gate(label) {
  const result = await tryDone(release.key);
  const visible = (await visibleEvidenceLinks(release.key)).map((item) => item.key).join(', ') || 'none';
  log(`${label}`);
  log(`  links this account can see on ${release.key}: ${visible}`);
  log(`  Done -> ${result.allowed ? 'ALLOWED' : 'refused'}: ${result.message}`);
  log(`  status: ${result.status}`);
  return result;
}

log(`${release.key} has a passing report it can read, and ${hiddenKey} (hidden from this account: ${await isHidden(hiddenKey)}).`);
const one = await gate('1. hidden report linked (as seeded)');
await withHiddenProjectOpen(async () => {
  await unlink(release.key, hiddenKey);
});
log(`   (${hiddenKey} unlinked; ${hiddenProjectKey} locked again)`);
await new Promise((resolve) => setTimeout(resolve, 3000));
const two = await gate('2. hidden report unlinked');
await withHiddenProjectOpen(async () => {
  await link(release.key, hiddenKey);
});
log(`   (${hiddenKey} linked again; ${hiddenProjectKey} locked again)`);
await new Promise((resolve) => setTimeout(resolve, 3000));
const three = await gate('3. hidden report linked again');

const cant = (r) => !r.allowed && /Can't verify/.test(r.message) && r.message.includes(hiddenKey);
const back = (r) => !r.allowed && !r.message.includes(hiddenKey);
const ok = cant(one) && back(two) && cant(three);
log(ok ? 'PASS: blocked with the hidden report, back to the visible-report verdict without it, blocked again once re-linked.' : 'FAIL: see the three results above.');
process.exit(ok ? 0 : 1);
