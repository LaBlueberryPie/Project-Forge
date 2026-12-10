#!/usr/bin/env node
/**
 * Puts the Release Receipt demo back to its starting state so the recording can be
 * run again. Safe to run any number of times. It never deletes an issue.
 *
 *   JIRA_BASE_URL=https://your-site.atlassian.net JIRA_EMAIL=you@example.com \
 *   JIRA_API_TOKEN=... node scripts/demo-reset.mjs
 *
 * What it restores (all fictional data made by scripts/seed.mjs):
 *   - the checkout release is linked to the 7b42 report only (a91f report unlinked)
 *   - every demo report has the build and result the seed gave it (so a report you set to Failed is Passed again)
 *   - the payments release (the gate demo) is linked to its own passing report, and every release is in To Do
 *   - the hidden reports are still linked to billing and shipping, and project RCPH is locked
 *
 * What it cannot do: remove a sealed receipt. Receipts live in Forge storage and only the
 * panel can write them. Instead the script adds a comment to the payments report, which moves
 * its "updated" time, so an old seal reads as broken and the panel offers "Seal a new receipt".
 * Sealing is still a person clicking the button.
 */
import {
  adf, fail, hiddenProjectKey, isHidden, issueByLabel, jira, link, log, moveTo, projectKey, statusOf, unlink,
  visibleEvidenceLinks, withHiddenProjectOpen, baseUrl,
} from './lib/client.mjs';

async function customFieldId(name) {
  const found = await jira('GET', `/rest/api/3/field/search?type=custom&query=${encodeURIComponent(name)}`);
  const matches = (found.json.values || []).filter((field) => field.name === name);
  if (matches.length !== 1) fail(`Expected one field named ${name}, found ${matches.length}. Run scripts/seed.mjs first.`);
  return matches[0].id;
}

const buildId = await customFieldId('RR Build ID');
const resultId = await customFieldId('RR Test Result');
const evidenceId = await customFieldId('RR Evidence Keys');

const get = async (label) => (await issueByLabel(`rr-id-${label}`)).key;
const keys = {
  checkout: await get('checkout-release'),
  payments: await get('payments-release'),
  billing: await get('billing-release'),
  shipping: await get('shipping-release'),
  wrong: await get('report-7b42'),
  good: await get('report-a91f'),
  paymentsReport: await get('report-payments'),
  shippingReport: await get('report-shipping-pass'),
};

async function setFields(key, build, result) {
  const fields = { [buildId]: build };
  if (result) fields[resultId] = { value: result };
  await jira('PUT', `/rest/api/3/issue/${key}`, { fields });
}

// 1. Field values the seed gave each demo issue.
await setFields(keys.wrong, '7b42', 'Passed');
await setFields(keys.good, 'a91f', 'Passed');
await setFields(keys.paymentsReport, 'a91f', 'Passed');
await setFields(keys.shippingReport, 'a91f', 'Passed');
for (const release of [keys.checkout, keys.payments, keys.shipping]) await setFields(release, 'a91f');
for (const release of [keys.checkout, keys.payments]) {
  await jira('PUT', `/rest/api/3/issue/${release}`, { fields: { [evidenceId]: null } });
}
log('Reports and releases have their seeded build and result.');

// 2. Links.
await link(keys.checkout, keys.wrong);
await unlink(keys.checkout, keys.good);
await link(keys.payments, keys.paymentsReport);
await link(keys.shipping, keys.shippingReport);
for (const [release, expected] of [[keys.checkout, [keys.wrong]], [keys.payments, [keys.paymentsReport]]]) {
  const have = (await visibleEvidenceLinks(release)).map((item) => item.key).sort();
  for (const extra of have.filter((key) => !expected.includes(key))) await unlink(release, extra);
}
log(`${keys.checkout} is linked to ${keys.wrong} (7b42). ${keys.payments} is linked to ${keys.paymentsReport}.`);

// 3. Hidden reports stay linked, and RCPH is locked again afterwards.
const hiddenBilling = (await issueByLabel('rr-id-report-billing', hiddenProjectKey, { optional: true }))?.key
  || await withHiddenProjectOpen(async () => (await issueByLabel('rr-id-report-billing', hiddenProjectKey)).key);
const hiddenShipping = (await issueByLabel('rr-id-report-shipping-restricted', hiddenProjectKey, { optional: true }))?.key
  || await withHiddenProjectOpen(async () => (await issueByLabel('rr-id-report-shipping-restricted', hiddenProjectKey)).key);
await withHiddenProjectOpen(async () => {
  await link(keys.billing, hiddenBilling);
  await link(keys.shipping, hiddenShipping);
});
for (const key of [hiddenBilling, hiddenShipping]) {
  if (!(await isHidden(key))) fail(`${key} is readable by this account after the reset. Check the permission scheme of ${hiddenProjectKey}.`);
}
log(`${hiddenBilling} and ${hiddenShipping} are linked and hidden (${hiddenProjectKey} is locked).`);

// 4. Everything back to To Do.
const releases = await jira('POST', '/rest/api/3/search/jql', {
  jql: `project = ${projectKey} AND labels = rr-seed ORDER BY key ASC`,
  maxResults: 50,
  fields: ['status'],
});
for (const issue of releases.json.issues || []) {
  const moved = await moveTo(issue.key, 'To Do');
  if (moved) log(`${issue.key} moved back to To Do (HTTP ${moved.status}).`);
}

// 5. Make an old seal on the payments release read as broken, so it can be sealed again.
await jira('POST', `/rest/api/3/issue/${keys.paymentsReport}/comment`, {
  body: adf(`Demo reset at ${new Date().toISOString()}. Fictional data.`),
});

log('Demo state restored:');
log(`  Wrong build:   ${baseUrl}/browse/${keys.checkout}  (expect: Not verified: tests ran on a different build)`);
log(`  Right build:   link ${keys.good} instead of ${keys.wrong}, then Check again (expect: Verified)`);
log(`  Can't verify:  ${baseUrl}/browse/${keys.billing}`);
log(`  Hidden report: ${baseUrl}/browse/${keys.shipping}  (expect: Can't verify)`);
log(`  Gate demo:     ${baseUrl}/browse/${keys.payments}  (status ${await statusOf(keys.payments)})`);
log('  Seal receipt and Done are done by a person in the browser. See DEMO.md.');
