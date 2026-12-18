// Unit checks for .github/workflows/windows-setup.yml: a published release
// builds the Windows Setup and attaches it, and the workflow can still be run
// by hand. Deliberately reads the YAML as text, like ci-workflow-test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const yml = readFileSync(join(ROOT, '.github/workflows/windows-setup.yml'), 'utf8').replace(/\r\n/g, '\n');
const has = (text, why) => assert.ok(yml.includes(text), `windows-setup.yml should contain "${text}" (${why})`);

has('release:', 'publishing a release builds the Setup');
has('types: [published]', 'only a published release, not a draft');
has('workflow_dispatch:', 'the Setup can still be built or rebuilt by hand');
assert.match(yml, /^permissions:\n {2}contents: write$/m, 'attaching the Setup to a release needs contents: write');
assert.doesNotMatch(yml, /\t/, 'YAML may not contain tabs');
has('ref: ${{ github.event.release.tag_name || github.ref }}', 'build the release tag, not the default branch');
has('RELEASE_TAG: ${{ github.event.release.tag_name }}', 'the release tag is passed to the version check and upload');
has("$tag = $env:RELEASE_TAG -replace '^v',''", 'the tag is compared without its v prefix');
has('(Get-Content package.json -Raw | ConvertFrom-Json).version', 'the version check reads package.json');
has('if ($tag -ne $version)', 'a mismatched tag stops the build');
has("if: github.event_name == 'release'", 'only a published release attaches an asset');
has('npm run release:zip', 'the ZIP stage runs first (it empties release-build/)');
has('npm run release:exe', 'the Setup is built from the staged ZIP');
assert.ok(yml.indexOf('npm run release:zip') < yml.indexOf('npm run release:exe'), 'release:zip must run before release:exe');
assert.ok(yml.indexOf('actions/upload-artifact@v7') < yml.indexOf('gh release upload'),
  'the artifact upload runs before attaching, so a failed upload still leaves the artifact');
has('gh release upload $env:RELEASE_TAG release-build\\V-Bill-Windows-Setup.exe --clobber', 'the Setup is attached to that release');
has('GH_TOKEN: ${{ github.token }}', 'gh authenticates with the job token');
assert.ok(!/gh release upload[^\n]*V-Bill\.zip/.test(yml), 'only the Setup is uploaded; the release already has V-Bill.zip');

console.log('windows-setup-workflow: ok');
