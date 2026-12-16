# winget: `winget install Codegravy Infotech.VBill`

Windows users can install (and later upgrade) the app from Microsoft's free
package list, winget, with one command:

```
winget install Codegravy Infotech.VBill
winget upgrade Codegravy Infotech.VBill
```

## Each release

After the GitHub release is published (the Setup must be attached):

```
npm run release:winget            # writes release-build/winget/manifests/.../<version>/
winget validate --manifest release-build\winget\manifests\d\Codegravy Infotech\VBill\<version>
```

Then submit the three files as a pull request to
[microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) under
`manifests/d/Codegravy Infotech/VBill/<version>/` (from the kish10n/Bills fork),
**only with the maintainer's go-ahead**: it publishes the package. Microsoft's
checks run on the pull request; it usually merges within a few days.

The first pull request asks the account to accept Microsoft's contributor
agreement once (a comment on the pull request). That is the maintainer's to do.

## What is in the manifest

- The Windows Setup (`V-Bill-Windows-Setup.exe`, Inno Setup, per-user,
  no administrator rights: `Scope: user`), x64, Windows 10 or newer.
- Its SHA-256 is the one GitHub shows next to the file (the same one the app's
  own updater checks).
- `ProductCode: VBill_is1` is the Setup's uninstall entry, so winget
  sees an app installed from the Setup as this package (and can upgrade it).
- Silent installs use Inno Setup's switches; the app's own Update Now keeps
  working the same way.

Never `winget install --manifest` on the maintainer's PC to test it: that would
install over their real copy. Use a test PC or Windows Sandbox.
