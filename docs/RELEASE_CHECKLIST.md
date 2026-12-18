# Release Checklist

Users of this app are **not developers**. They are shop owners and
accountants who will read the release note once, on a phone, and decide
whether to act. A release note that only lists what changed is useless to
them — it must also tell them **what to do**.

**Rule: every user-facing release note carries a "How to update" section.
No exceptions, including hotfixes and one-line patches.**

"User-facing" means both places a user can land:

1. `CHANGELOG.md` in the repo
2. The **GitHub Release** body (this is the one most users actually see —
   it is what the Releases page and the download link show)

Both get the same "How to update" block. Do not write it in one and skip
the other.

---

## The mandatory "How to update" block

Copy this into every release. Fill in the parts in `<angle brackets>`,
delete the lines that do not apply — but never delete the section.

```markdown
## How to update

**Current version:** <OLD>  →  **New version:** <NEW>

### Updating by hand
1. Download `V-Bill-v<NEW>.zip` from the Releases page:
   https://github.com/kish10n/Bills/releases
2. Close the app completely (click **Stop Server** first if it is running).
3. Extract the ZIP over your existing V-Bill folder, replacing files when
   your computer asks.
4. Start V-Bill from the launcher again.

### Is my data safe?
Yes. Invoices, clients, products and settings live in the data folder, which
an update never touches. The updater also takes an automatic backup to
`Documents\V-Bill Backups\` before it changes anything.

### Installed the Linux .deb, the AppImage or Docker?
Download the new file from the Releases page and install it like the first
time (.deb: double-click it, or `sudo apt install ./v-bill_<NEW>_amd64.deb`;
AppImage: use the new file instead of the old one). Your books in
`~/.local/share/v-bill-data` are kept.

### Something went wrong?
Open an issue with a screenshot of the error:
https://github.com/kish10n/Bills/issues

If this app helps you, please ⭐ [star the repo](https://github.com/kish10n/Bills) — it helps other businesses find it.
```

### The download table (every release, under the How to update block)

```markdown
## Downloads

| Your computer | Download this |
|---|---|
| Windows | `V-Bill-Windows-Setup.exe` |
| Mac | `V-Bill.zip` (same as always) |
| Linux: Ubuntu, Linux Mint, Debian | `v-bill_<NEW>_amd64.deb` |
| Linux: any other (64-bit) | `V-Bill-Linux-x86_64.AppImage` |
| NAS / home server (Docker) | coming 14 Nov, with safe access from other PCs |

How to install each: https://github.com/kish10n/Bills/install-linux.html
```

Never upload a second `.zip`: the in-app updater on Windows takes the
first `.zip` on the release. The Linux files are `.deb` / `.AppImage` /
`.yml` on purpose.

### When a release BREAKS the updater

If the bug being fixed is in the updater itself, the in-app path cannot
save the user — say so at the very top, in bold, before anything else:

> ⚠️ **The Update button cannot fix this** — the updater is the broken
> component. Please download the ZIP below manually, this one time.

---

## Writing the rest of the note

Write for the person who reported it, not for the compiler.

- **Lead with the symptom the user saw**, in their words. They recognise
  "Print button did nothing", not "TDZ ReferenceError in buildPDF".
- **Credit the reporter** by @handle. It is why people report at all.
- **Say which buttons/screens are affected.** A user cannot map
  `start-windows.ps1` to "Open App" — do it for them.
- Keep the technical root cause, but put it **below** the user-facing
  part, not above it.

---

## Publish steps

