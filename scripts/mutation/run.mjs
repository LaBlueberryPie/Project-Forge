#!/usr/bin/env node
/**
 * Mutation testing: break the backend in small ways, one at a time, and check
 * that the test suite notices each one. A mutant the tests still pass with
 * ("survived") marks behaviour no test pins down.
 *
 *   node scripts/mutation/run.mjs                 # all backend files
 *   node scripts/mutation/run.mjs src/receipt.js  # chosen files
 *   RR_MUTATION_MIN=80 node scripts/mutation/run.mjs   # exit 1 below 80% killed
 *
 * It works on copies of the app in a temp directory, never on this checkout.
 * Mutations are made only in code, never inside comments or strings, and
 * console.warn lines are skipped (logging is not behaviour the tests check).
 */
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_FILES = [
  'src/package-binding.js', 'src/package-verdict.js', 'src/present.js', 'src/receipt.js', 'src/trust/policy.js', 'src/load.js',
  'src/verdict.js', 'src/evidence.js', 'src/history.js', 'src/assemble.js', 'src/model.js',
  'src/rollup.js', 'src/grammar.js', 'src/validator.js', 'src/index.js', 'src/agent.js',
];
const files = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_FILES;
const TIMEOUT_MS = 60_000;

/** Operators: [name, pattern, replacement]. Each match in code becomes one mutant. */
const OPERATORS = [
  ['=== to !==', /===/g, '!=='],
  ['!== to ===', /!==/g, '==='],
  ['&& to ||', /&&/g, '||'],
  ['|| to &&', /\|\|/g, '&&'],
  ['>= to <', />=/g, '<'],
  ['<= to >', /<=/g, '>'],
  ['> to <=', /(?<![=<>-])>(?![=>])/g, '<='],
  ['< to >=', /(?<![=<])<(?![=<])/g, '>='],
  ['true to false', /\btrue\b/g, 'false'],
  ['false to true', /\bfalse\b/g, 'true'],
  ['drop !', /!(?=[A-Za-z_($[])/g, ''],
  ['?? to &&', /\?\?/g, '&&'],
  ['drop guard', /^[ \t]*if \(.*\) return\b.*;[ \t]*$/gm, ''],
  ['return null', /\breturn (?!null;|;)[^;\n]+;/g, 'return null;'],
];

/** Mark which characters are code (true) rather than comment or string (false). */
function codeMask(source) {
  const mask = new Array(source.length).fill(true);
  let index = 0;
  const skip = (end) => { for (; index < end; index += 1) mask[index] = false; };
  while (index < source.length) {
    const two = source.slice(index, index + 2);
    const char = source[index];
    if (two === '//') skip(source.indexOf('\n', index) === -1 ? source.length : source.indexOf('\n', index));
    else if (two === '/*') skip(source.indexOf('*/', index) + 2);
    else if (char === "'" || char === '"') {
      let end = index + 1;
      while (end < source.length && source[end] !== char) end += source[end] === '\\' ? 2 : 1;
      skip(end + 1);
    } else if (char === '`') {
      // Template text is skipped; ${...} expressions inside stay as code.
      mask[index] = false;
      index += 1;
      while (index < source.length && source[index] !== '`') {
        if (source[index] === '\\') { mask[index] = false; mask[index + 1] = false; index += 2; continue; }
        if (source.startsWith('${', index)) {
          let depth = 1;
          index += 2;
          while (index < source.length && depth > 0) {
            if (source[index] === '{') depth += 1;
            else if (source[index] === '}') depth -= 1;
            index += 1;
          }
          continue;
        }
        mask[index] = false;
        index += 1;
      }
      mask[index] = false;
      index += 1;
    } else index += 1;
  }
  return mask;
}

function mutantsOf(file) {
  const source = readFileSync(join(root, file), 'utf8');
  const mask = codeMask(source);
  const lineOf = (offset) => source.slice(0, offset).split('\n').length;
  const lineText = (offset) => source.slice(source.lastIndexOf('\n', offset - 1) + 1, (source.indexOf('\n', offset) + 1 || source.length + 1) - 1);
  const found = [];
  for (const [name, pattern, replacement] of OPERATORS) {
    for (const match of source.matchAll(pattern)) {
      const at = match.index;
      if (!mask[at]) continue;
      const text = lineText(at);
      if (/console\.(warn|log)|^\s*(import|export \{)/.test(text)) continue;
      if (/\/[^/\n]+\/[a-z]*\.test\(|\.match\(\/|\.replace\(\//.test(text) && /[<>!]/.test(match[0]) && name !== 'drop guard' && name !== 'return null') continue; // inside a regex literal
      const mutated = source.slice(0, at) + replacement + source.slice(at + match[0].length);
      found.push({ file, name, line: lineOf(at), text: text.trim(), mutated });
    }
  }
  return found;
}

function runTests(cwd) {
  return new Promise((done) => {
    const child = spawn(process.execPath, ['--test', '--test-reporter=dot'], { cwd, stdio: 'ignore' });
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    child.on('exit', (code, signal) => { clearTimeout(timer); done(signal ? 'timeout' : code === 0 ? 'survived' : 'killed'); });
  });
}

const mutants = files.flatMap(mutantsOf);
const workers = Math.max(1, Math.min(availableParallelism(), 8));
const base = mkdtempSync(join(tmpdir(), 'rr-mutation-'));
const sandboxes = Array.from({ length: workers }, (_, index) => {
  const dir = join(base, `w${index}`);
  for (const entry of ['src', 'test', 'demo', 'fixtures', 'scripts', 'package.json', 'manifest.yml']) cpSync(join(root, entry), join(dir, entry), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  return dir;
});

if ((await runTests(sandboxes[0])) !== 'survived') {
  console.error('The unmutated suite does not pass in the sandbox; fix that first.');
  process.exit(2);
}

console.log(`${mutants.length} mutants in ${files.length} files, ${workers} workers`);
const results = [];
let cursor = 0;
await Promise.all(sandboxes.map(async (dir) => {
  while (cursor < mutants.length) {
    const mutant = mutants[cursor];
    cursor += 1;
    const original = readFileSync(join(root, mutant.file), 'utf8');
    writeFileSync(join(dir, mutant.file), mutant.mutated);
    const outcome = await runTests(dir);
    writeFileSync(join(dir, mutant.file), original);
    results.push({ ...mutant, outcome });
    if (results.length % 50 === 0) console.log(`  ${results.length}/${mutants.length}`);
  }
}));
rmSync(base, { recursive: true, force: true });

const survived = results.filter((item) => item.outcome === 'survived').sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
console.log('\nfile                          mutants  killed  score');
for (const file of files) {
  const mine = results.filter((item) => item.file === file);
  const killed = mine.filter((item) => item.outcome !== 'survived').length;
  console.log(`${file.padEnd(30)}${String(mine.length).padStart(7)}${String(killed).padStart(8)}${mine.length ? `${((killed / mine.length) * 100).toFixed(0)}%`.padStart(7) : ''}`);
}
const killedAll = results.length - survived.length;
const score = results.length ? (killedAll / results.length) * 100 : 100;
console.log(`${'total'.padEnd(30)}${String(results.length).padStart(7)}${String(killedAll).padStart(8)}${`${score.toFixed(0)}%`.padStart(7)}`);
if (survived.length) {
  console.log('\nSurvived (the tests still pass with this change):');
  for (const item of survived) console.log(`  ${item.file}:${item.line}  [${item.name}]  ${item.text.slice(0, 110)}`);
}
const minimum = Number(process.env.RR_MUTATION_MIN || 0);
process.exit(score < minimum ? 1 : 0);
