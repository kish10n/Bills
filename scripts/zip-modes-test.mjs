// ZIP script modes: .command / .sh entries must be executable after both the
// Windows build (tar.exe stores 0666) and the macOS / Linux build (system zip
// copies the source mode, which can be 0644 in a git checkout or checkout copy).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { markScriptsExecutable } from './zip-modes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function makeZip(entries) {
  const central = Buffer.concat(entries.map(({ name, attr = 0 }) => {
    const nameBuf = Buffer.from(name);
    const b = Buffer.alloc(46 + nameBuf.length);
    b.writeUInt32LE(0x02014b50, 0);
    b.writeUInt16LE(20, 4);
    b.writeUInt16LE(20, 6);
    b.writeUInt16LE(nameBuf.length, 28);
    b.writeUInt32LE(attr, 38);
    nameBuf.copy(b, 46);
    return b;
  }));
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(0, 16);
  return Buffer.concat([central, eocd]);
}

function entriesOf(file) {
  const buf = fs.readFileSync(file);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = buf.readUInt32LE(eocd + 16);
  const count = buf.readUInt16LE(eocd + 10);
  const out = {};
  for (let i = 0; i < count; i += 1) {
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    out[name] = { madeBy: buf.readUInt16LE(p + 4), attr: buf.readUInt32LE(p + 38) };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-zip-modes-test-'));
try {
  const zip = path.join(T, 'release.zip');
  fs.writeFileSync(zip, makeZip([
    { name: 'V-Bill/V-Bill - MAC.command' },
    { name: 'V-Bill/_system/update-unix.sh' },
    { name: 'V-Bill/_system/server.js', attr: 0x20 },
  ]));

  const marked = markScriptsExecutable(zip);
  assert.equal(marked, 2, 'marks the .command and .sh entries only');
  const entries = entriesOf(zip);
  for (const name of ['V-Bill/V-Bill - MAC.command', 'V-Bill/_system/update-unix.sh']) {
    assert.equal((entries[name].attr >>> 16), 0o100755, `${name} is rwxr-xr-x`);
    assert.equal((entries[name].madeBy >>> 8), 3, `${name} is marked as made by Unix`);
  }
  assert.equal(entries['V-Bill/_system/server.js'].attr, 0x20, 'other entries keep their attributes');

  const build = fs.readFileSync(path.join(HERE, 'build-release-zip.mjs'), 'utf8');
  assert.match(build, /from '\.\/zip-modes\.mjs'/, 'the release ZIP builder uses the mode helper');
  assert.match(build, /markScriptsExecutable\(zipPath\);/, 'the release ZIP builder marks scripts on every platform');
  assert.doesNotMatch(build, /process\.platform === 'win32'\)\s*markScriptsExecutable/, 'never Windows-only');
} finally {
  fs.rmSync(T, { recursive: true, force: true });
}

console.log('zip-modes: ok');
