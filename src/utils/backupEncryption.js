// v2.1.1 - Encrypted backup copies: one self-contained .vbenc file per
// backup date, and the passphrase-derived key that opens it. Node built-ins
// only: server.js imports this, so it must stay Node-safe and the release
// ZIP picks it up automatically.
//
// Container (all integers big-endian):
//   0   6   magic "VBENC1"
//   6   1   format version (1)
//   7   16  scrypt salt
//   23  4   scrypt N
//   27  1   scrypt r
//   28  1   scrypt p
//   29  12  AES-256-GCM nonce
//   41  16  GCM auth tag (the 41 header bytes before the tag are AAD)
//   57  ..  ciphertext of the zlib-deflated file stream
// File stream, before deflate: repeated
//   u32 nameLen, UTF-8 name ('/'-separated, no '..'), u32 dataLen, data
import crypto from "crypto";
import fs from "fs";
import path from "path";
import zlib from "zlib";

export const MAGIC = Buffer.from("VBENC1");
export const VERSION = 1;
export const DEFAULT_PARAMS = { N: 16384, r: 8, p: 1 };
export const KEY_FILE = "backup-key.json";
const SALT_LEN = 16;
const NONCE_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + 1 + SALT_LEN + 4 + 1 + 1 + NONCE_LEN + TAG_LEN;

const fail = (code) => {
  const err = new Error(code);
  err.code = code;
  return err;
};
const readParams = (value) => ({
  N: Number(value?.N ?? DEFAULT_PARAMS.N),
  r: Number(value?.r ?? DEFAULT_PARAMS.r),
  p: Number(value?.p ?? DEFAULT_PARAMS.p),
});

export function deriveKey(passphrase, salt, params = DEFAULT_PARAMS) {
  const { N, r, p } = readParams(params);
  return crypto.scryptSync(passphrase, salt, 32, {
    N,
    r,
    p,
    maxmem: 128 * 1024 * 1024,
  });
}

export const keyPath = (dataDir) => path.join(dataDir, KEY_FILE);

// Writes { salt, params, key } (hex); the passphrase itself is never stored.
export function writeKeyFile(file, passphrase, params = DEFAULT_PARAMS) {
  const salt = crypto.randomBytes(SALT_LEN);
  const chosen = readParams(params);
  const key = deriveKey(passphrase, salt, chosen);
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeFileSync(
      fd,
      JSON.stringify({ salt: salt.toString("hex"), params: chosen, key: key.toString("hex") }),
      "utf8",
    );
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  try {
    const dirFd = fs.openSync(path.dirname(file), "r");
    try {
      fs.fsyncSync(dirFd);
    } finally {
      fs.closeSync(dirFd);
    }
  } catch {
    /* Windows cannot fsync a directory handle */
  }
  return { salt, params: chosen, key };
}

// null when the file does not exist; throws bad-container when it is damaged.
export function readKeyFile(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw fail("bad-container");
  }
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch {
    throw fail("bad-container");
  }
  if (!obj || typeof obj !== "object") throw fail("bad-container");
  const salt = Buffer.from(String(obj.salt || ""), "hex");
  const key = Buffer.from(String(obj.key || ""), "hex");
  const chosen = readParams(obj.params);
  if (salt.length !== SALT_LEN || key.length !== 32 || !validParams(chosen))
    throw fail("bad-container");
  return { salt, params: chosen, key };
}

function validParams(p) {
  return (
    Number.isInteger(p.N) &&
    p.N >= 1024 &&
    p.N <= 1 << 20 &&
    (p.N & (p.N - 1)) === 0 &&
    Number.isInteger(p.r) &&
    p.r >= 1 &&
    p.r <= 32 &&
    Number.isInteger(p.p) &&
    p.p >= 1 &&
    p.p <= 16 &&
    128 * p.N * p.r <= 256 * 1024 * 1024
  );
}

const cleanName = (name) => {
  const n = String(name).replace(/\\/g, "/");
  if (
    !n ||
    n.startsWith("/") ||
    n.includes("\0") ||
    n.split("/").some((seg) => seg === "" || seg === "." || seg === "..")
  )
    throw fail("bad-container");
  return n;
};

