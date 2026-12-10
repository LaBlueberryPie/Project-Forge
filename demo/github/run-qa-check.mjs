#!/usr/bin/env node
/**
 * Local runner for the QA checks inside qa-attest.yml.
 * Passes against package A (release) and fails against package B (debug).
 *
 *   node demo/github/run-qa-check.mjs [path-to-zip]
 *   EXPECTED_COMMIT=$(git rev-parse HEAD) node demo/github/run-qa-check.mjs dist/package-a.zip
 */
import { readFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';

const zipPath = resolve(process.argv[2] || 'dist/package-a.zip');
let expectedCommit = process.env.EXPECTED_COMMIT || process.env.GITHUB_SHA || '';
if (!expectedCommit) {
  try {
    expectedCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    console.error('Set EXPECTED_COMMIT or run inside a git checkout.');
    process.exit(2);
  }
}

const work = mkdtempSync(join(tmpdir(), 'rr-qa-'));
try {
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', work]);
  const commit = readFileSync(join(work, 'COMMIT'), 'utf8').trim();
  const info = readFileSync(join(work, 'BUILD_INFO.txt'), 'utf8');

  const passed = [];
  const failed = [];
  function check(name, ok) {
    (ok ? passed : failed).push(name);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  }

  check('commit-matches', commit === expectedCommit);
  check('build-setting-release', /^build_setting=release$/m.test(info));

  let smokeOk = false;
  try {
    const mod = await import(pathToFileURL(join(work, 'app.js')).href + `?t=${Date.now()}`);
    smokeOk = mod.buildSetting === 'release'
      && typeof mod.main === 'function'
      && mod.main() === 'checkout-service release';
  } catch (error) {
    console.error('smoke-export threw', error?.message || error);
    smokeOk = false;
  }
  check('smoke-export', smokeOk);

  const result = failed.length === 0 ? 'PASSED' : 'FAILED';
  console.log(JSON.stringify({ zipPath, expectedCommit, result, passed, failed }, null, 2));
  process.exit(failed.length ? 1 : 0);
} finally {
  rmSync(work, { recursive: true, force: true });
}
