/**
 * The judge setup says the demo scripts need no npm install. Walk every import
 * reachable from them and fail if any needs a package from node_modules.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRIES = ['scripts/seed.mjs', 'scripts/demo-reset.mjs', 'scripts/prove-hidden.mjs'];
const SPECIFIER = /(?:^|[\s;])(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gm;

function walk(entry) {
  const seen = new Set();
  const packages = [];
  const queue = [resolve(root, entry)];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const match of source.matchAll(SPECIFIER)) {
      const spec = match[1] || match[2] || match[3];
      if (spec.startsWith('node:')) continue;
      if (spec.startsWith('.')) queue.push(resolve(dirname(file), spec));
      else packages.push(`${spec} (from ${file.slice(root.length + 1)})`);
    }
  }
  return { files: seen.size, packages };
}

for (const entry of ENTRIES) {
  test(`${entry} runs without npm install`, () => {
    const { files, packages } = walk(entry);
    assert.ok(files >= 1);
    assert.deepEqual(packages, []);
  });
}

test('the walk does catch a package import', () => {
  const { packages } = walk('src/package-binding.js');
  assert.ok(packages.some((p) => p.startsWith('@sigstore/verify')));
});

test('packageDigestFromResult reads either digest field', async () => {
  const { packageDigestFromResult } = await import('../src/package-verdict.js');
  assert.equal(packageDigestFromResult({ digest: 'aa' }), 'aa');
  assert.equal(packageDigestFromResult({ packageDigest: 'bb' }), 'bb');
  assert.equal(packageDigestFromResult({ digest: 'aa', packageDigest: 'bb' }), 'aa');
  assert.equal(packageDigestFromResult({}), null);
  assert.equal(packageDigestFromResult(null), null);
});
