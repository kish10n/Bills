# CI Checks — Design Spec

**Status:** Approved, in implementation
**Target:** after v1.10.89
**Author:** Codegravy Infotech
**Date:** 2026-12-16

## Problem

`.github/workflows/` holds two workflows and neither runs the test suite.
`docker-image.yml` builds a container from the release ZIP and polls
`/api/health`. `mac-app.yml` builds the Mac DMG on `macos-15`. The gates that
protect a release (`npm run lint`, `npm run test:unit`, `npm run build`, and
the design check) run only on the maintainer's machine, by hand, through
`npm run release:zip`. A branch can reach `main` with a broken test and
nothing notices until release day.

The design check makes that worse. It compares screenshots against
`tests/design-baseline/*.png` with a 0.3% changed-pixel tolerance, and those
PNGs were rendered on one machine's fonts. A run on an Ubuntu runner would
fail on antialiasing alone, so today it cannot be part of any cross-platform
gate.

## Goals

1. Every push and pull request runs lint, the unit suite, a production build,
   and the design rules.
2. The design check becomes platform-neutral. The geometry rules run on any
   OS. The pixel baselines stay a local regression tool.
3. A test checks the workflow, so a typo in the YAML fails
   `npm run test:unit` before it reaches GitHub.
4. No new dependency, and no change to what `npm run release:zip` does.

## Non-goals

- Sharding the ~90-script `test:unit` chain.
- `test:upgrade` (needs the previous release tag and network),
  `release:check`, and `docs:zip` stay manual release gates.
- Committing Linux pixel baselines.
- Branch protection, required checks, or any GitHub-side setting.
- Windows runners. The Mac workflow stays as it is.

## Pipeline

Three jobs, all `ubuntu-latest`, Node 22 (the version `mac-app.yml` uses), all
running in parallel. Each restores the Tesseract asset cache before `npm ci`,
because `postinstall` downloads the traineddata.

| Job | Steps | Why its own job |
| --- | --- | --- |
| `lint` | `npm run lint` | A lint failure is reported in under a minute, before the long suite starts. |
| `tests` | `npm run test:unit` | The ~90-script chain is the long pole; running it alone keeps its failure readable. |
| `build-design` | `npm run build`, `npx playwright install --with-deps firefox`, `node tests/design-check.mjs --rules` | The design check refuses to start without `dist/index.html`, so it owns the build. |

Triggers: `push` (any branch), `pull_request` (to `main`), and
`workflow_dispatch`. `concurrency.group` is `ci-${{ github.ref }}` with
`cancel-in-progress: true`, so a second push to the same branch stops the
first run. Permissions are `contents: read`.

Caching: `actions/cache@v6` on `public/tesseract`, key
`tesseract-${{ hashFiles('package-lock.json') }}`, plus `cache: npm` on
`actions/setup-node@v7`. A bumped lock file refreshes both.

## Rules-only design check

`tests/design-check.mjs` gains `--rules`. With the flag:

- `designAudit` (`tests/design-rules.js`) still runs on every screen and
  viewport, and still fails the run on a sideways scroll, a box closer than
  4 px to a line or another box, overlapping controls, or cut-off text.
- The problem screenshots still get written to `DESIGN_OUT`.
- The baseline read, the plain screenshot, and the `comparePng` call are
  skipped, so nothing is read from or written to `tests/design-baseline/`.
- `--update` is ignored when `--rules` is present.

Without the flag the script behaves as it does today, including saving a
baseline for a screen that has none.

The rules measure boxes in CSS pixels, so they mean the same thing on macOS,
Windows, Linux, Android, and iOS viewports. The baselines are pixels, so they
only mean something on the machine and font stack that rendered them. CI runs
the rules and never the baselines.

## Workflow linter

`scripts/ci-workflow-test.mjs` reads `.github/workflows/ci.yml` as text and
asserts its shape: the three triggers, `cancel-in-progress`, `contents: read`,
the three job keys, three `ubuntu-latest` runners, `node-version: 22`,
`cache: npm`, the cache action with its path and key, the four commands, the
Playwright install line, the cache step before the install step, and no tab
characters.

It is not a YAML parser. A parser would need a dependency, and what breaks in
practice is a missing or renamed command, which a text assertion catches. It
is appended to the `test:unit` chain.

## Verification

- `node scripts/ci-workflow-test.mjs` exits 0 and prints nothing.
- `npm run test:unit` reaches the new script and passes it. On macOS the chain
  still stops earlier at `scripts/linux-packaging-test.mjs`, which fails on the
  `/var` to `/private/var` temp-path difference; that failure predates this
  change and does not occur on the Ubuntu runner.
- `npm run build && npx playwright install firefox && node tests/design-check.mjs --rules`
  exits 0 with every screen marked `✓` and no baseline lines in the output.
- `node tests/design-check.mjs` still compares baselines.
- The first green run on GitHub is the only real proof of the workflow. A
  workflow cannot run locally.

## Rollback

Delete `.github/workflows/ci.yml`. The `--rules` flag and the linter test are
inert without it: `npm run test:unit` still passes and the design check
behaves as before when run without the flag.
