#!/usr/bin/env node
/**
 * Build package-a.zip and package-b.zip from the same commit with different
 * build settings. Bytes differ; COMMIT file is identical.
 *
 * Uses a deterministic STORE zip written in Node so local runs and GitHub
 * Actions produce identical bytes (no dependency on a system `zip` binary).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';

const out = join(process.cwd(), 'dist');
mkdirSync(out, { recursive: true });

let commit;
try {
  commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
} catch (error) {
  console.error('build-packages: git rev-parse HEAD failed; refusing to write a placeholder commit.');
  console.error(error?.message || error);
  process.exit(1);
}
if (!commit || !/^[0-9a-f]{7,40}$/i.test(commit)) {
  console.error(`build-packages: unexpected git commit value: ${JSON.stringify(commit)}`);
  process.exit(1);
}

function treeFiles(setting, optimization, label) {
  const commitBody = `${commit}\n`;
  const info = `commit=${commit}\npackage=checkout-service\nbuild_setting=${setting}\noptimization=${optimization}\nbuilt_for=${label}\n`;
  const app = `export const buildSetting = '${setting}';\nexport function main() { return 'checkout-service ${setting}'; }\n`;
  return [
    { name: 'COMMIT', data: Buffer.from(commitBody, 'utf8') },
    { name: 'BUILD_INFO.txt', data: Buffer.from(info, 'utf8') },
    { name: 'app.js', data: Buffer.from(app, 'utf8') },
  ];
}

/**
 * Deterministic uncompressed (STORE) zip. Fixed DOS timestamp 2026-12-10 12:00:00.
 */
function zipStore(files) {
  const dosTime = (12 << 11) | (0 << 5) | 0; // 12:00:00
  const dosDate = ((2026 - 1980) << 9) | (12 << 5) | 10; // 2026-12-10
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const data = Buffer.from(file.data);
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(0, 8); // method STORE
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra len
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    locals.push(local, data);
    centrals.push(central);
    offset += local.length + data.length;
  }

  const centralStart = offset;
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(centralStart, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, end]);
}

const aFiles = treeFiles('release', 'size', 'demo-package-a');
const bFiles = treeFiles('debug', 'none', 'demo-package-b');
const aBuf = zipStore(aFiles);
const bBuf = zipStore(bFiles);
writeFileSync(join(out, 'package-a.zip'), aBuf);
writeFileSync(join(out, 'package-b.zip'), bBuf);

const sums = ['package-a.zip', 'package-b.zip'].map((name) => {
  const digest = createHash('sha256').update(readFileSync(join(out, name))).digest('hex');
  return `${digest}  ${name}`;
}).join('\n') + '\n';
writeFileSync(join(out, 'SHA256SUMS'), sums);
console.log(`commit=${commit}`);
console.log(sums);
