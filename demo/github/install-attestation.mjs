#!/usr/bin/env node
/**
 * Install the real GitHub-signed QA attestation produced by the one push
 * (JONATHON-ONE-PUSH.md) and switch package binding on.
 *
 *   node demo/github/install-attestation.mjs <demo-packages-dir> OWNER/REPO [--dry-run]
 *
 * <demo-packages-dir> is the unzipped `demo-packages` workflow artifact:
 * package-a.zip, package-b.zip, package-a.sigstore.json.
 *
 * Nothing is written unless the app's own offline check passes first: the
 * bundle must verify against the pinned Sigstore trusted root, be signed by
 * OWNER/REPO/.github/workflows/qa-attest.yml, say QA PASSED, and name the exact
 * SHA-256 of package-a.zip. Package B must be refused by the same check.
 * This script cannot make a fake or self-signed attestation pass.
 *
 * It then:
 *   - copies package A/B into demo/packages (plus rr-ship-a/b copies) and
 *     rewrites SHA256SUMS (the workflow builds at the demo repo's commit, so
 *     the digests always change from the frozen aa3c858 zips);
 *   - keeps the raw bundle at src/trust/demo-qa.sigstore.json for reference;
 *   - regenerates src/trust/demo-qa.js as a static ES module (the Forge
 *     bundler inlines that; it would not inline a runtime JSON require);
 *   - sets PACKAGE_BINDING_READY, EXPECTED_REPO and EXPECTED_WORKFLOW_PATH in
 *     src/trust/policy.js.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSignerPolicy } from '../../src/trust/policy.js';
import { sha256Hex, verifyPackageQa } from '../../src/package-binding.js';
import { jsonModuleSource } from '../../scripts/trust/json-module.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const [artifactDir, repo] = args.filter((arg) => arg !== '--dry-run');

function fail(message) {
  console.error(`install-attestation: ${message}`);
  process.exit(1);
}

if (!artifactDir || !repo) {
  console.error('usage: node demo/github/install-attestation.mjs <demo-packages-dir> OWNER/REPO [--dry-run]');
  process.exit(2);
}
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) fail(`OWNER/REPO expected, got ${JSON.stringify(repo)}`);

const files = {
  a: join(artifactDir, 'package-a.zip'),
  b: join(artifactDir, 'package-b.zip'),
  bundle: join(artifactDir, 'package-a.sigstore.json'),
};
for (const path of Object.values(files)) if (!existsSync(path)) fail(`missing ${path}`);

const bytesA = readFileSync(files.a);
const bytesB = readFileSync(files.b);
const bundleText = readFileSync(files.bundle, 'utf8');
let bundle;
try { bundle = JSON.parse(bundleText); } catch (error) { fail(`bundle is not JSON: ${error.message}`); }

const workflowPath = `${repo}/.github/workflows/qa-attest.yml`;
const policy = buildSignerPolicy({ ready: true, repo, workflowPath });
if (!policy) fail('could not build the signer policy');

const resultA = verifyPackageQa({ packageBytes: bytesA, bundle, policy });
if (!resultA.ok) fail(`package A did not verify (${resultA.code}): ${resultA.detail}`);
const resultB = verifyPackageQa({ packageBytes: bytesB, bundle, policy });
if (resultB.ok) fail('package B verified against package A\'s attestation; refusing to install');

const hexA = sha256Hex(bytesA);
const hexB = sha256Hex(bytesB);
console.log(`ok  package A verifies: sha256:${hexA}, signer ${workflowPath}`);
console.log(`ok  package B refused (${resultB.code}): sha256:${hexB}`);
if (dryRun) { console.log('dry run: nothing written'); process.exit(0); }

const packages = join(app, 'demo/packages');
copyFileSync(files.a, join(packages, 'package-a.zip'));
copyFileSync(files.b, join(packages, 'package-b.zip'));
copyFileSync(files.a, join(packages, 'rr-ship-a.zip'));
copyFileSync(files.b, join(packages, 'rr-ship-b.zip'));
writeFileSync(join(packages, 'SHA256SUMS'), `${hexA}  package-a.zip\n${hexB}  package-b.zip\n`);

writeFileSync(join(app, 'src/trust/demo-qa.sigstore.json'), `${JSON.stringify(bundle, null, 2)}\n`);
writeFileSync(join(app, 'src/trust/demo-qa.js'), jsonModuleSource(bundle, {
  source: 'src/trust/demo-qa.sigstore.json',
  description: `GitHub-signed QA attestation for package-a.zip (sha256:${hexA}) from ${workflowPath}.`,
}));

const policyPath = join(app, 'src/trust/policy.js');
let policySource = readFileSync(policyPath, 'utf8');
const replacements = [
  [/^export const PACKAGE_BINDING_READY = (true|false);$/m, 'export const PACKAGE_BINDING_READY = true;'],
  [/^export const EXPECTED_REPO = '[^']*';$/m, `export const EXPECTED_REPO = '${repo}';`],
  [/^export const EXPECTED_WORKFLOW_PATH = '[^']*';$/m, `export const EXPECTED_WORKFLOW_PATH = '${workflowPath}';`],
];
for (const [pattern, line] of replacements) {
  if (!pattern.test(policySource)) fail(`policy.js: could not find ${pattern}`);
  policySource = policySource.replace(pattern, line);
}
writeFileSync(policyPath, policySource);

console.log('wrote demo/packages (A, B, rr-ship copies, SHA256SUMS), src/trust/demo-qa.js, src/trust/policy.js');
console.log('next: npm test && npx eslint . && npm run lint && npm run bundle-check && npm run ui-check');
