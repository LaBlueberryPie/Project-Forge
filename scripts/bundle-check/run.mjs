#!/usr/bin/env node
/**
 * Bundles the backend entries (src/index.js, src/validator.js) the way `forge deploy`
 * does (webpack 5, mode production, commonjs output, no minify, node_modules bundled),
 * then loads the bundle in Node with stubbed @forge/* host calls and checks that the
 * resolver handler is a working function. This is the check that catches ESM/CJS
 * default-import interop bugs such as "out_namespaceObject is not a constructor".
 *
 * Needs the Forge CLI (it supplies webpack and babel-loader). Override with FORGE_CLI_DIR.
 *   node scripts/bundle-check/run.mjs
 */
import { createRequire } from 'node:module';
import { execSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = process.env.RR_BUNDLE_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// FORGE_CLI_DIR wins; then a global Forge CLI; then the devDependency from npm ci.
const cliDir = process.env.FORGE_CLI_DIR || [
  join(execSync('npm root -g', { encoding: 'utf8' }).trim(), '@forge', 'cli'),
  join(root, 'node_modules', '@forge', 'cli'),
].find((dir) => existsSync(join(dir, 'package.json')));
if (!cliDir) { console.error('Forge CLI not found (global or node_modules). Set FORGE_CLI_DIR.'); process.exit(2); }
const bundlerDir = [join(cliDir, 'node_modules', '@forge', 'bundler'), join(cliDir, '..', 'bundler')].find(existsSync);
if (!bundlerDir) { console.error('Forge CLI bundler not found. Set FORGE_CLI_DIR.'); process.exit(2); }
const fromBundler = createRequire(join(bundlerDir, 'package.json'));
const webpack = fromBundler('webpack');
const babelLoader = fromBundler.resolve('babel-loader');
const plugins = ['numeric-separator', 'class-static-block', 'class-properties', 'optional-chaining']
  .map((name) => fromBundler.resolve(`@babel/plugin-transform-${name}`));

const out = mkdtempSync(join(tmpdir(), 'rr-bundle-'));
const compiler = webpack({
  context: root,
  target: 'node',
  entry: { index: join(root, 'src/index.js'), validator: join(root, 'src/validator.js'), agent: join(root, 'src/agent.js') },
  mode: 'production',
  optimization: { minimize: false },
  devtool: false,
  output: { libraryTarget: 'commonjs', globalObject: 'this', filename: '[name].js', path: out },
  node: { __dirname: true },
  performance: false,
  resolve: { extensions: ['.ts', '.tsx', '.js', '.jsx', '.json', '.cjs'], modules: [join(root, 'node_modules')] },
  module: { rules: [{ test: /\.jsx?$/, exclude: /node_modules/, use: [{ loader: babelLoader, options: { plugins, cacheDirectory: false } }] }] },
});
const stats = await new Promise((res, rej) => compiler.run((err, s) => (err ? rej(err) : res(s))));
if (stats.hasErrors()) { console.error(stats.toString({ all: false, errors: true })); process.exit(1); }

const require = createRequire(import.meta.url);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); if (!ok) failed += 1; };

// The resolver bundle must load and expose the three UI functions as callables.
let index;
try { index = require(join(out, 'index.js')); check('resolver bundle loads', true); } catch (error) { check('resolver bundle loads', false, error.message); }
if (index) {
  check('resolver handler is a function', typeof index.handler === 'function', typeof index.handler);
  if (typeof index.handler === 'function') {
    // No Forge host here, so the call fails after the app code starts. What matters is that it
    // is an app/host error and not "is not a constructor" or "is not a function" from bundling.
    for (const functionKey of ['getReceipt', 'getRollup']) {
      let message = 'resolved';
      try {
        const result = await index.handler({ call: { functionKey }, context: { extension: { issue: { key: '' }, project: { key: 'RCPT' } } } });
        message = `resolved: ${JSON.stringify(result)?.slice(0, 90)}`;
      } catch (error) { message = String(error?.message || error); }
      check(`handler runs ${functionKey} past the bundle's imports`, !/is not a constructor|is not a function|Cannot read/.test(message), message.slice(0, 120));
    }
  }
}
let validator;
try { validator = require(join(out, 'validator.js')); check('validator bundle loads', true); } catch (error) { check('validator bundle loads', false, error.message); }
if (validator) check('validator run is a function', typeof validator.run === 'function');

let agent;
try { agent = require(join(out, 'agent.js')); check('agent bundle loads', true); } catch (error) { check('agent bundle loads', false, error.message); }
if (agent) check('agent actions are functions', typeof agent.checkRelease === 'function' && typeof agent.listReleases === 'function');

