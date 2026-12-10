#!/usr/bin/env node
/**
 * Build package-a.zip and package-b.zip from the same commit with different
 * build settings. Bytes differ; COMMIT file is identical.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const out = 'dist';
mkdirSync(out, { recursive: true });
mkdirSync('/tmp/rr-a', { recursive: true });
mkdirSync('/tmp/rr-b', { recursive: true });

let commit = 'unknown';
try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); }
catch { commit = 'deadbeefcafebabe'; }

function writeTree(dir, setting, optimization, label) {
  writeFileSync(join(dir, 'COMMIT'), `${commit}\n`);
  writeFileSync(join(dir, 'BUILD_INFO.txt'),
    `commit=${commit}\npackage=checkout-service\nbuild_setting=${setting}\noptimization=${optimization}\nbuilt_for=${label}\n`);
  writeFileSync(join(dir, 'app.js'),
    `export const buildSetting = '${setting}';\nexport function main() { return 'checkout-service ${setting}'; }\n`);
}

writeTree('/tmp/rr-a', 'release', 'size', 'demo-package-a');
writeTree('/tmp/rr-b', 'debug', 'none', 'demo-package-b');

function zipDir(dir, dest) {
  execFileSync('bash', ['-lc', `cd '${dir}' && zip -q -X '${dest}' COMMIT BUILD_INFO.txt app.js`]);
}

const a = join(process.cwd(), out, 'package-a.zip');
const b = join(process.cwd(), out, 'package-b.zip');
zipDir('/tmp/rr-a', a);
zipDir('/tmp/rr-b', b);

const sums = ['package-a.zip', 'package-b.zip'].map((name) => {
  const digest = createHash('sha256').update(readFileSync(join(out, name))).digest('hex');
  return `${digest}  ${name}`;
}).join('\n') + '\n';
writeFileSync(join(out, 'SHA256SUMS'), sums);
console.log(sums);
