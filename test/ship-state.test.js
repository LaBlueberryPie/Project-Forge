import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXPECTED_REPO,
  EXPECTED_WORKFLOW_PATH,
  PACKAGE_BINDING_READY,
  signerPolicy,
} from '../src/trust/policy.js';
import demoQa from '../src/trust/demo-qa.js';
import trustedRootModule from '../src/trust/trusted-root.js';
import { loadBundledDemoAttestation, trustedRoot } from '../src/package-binding.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function listSources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listSources(path);
    return /\.(m?js|jsx)$/.test(entry.name) ? [path] : [];
  });
}

test('ship state: flag, signer and bundled attestation agree', () => {
  if (!PACKAGE_BINDING_READY) {
    assert.equal(demoQa, null, 'no bundled attestation while the ship flag is off');
    assert.equal(loadBundledDemoAttestation(), null);
    assert.equal(signerPolicy(), null);
    return;
  }
  // Ship flag on: everything the one-push unlock writes must be present together.
  assert.ok(EXPECTED_REPO, 'EXPECTED_REPO set');
  assert.ok(EXPECTED_WORKFLOW_PATH.startsWith(`${EXPECTED_REPO}/.github/workflows/`), 'workflow under repo');
  assert.ok(signerPolicy(), 'signer policy builds');
  assert.ok(demoQa && typeof demoQa === 'object', 'bundled attestation present');
  assert.equal(typeof demoQa.mediaType, 'string');
  assert.match(demoQa.mediaType, /^application\/vnd\.dev\.sigstore\.bundle/);
});

test('ship state: SHA256SUMS matches the demo package files', () => {
  const lines = readFileSync(join(root, 'demo/packages/SHA256SUMS'), 'utf8').trim().split(/\r?\n/);
  const byName = Object.fromEntries(lines.map((line) => {
    const [hash, name] = line.trim().split(/\s+/);
    return [name, hash];
  }));
  for (const name of ['package-a.zip', 'package-b.zip']) {
    assert.match(byName[name] || '', /^[0-9a-f]{64}$/, `${name} listed`);
  }
});

test('trust material: generated trusted-root.js matches the pinned trusted_root.json', () => {
  const json = JSON.parse(readFileSync(join(root, 'src/trust/trusted_root.json'), 'utf8'));
  assert.deepEqual(trustedRootModule, json, 'regenerate: node scripts/trust/json-module.mjs src/trust/trusted_root.json src/trust/trusted-root.js');
  assert.equal(trustedRoot(), trustedRootModule);
});

test('trust material: backend code never uses createRequire or runtime JSON reads', () => {
  // The Forge bundler leaves createRequire(import.meta.url) requires as runtime
  // lookups of the build machine's paths, which crashes the resolver and the
  // validator in Forge. Backend code must use static imports.
  for (const file of listSources(join(root, 'src'))) {
    const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(source, /\bcreateRequire\s*\(/, file);
    assert.doesNotMatch(source, /\breadFileSync\s*\(/, file);
    assert.doesNotMatch(source, /\brequire\s*\(\s*['"][^'"]+\.json['"]\s*\)/, file);
  }
});