// fileMap: Map of relative '/'-names -> Buffer.
export function makeContainer(fileMap, key, { salt, params: given } = {}) {
  const chosen = readParams(given);
  if (key.length !== 32 || salt.length !== SALT_LEN || !validParams(chosen))
    throw fail("bad-container");

  const files = [...fileMap.entries()]
    .map(([name, data]) => [cleanName(name), data])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const parts = [];
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, "utf8");
    const lens = Buffer.alloc(8);
    lens.writeUInt32BE(nameBuf.length, 0);
    lens.writeUInt32BE(data.length, 4);
    parts.push(lens.subarray(0, 4), nameBuf, lens.subarray(4), data);
  }
  const deflated = zlib.deflateSync(Buffer.concat(parts));

  const header = Buffer.alloc(HEADER_LEN - TAG_LEN);
  let at = 0;
  MAGIC.copy(header, at);
  at += MAGIC.length;
  header.writeUInt8(VERSION, at);
  at += 1;
  salt.copy(header, at);
  at += SALT_LEN;
  header.writeUInt32BE(chosen.N, at);
  at += 4;
  header.writeUInt8(chosen.r, at);
  at += 1;
  header.writeUInt8(chosen.p, at);
  at += 1;
  const nonce = crypto.randomBytes(NONCE_LEN);
  nonce.copy(header, at);

  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce, {
    authTagLength: TAG_LEN,
  });
  cipher.setAAD(header);
  const body = Buffer.concat([cipher.update(deflated), cipher.final()]);
  return Buffer.concat([header, cipher.getAuthTag(), body]);
}

// Returns a Map of name -> Buffer. Throws bad-passphrase when the passphrase
// fails the tag check and bad-container when the bytes are not a .vbenc file.
export function openContainer(buffer, passphrase) {
  if (!Buffer.isBuffer(buffer) || buffer.length < HEADER_LEN)
    throw fail("bad-container");
  if (!buffer.subarray(0, MAGIC.length).equals(MAGIC))
    throw fail("bad-container");
  if (buffer.readUInt8(MAGIC.length) !== VERSION)
    throw fail("bad-container");
  let at = MAGIC.length + 1;
  const salt = buffer.subarray(at, at + SALT_LEN);
  at += SALT_LEN;
  const chosen = {
    N: buffer.readUInt32BE(at),
    r: buffer.readUInt8(at + 4),
    p: buffer.readUInt8(at + 5),
  };
  at += 6;
  if (!validParams(chosen)) throw fail("bad-container");
  const nonce = buffer.subarray(at, at + NONCE_LEN);
  at += NONCE_LEN;
  const tag = buffer.subarray(at, at + TAG_LEN);
  at += TAG_LEN;
  const header = buffer.subarray(0, at - TAG_LEN);
  const body = buffer.subarray(at);

  let key;
  try {
    key = deriveKey(passphrase, salt, chosen);
  } catch {
    throw fail("bad-container");
  }
  let plain;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, nonce, {
      authTagLength: TAG_LEN,
    });
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    plain = Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    throw fail("bad-passphrase");
  }

  let stream;
  try {
    stream = zlib.inflateSync(plain);
  } catch {
    throw fail("bad-container");
  }
  const files = new Map();
  let pos = 0;
  while (pos < stream.length) {
    if (pos + 4 > stream.length) throw fail("bad-container");
    const nameLen = stream.readUInt32BE(pos);
    pos += 4;
    if (nameLen === 0 || pos + nameLen + 4 > stream.length)
      throw fail("bad-container");
    const name = cleanName(stream.subarray(pos, pos + nameLen).toString("utf8"));
    pos += nameLen;
    const dataLen = stream.readUInt32BE(pos);
    pos += 4;
    if (pos + dataLen > stream.length) throw fail("bad-container");
    files.set(name, stream.subarray(pos, pos + dataLen));
    pos += dataLen;
  }
  return files;
}