```bash
# 1. Bump the version
#    package.json "version" is the single source of truth.

# 2. Write CHANGELOG.md — including the How to update block above.

# 3. Build (release:zip empties release-build/, so it goes first)
npm run release:zip
npm run release:linux      # .deb, AppImage, docker-compose.yml + local image
npm run test:linux         # installs and runs each one in clean containers

# 4. Publish ONE ZIP, under the fixed name (from v1.10.76: two identical
#    ZIPs on a release confused people). The README's Download button links
#    to releases/latest/download/V-Bill.zip, which only resolves if
#    the latest release has a file of exactly that name. The in-app and
#    launcher updaters take the first *.zip, so the name does not matter to
#    them. See ERR-003: one tagged release per version.
cp "release-build/V-Bill-v<NEW>.zip" "release-build/V-Bill.zip"
gh release create v<NEW> "release-build/V-Bill.zip" \
  "release-build/v-bill_<NEW>_amd64.deb" \
  "release-build/V-Bill-Linux-x86_64.AppImage" \
  --target main --title "v<NEW> — <short user-facing summary>" \
  --notes-file <notes>
curl -sIL -o /dev/null -w "%{http_code}\n" \
  https://github.com/kish10n/Bills/releases/latest/download/V-Bill.zip

# 4b. The Windows Setup (docs/WINDOWS_SETUP.md) is built by the Windows Setup
#     workflow that publishing the release starts, and attached to that
#     release as V-Bill-Windows-Setup.exe. It takes about 30-40 minutes.
#     If the workflow fails, build and upload it by hand:
# npm run release:exe
# gh release upload v<NEW> "release-build/V-Bill-Windows-Setup.exe"

# 5. Verify what the in-app updater will actually see
gh api repos/kish10n/Bills/releases/latest \
  --jq '{tag: .tag_name, assets: [.assets[].name]}'
```

### Push, release, and Windows Setup

1. Commit and push to `main`. This runs CI (lint, unit tests, build, design rules). It does not publish an update.
2. Build the release ZIP with `npm run release:zip`, so `release-build/V-Bill.zip` exists.
3. Publish the GitHub Release with tag `v<NEW>` and `V-Bill.zip` attached:
   - In the browser: **Releases** -> **Draft a new release** -> tag `v<NEW>` -> target `main` -> attach `V-Bill.zip` -> **Publish release**.
   - With GitHub CLI, if installed:
     ```bash
     gh release create v<NEW> release-build/V-Bill.zip \
       --target main --title "v<NEW> - <short summary>" --notes-file <notes>
     ```
   Do not push a bare tag first. A tag push does not start the Windows Setup workflow. Publishing the release creates the tag and starts it.
4. Publishing also starts the **Windows Setup** workflow, which builds and attaches `V-Bill-Windows-Setup.exe` to the release in about 30-40 minutes. If it fails, follow the manual upload fallback in step 4b above.
5. When the workflow finishes, verify the latest release has both `V-Bill.zip` and `V-Bill-Windows-Setup.exe`. Until the Setup is attached, a Setup-installed copy pressing **Update Now** says the new Setup is not on GitHub yet.

The tag and the asset filenames must all match the new version. The
updater shows the user `tag_name`, so a mismatch means every user is told
the wrong version number.

---

## Before you publish

- [ ] `package.json` version bumped
- [ ] `CHANGELOG.md` entry written, **with** the How to update block
- [ ] Update src/utils/screenNews.js for the screens this release changes
- [ ] GitHub Release body has the **same** How to update block
- [ ] Reporter credited by @handle
- [ ] Affected buttons/screens named in plain language
- [ ] If the updater itself was broken — the ⚠️ manual-download warning is
      at the top
- [ ] `npm run release:zip` succeeded. It runs `npm run lint` (0 errors) and
      the unit tests first, and stops if either fails. It also refuses to hand you a ZIP
      unless that ZIP **extracts, installs, boots and passes the full smoke
      suite** (see `scripts/verify-release.mjs`). A failing build deletes
      the ZIP rather than leaving something shippable lying about.
      It also runs the ASCII guard (ERR-001), the server import-graph
      check (ERR-009), and refuses a ZIP with `\` paths or CRLF shell
      scripts (ERR-014).
- [ ] If `update-unix.sh`, the ZIP layout or any Unix launcher changed:
      `npm run test:update-unix` passes. It runs the Linux / NAS updater in
      real Alpine and Debian containers (needs Docker, ERR-014).
- [ ] `releases/latest` verified to return the new tag **and** new asset
- [ ] Both `V-Bill.zip` and `V-Bill-Windows-Setup.exe` are attached (the Windows Setup workflow takes 30-40 minutes), and the README Download button returns 200
- [ ] Reply posted to whoever reported it
