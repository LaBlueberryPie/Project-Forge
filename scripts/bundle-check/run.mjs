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
import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.RR_BUNDLE_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cliDir = process.env.FORGE_CLI_DIR || join(execSync('npm root -g', { encoding: 'utf8' }).trim(), '@forge', 'cli');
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
  entry: { index: join(root, 'src/index.js'), validator: join(root, 'src/validator.js') },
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

// Package-binding trust material must be inlined: no baked absolute host paths,
// and the trusted root must survive loading with src/trust hidden.
const indexSource = readFileSync(join(out, 'index.js'), 'utf8');
check('resolver bundle has no /home/ or /workspace/ absolute paths', !/\/home\/|\/workspace\//.test(indexSource));
check(
  'resolver bundle does not bake import.meta.url for trust files',
  !(indexSource.includes('import.meta.url') && (indexSource.includes('trusted_root') || indexSource.includes('demo-qa'))),
);
check('resolver bundle mentions sigstore trust material', /sigstore/i.test(indexSource));

const trustDir = join(root, 'src/trust');
const trustHide = join(root, 'src/trust.hidden-for-bundle-check');
let isolatedOk = false;
let isolatedDetail = '';
try {
  if (existsSync(trustDir)) renameSync(trustDir, trustHide);
  // Fresh load from the already-built bundle path (CommonJS cache key is the absolute path).
  delete require.cache[join(out, 'index.js')];
  const isolated = require(join(out, 'index.js'));
  isolatedOk = typeof isolated.handler === 'function';
  isolatedDetail = isolatedOk ? 'handler still a function' : String(typeof isolated.handler);
} catch (error) {
  isolatedOk = false;
  isolatedDetail = String(error?.message || error);
} finally {
  if (existsSync(trustHide)) renameSync(trustHide, trustDir);
}
check('resolver bundle loads with src/trust hidden', isolatedOk, isolatedDetail);

console.log(failed ? `${failed} bundle check(s) failed.` : 'All bundle checks passed.');
process.exit(failed ? 1 : 0);
