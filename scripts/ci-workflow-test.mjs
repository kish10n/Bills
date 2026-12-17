// Unit checks for .github/workflows/ci.yml, the gates that run on every push.
// The workflow itself can only be proven on GitHub, but what breaks in practice
// is a command that was renamed, dropped, or moved after the install step, so
// this reads the YAML as text and asserts its shape. Deliberately not a YAML
// parser: that would need a dependency for a file this small.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Windows checkouts can turn LF into CRLF; the line-based checks expect LF.
const yml = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');

const has = (text, why) => assert.ok(yml.includes(text), `ci.yml should contain "${text}" (${why})`);

// Triggers and run hygiene.
has('push:', 'a push to any branch must run the gates');
has('pull_request:', 'a pull request must run the gates');
has('workflow_dispatch:', 'the gates must be startable by hand');
has('cancel-in-progress: true', 'a second push to a branch stops the first run');
assert.match(yml, /^permissions:\n {2}contents: read$/m, 'the workflow needs only contents: read');
assert.doesNotMatch(yml, /\t/, 'YAML may not contain tabs');

// Three parallel jobs, all on the same runner and Node version as the Mac app.
for (const job of ['lint', 'tests', 'build-design']) {
  assert.match(yml, new RegExp(`^ {2}${job}:$`, 'm'), `missing the "${job}" job`);
}
assert.equal(yml.match(/runs-on: ubuntu-latest/g)?.length, 3, 'all three jobs run on ubuntu-latest');
has('node-version: 22', 'the version .github/workflows/mac-app.yml uses');
has('cache: npm', 'setup-node caches the npm downloads');

// The Tesseract assets are downloaded by postinstall, so their cache step must
// come before npm ci or the job pays the download every run.
has('actions/cache@v6', 'the Tesseract asset cache step');
has('public/tesseract', 'the folder the cache keeps');
has("hashFiles('package-lock.json')", 'a bumped lock file must refresh the cache');
assert.ok(
  yml.indexOf('actions/cache@v6') < yml.indexOf('npm ci'),
  'the cache restore must precede npm ci (postinstall downloads the Tesseract assets)',
);
has('npm ci --no-audit --no-fund', 'the install step');

// What each job actually runs.
has('npm run lint', 'the lint gate');
has('npm run test:unit', 'the unit suite');
has('npm run build', 'the build, needed by the design check');
has('npx playwright install --with-deps firefox', 'the browser the design check drives');
has('node tests/design-check.mjs --rules', 'the design rules, without pixel baselines');
