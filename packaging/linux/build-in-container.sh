#!/bin/sh
# V-Bill - builds the .deb and the AppImage. Runs INSIDE a
# debian:bookworm-slim container started by scripts/build-linux.mjs:
#   /work/app             the staged app (server.js, dist, node_modules ...)
#   /work/node.tar.gz     Node.js linux-x64 (SHA256 checked by build-linux.mjs)
#   /work/appimagetool    appimagetool + /work/runtime-x86_64 (checked too)
#   /work/packaging       the packaging/ folder
# Writes /work/out/. Arguments: deb and/or appimage. Env: VERSION.
set -eu
V=${VERSION:?}
P=/work/packaging/linux
A=/build/app
rm -rf /build && mkdir -p /build /work/out

# --- The program tree: what goes to /opt/v-bill ---
cp -r /work/app "$A"
tar -xzf /work/node.tar.gz -C /build
mkdir -p "$A/node/bin" "$A/linux"
cp /build/node-v*-linux-x64/bin/node "$A/node/bin/node"
cp /build/node-v*-linux-x64/LICENSE "$A/node/LICENSE"
# v1.10.86 - Node.js 26 needs libatomic.so.1, which minimal Debian / Ubuntu
# systems (and this image) lack: it ships next to node, and the launcher points
# node at it (LD_LIBRARY_PATH). GCC runtime library, redistributable.
apt-get update -qq >/dev/null
apt-get install -y -qq --no-install-recommends libatomic1 >/dev/null
mkdir -p "$A/node/lib"
cp -L /usr/lib/x86_64-linux-gnu/libatomic.so.1 "$A/node/lib/libatomic.so.1"
apt-get remove -y -qq libatomic1 >/dev/null
cp "$P/v-bill" "$A/v-bill"
cp "$P/old-installs.mjs" "$A/linux/old-installs.mjs"
# Files from Windows carry no Unix modes: set them all.
find "$A" -type d -exec chmod 755 {} +
find "$A" -type f -exec chmod 644 {} +
chmod 755 "$A/node/bin/node" "$A/v-bill" "$A"/*.sh
# Runs with only the bundled library (libatomic1 was removed above).
LD_LIBRARY_PATH="$A/node/lib" "$A/node/bin/node" -e 'process.exit(process.versions.node.startsWith("26.") ? 0 : 1)'
# A program file with Windows line endings fails on Linux.
if grep -rlI "$(printf '\r')" "$A/v-bill" "$A/linux" "$A"/*.sh; then echo 'CRLF line endings found' >&2; exit 1; fi

build_deb() {
  R=/build/deb
  O=/work/out/v-bill_${V}_amd64.deb
  rm -rf "$R"
  mkdir -p "$R/DEBIAN" "$R/opt" "$R/usr/bin" "$R/usr/share/applications" "$R/usr/share/doc/v-bill" \
    "$R/usr/share/icons/hicolor/512x512/apps" "$R/usr/share/icons/hicolor/192x192/apps"
  cp -a "$A" "$R/opt/v-bill"
  echo deb > "$R/opt/v-bill/install-kind.txt"
  ln -s /opt/v-bill/v-bill "$R/usr/bin/v-bill"
  install -m 644 "$P/v-bill.desktop" "$R/usr/share/applications/com.codegravy.v-bill.desktop"
  install -m 644 "$A/dist/icons/icon-512.png" "$R/usr/share/icons/hicolor/512x512/apps/v-bill.png"
  install -m 644 "$A/dist/icons/icon-192.png" "$R/usr/share/icons/hicolor/192x192/apps/v-bill.png"
  install -m 644 "$A/LICENSE" "$R/usr/share/doc/v-bill/copyright"
  # No maintainer scripts: installing and removing touch no one's home
  # folder, start nothing and ask nothing. dpkg's own triggers refresh the menu.
  cat > "$R/DEBIAN/control" <<EOF
Package: v-bill
Version: $V
Architecture: amd64
Maintainer: Codegravy Infotech <Contact@codegravy.com>
Installed-Size: $(du -sk "$R/opt" "$R/usr" | awk '{s += $1} END {print s}')
Section: misc
Priority: optional
Recommends: xdg-utils, zip
Homepage: https://github.com/kish10n/Bills
Description: GST billing and invoicing software for India
 GST tax invoices, credit notes, delivery challans, GSTR-1 / GSTR-3B
 exports, e-Way Bill and reports. Runs on this computer only (127.0.0.1)
 and keeps each user's books in ~/.local/share/v-bill-data.
 Removing the package never deletes the books.
EOF
  dpkg-deb --root-owner-group -Zxz --build "$R" "$O"
  dpkg-deb --info "$O" > /dev/null
  echo "built $O"
}

build_appimage() {
  D=/build/AppDir
  O=/work/out/V-Bill-Linux-x86_64.AppImage
  rm -rf "$D"
  cp -a "$A" "$D"
  echo appimage > "$D/install-kind.txt"
  ln -s v-bill "$D/AppRun"
  install -m 644 "$P/v-bill.desktop" "$D/v-bill.desktop"
  install -m 644 "$A/dist/icons/icon-512.png" "$D/v-bill.png"
  ln -s v-bill.png "$D/.DirIcon"
  install -m 755 /work/appimagetool /build/appimagetool
  # appimagetool refuses to start without the `file` command, which the slim
  # image lacks; ARCH is given, so it only needs one that answers.
  # ponytail: shim instead of apt-get install file (no extra download); use a
  # base image with `file` if appimagetool ever reads its output.
  if ! command -v file >/dev/null 2>&1; then
    mkdir -p /build/bin
    printf '#!/bin/sh\nfor f; do echo "$f: ELF 64-bit LSB executable, x86-64"; done\n' > /build/bin/file
    chmod 755 /build/bin/file
    PATH=/build/bin:$PATH
  fi
  (cd /build && ARCH=x86_64 ./appimagetool --appimage-extract-and-run --no-appstream \
    --runtime-file /work/runtime-x86_64 "$D" "$O")
  chmod 755 "$O"
  echo "built $O"
}

for t in "$@"; do
  case $t in
    deb) build_deb ;;
    appimage) build_appimage ;;
    *) echo "unknown target: $t" >&2; exit 2 ;;
  esac
done
