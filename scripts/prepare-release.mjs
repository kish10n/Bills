#!/usr/bin/env node
// Prepare a local V-Bill release. It validates the version/changelog, runs the
// full release ZIP gate (lint, unit tests, build, ZIP, fresh-install smoke),
// builds the docs ZIP and Linux .deb, copies the fixed-name V-Bill.zip and
// writes release notes ready for GitHub.
//
// It never commits, tags, pushes or publishes. Those stay with you.
//
// Usage: node scripts/prepare-release.mjs 2.1.0
//        npm run release:prepare -- 2.1.0

import { existsSync, copyFileSync, readFileSync, writeFileSync, statSync } from 'fs';
import { join, resolve } from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const OUT = join(ROOT, 'release-build');
const version = process.argv.slice(2).find((a) => !a.startsWith('-'));
const fail = (msg) => { console.error(`\n  x ${msg}\n`); process.exit(1); };
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

if (!version || !/^\d+\.\d+\.\d+$/.test(version)) fail('Usage: node scripts/prepare-release.mjs <version> (for example 2.1.0)');

// 1. The release files must agree before spending time on the build.
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
if (pkg.version !== version) fail(`package.json says ${pkg.version}, not ${version}. Bump the version first.`);
if (lock.version !== version || lock.packages?.['']?.version !== version) fail(`package-lock.json says ${lock.version} / ${lock.packages?.['']?.version}, not ${version}.`);
if (!read('docs-site/site.mjs').includes(`version: '${version}'`)) fail(`docs-site/site.mjs is not at ${version}.`);
const changelog = read('CHANGELOG.md');
const top = /^## \[([^\]]+)\] - (\d{4}-\d{2}-\d{2})$/m.exec(changelog);
if (!top || top[1] !== version) fail(`CHANGELOG.md must start with "## [${version}] - YYYY-MM-DD".`);
const entryStart = changelog.indexOf(top[0]);
const entryEnd = changelog.indexOf('\n---\n', entryStart);
const entry = changelog.slice(entryStart, entryEnd < 0 ? undefined : entryEnd);
if (!/### How to update/.test(entry) || !new RegExp(`New version:\\*\\*\\s*${version.replace(/\./g, '\\.')}`).test(entry)) {
  fail('The CHANGELOG entry needs a "### How to update" block naming the new version.');
}

const run = (cmd, args, opts = {}) => {
  console.log(`\n  $ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) fail(`Command failed (${r.status}): ${cmd} ${args.join(' ')}`);
};
const warning = (msg) => console.warn(`\n  ! ${msg}`);

// 2. Windows ZIP and the full gate. If smoke flakes, run this script again.
try {
  run(npm, ['run', 'release:zip']);
} catch (e) {
  fail(`Release ZIP gate failed: ${e.message}. Fix the failure, then run this script again.`);
}
const versionedZip = join(OUT, `V-Bill-v${version}.zip`);
if (!existsSync(versionedZip)) fail(`Expected ${versionedZip} was not built.`);
copyFileSync(versionedZip, join(OUT, 'V-Bill.zip'));

// 3. Docs ZIP.
run(npm, ['run', 'docs:zip']);

// 4. Linux .deb. On an arm64 Mac Docker needs an amd64 platform for the x64 package.
// The AppImage needs an x86_64/Linux build; it is not built here.
const docker = spawnSync('docker', ['info'], { stdio: 'ignore' });
if (docker.status === 0) {
  const env = { ...process.env };
  if (process.arch === 'arm64') env.DOCKER_DEFAULT_PLATFORM = 'linux/amd64';
  console.log('\n  Building Linux .deb (AppImage is not built by this script)...');
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'build-linux.mjs'), 'deb'], { cwd: ROOT, stdio: 'inherit', env });
  if (r.status !== 0) warning('Linux .deb build failed. V-Bill.zip and the docs ZIP are still ready.');
} else {
  warning('Docker is not running, so the Linux .deb was skipped. V-Bill.zip and the docs ZIP are still ready.');
}

// 5. Release notes: the user-facing bullets plus the exact How to update block.
const entryLines = entry.split(/\r?\n/);
const bullets = [];
for (let i = 0; i < entryLines.length; i += 1) {
  const line = entryLines[i];
  if (/^### How to update/.test(line)) break;
  if (!/^### (Added|Changed|Fixed|Security)$/.test(line)) continue;
  for (i += 1; i < entryLines.length; i += 1) {
    const raw = entryLines[i];
    if (/^### /.test(raw)) { i -= 1; break; }
    const item = /^- (.*)$/.exec(raw);
    if (!item) continue;
    let text = item[1];
    while (i + 1 < entryLines.length && /^ {2,}\S/.test(entryLines[i + 1])) {
      i += 1;
      text += ` ${entryLines[i].trim()}`;
    }
    bullets.push(`- ${text}`);
  }
}
const howToIndex = entryLines.findIndex((l) => /^### How to update/.test(l));
const howTo = howToIndex >= 0 ? entryLines.slice(howToIndex).join('\n').trim() : '';
const notes = `## What's new in ${version}\n\n${bullets.join('\n')}\n\n${howTo}\n\n`;
const notesFile = join(OUT, `v${version}-release-notes.md`);
writeFileSync(notesFile, notes);

// Match the tag style of the previous release when possible.
let tag = `v${version}`;
const last = spawnSync('git', ['describe', '--tags', '--abbrev=0'], { cwd: ROOT, encoding: 'utf8' });
if (last.status === 0 && last.stdout.trim() && !last.stdout.trim().startsWith('v')) tag = version;

// 6. Show exactly what was made and what still needs doing.
const files = [
  join(OUT, 'V-Bill.zip'),
  join(OUT, `v-bill_${version}_amd64.deb`),
  join(OUT, `docs-v${version}.zip`),
  notesFile,
].filter((f) => existsSync(f));
console.log('\n  Ready:\n');
for (const f of files) console.log(`    ${f}  (${(statSync(f).size / 1024 / 1024).toFixed(1)} MB)`);
console.log(`
  Still yours to do:
    1. Review and commit the release changes, then push main.
    2. After committing, run: npm run release:check -- --offline
    3. Open https://github.com/kish10n/Bills/releases/new
       - Tag: ${tag} (create on publish), target: main
       - Paste ${notesFile} into the description
       - Attach release-build/V-Bill.zip${files.some((f) => f.endsWith('.deb')) ? ` and release-build/v-bill_${version}_amd64.deb` : ''}
       - Do not attach the versioned ZIP or the release-notes file
    4. Publish the release. The Windows Setup workflow starts automatically.
       If it fails or is run manually, download its Setup artifact and attach
       V-Bill-Windows-Setup.exe to the release.
    5. Upload release-build/docs-v${version}.zip to the docs host in place of
       /free-gst-software-documentation/.
`);
