// v1.10.82 (#120) - Windows has no "executable" bit, so tar.exe stores every
// file as 0666. macOS then refused the launcher: "V-Bill -
// MAC.command could not be executed because you do not have appropriate
// access privileges" (Archive Utility restores the mode stored in the ZIP),
// and the Linux launcher and scripts came out the same. A git checkout whose
// scripts are 0644 makes system zip store 0644 the same way. The Unix mode
// lives in the top 16 bits of each central-directory entry's external
// attributes: set it there in place, 100755 (regular file, rwxr-xr-x), for
// .command and .sh on every platform. Nothing is recompressed; local headers
// do not carry the mode.
import { readFileSync, writeFileSync } from 'fs';

export function markScriptsExecutable(file) {
  const buf = readFileSync(file);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  let marked = 0;
  for (let i = 0; i < count; i += 1) {
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    if (/\.(command|sh)$/i.test(name)) {
      buf.writeUInt16LE((3 << 8) | (buf.readUInt16LE(p + 4) & 0xff), p + 4); // "made by": Unix
      buf.writeUInt32LE(((0o100755 << 16) | (buf.readUInt32LE(p + 38) & 0xffff)) >>> 0, p + 38);
      marked += 1;
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  writeFileSync(file, buf);
  return marked;
}
