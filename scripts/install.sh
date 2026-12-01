#!/bin/sh
set -eu
base='__RELEASE_URL__'
case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) echo 'Download the Windows executable from the release.' >&2; exit 1 ;; esac
case "$(uname -m)" in arm64|aarch64) arch=arm64 ;; x86_64|amd64) arch=x64 ;; *) echo 'Unsupported CPU architecture.' >&2; exit 1 ;; esac
artifact="nicer-$os-$arch"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL "$base/$artifact" -o "$tmp/$artifact"
curl -fsSL "$base/SHA256SUMS" -o "$tmp/SHA256SUMS"
(cd "$tmp" && awk -v name="./$artifact" '$2 == name {print; found=1} END {if (!found) exit 1}' SHA256SUMS > selected && {
  if command -v sha256sum >/dev/null; then sha256sum -c selected; else shasum -a 256 -c selected; fi
})
dest=${NICER_INSTALL_DIR:-"$HOME/.local/bin"}
mkdir -p "$dest"
install -m 0755 "$tmp/$artifact" "$dest/nicer"
echo "Installed $dest/nicer"