// The same end-to-end scenarios the unit tests run against the source (test/scenarios.js),
// here against the bundle that would be deployed: panel, seal, Done gate and project page,
// on a fake Jira. This is what catches a bundle that loads but behaves differently.
if (typeof index?.handler === 'function' && typeof validator?.run === 'function') {
  const { scenarios } = await import(pathToFileURL(join(root, 'test/scenarios.js')).href);
  const quiet = console.warn;
  console.warn = () => {}; // the scenarios break Jira on purpose; the app's warnings are expected
  let passed = 0;
  for (const scenario of scenarios) {
    try {
      await scenario.fn({ handler: index.handler, run: validator.run });
      passed += 1;
    } catch (error) {
      check(`bundled app: ${scenario.name}`, false, String(error?.message || error).split('\n')[0]);
    }
  }
  check(`bundled app passes the end-to-end scenarios (${passed}/${scenarios.length})`, passed === scenarios.length);
  // The Rovo actions, bundled, against the bundled panel and gate they must agree with.
  if (typeof agent?.checkRelease === 'function') {
    const { agentScenarios } = await import(pathToFileURL(join(root, 'test/agent-scenarios.js')).href);
    let agreed = 0;
    for (const scenario of agentScenarios) {
      try {
        await scenario.fn({ handler: index.handler, run: validator.run, agent });
        agreed += 1;
      } catch (error) {
        check(`bundled ${scenario.name}`, false, String(error?.message || error).split('\n')[0]);
      }
    }
    check(`bundled agent passes its scenarios (${agreed}/${agentScenarios.length})`, agreed === agentScenarios.length);
  }
  console.warn = quiet;
}

// Package-binding trust material must be inlined: no baked absolute host paths,
// and the trusted root must survive loading with src/trust hidden.
const indexSource = readFileSync(join(out, 'index.js'), 'utf8');
const validatorSource = readFileSync(join(out, 'validator.js'), 'utf8');
for (const [name, source] of [['resolver', indexSource], ['validator', validatorSource]]) {
  check(`${name} bundle has no /home/ or /workspace/ absolute paths`, !/\/home\/|\/workspace\//.test(source));
  // The real failure mode: webpack turns createRequire(import.meta.url) into
  // createRequire("file:///<build path>/…") and leaves require() for runtime.
  check(`${name} bundle does not contain the build directory path`, !source.includes(root), root);
  check(`${name} bundle has no baked file:// URLs`, !/["']file:\/\//.test(source));
  check(`${name} bundle has no createRequire of a baked path`, !/createRequire\)?\(\s*["'`]/.test(source));
}
check('resolver bundle mentions sigstore trust material', /sigstore/i.test(indexSource));
check(
  'resolver bundle inlines the pinned trusted root',
  indexSource.includes('https://rekor.sigstore.dev') && indexSource.includes('certificateAuthorities'),
);

// Load the built bundles the way Forge does: copied somewhere with no source
// tree and no node_modules, in a fresh process (no require cache to hide a
// runtime read of a file that only exists on the build machine).
const isolatedDir = mkdtempSync(join(tmpdir(), 'rr-bundle-isolated-'));
for (const file of ['index.js', 'validator.js', 'agent.js']) copyFileSync(join(out, file), join(isolatedDir, file));
const probe = [
  // Refuse any module file outside this directory: in Forge the build machine's
  // paths do not exist, even though they still do on the machine running this check.
  "const Module = require('node:module'); const path = require('node:path');",
  "const here = process.cwd() + path.sep; const original = Module._resolveFilename;",
  "Module._resolveFilename = function (request, ...rest) {",
  "  const resolved = original.call(this, request, ...rest);",
  "  if (Module.isBuiltin(resolved) || resolved.startsWith(here)) return resolved;",
  "  throw new Error('bundle requires a file outside the bundle: ' + resolved);",
  "};",
  "const index = require('./index.js');",
  "const validator = require('./validator.js');",
  "if (typeof index.handler !== 'function') throw new Error('index.handler is ' + typeof index.handler);",
  "if (typeof validator.run !== 'function') throw new Error('validator.run is ' + typeof validator.run);",
  "const agent = require('./agent.js');",
  "if (typeof agent.checkRelease !== 'function' || typeof agent.listReleases !== 'function') throw new Error('agent actions missing');",
  "console.log('handler and run are functions');",
].join('\n');
const isolated = spawnSync(process.execPath, ['-e', probe], {
  cwd: isolatedDir,
  encoding: 'utf8',
  env: { PATH: process.env.PATH, NODE_PATH: '' },
});
const isolatedOk = isolated.status === 0;
const isolatedDetail = isolatedOk
  ? isolated.stdout.trim()
  : (isolated.stderr.split('\n').find((line) => /^\w*Error:/.test(line.trim())) || isolated.stderr.trim() || `exit ${isolated.status}`);
check('bundles load from an empty directory in a fresh process', isolatedOk, isolatedDetail);
rmSync(isolatedDir, { recursive: true, force: true });

rmSync(out, { recursive: true, force: true });
console.log(failed ? `${failed} bundle check(s) failed.` : 'All bundle checks passed.');
process.exit(failed ? 1 : 0);
