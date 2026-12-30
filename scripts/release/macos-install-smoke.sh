#!/usr/bin/env bash
# End-to-end installer smoke on an ephemeral GitHub Mac. Only the download
# transport is replaced. Installer, ditto, codesign and both executables are real.
set -euo pipefail
[[ "${RUNNER_ENVIRONMENT:-}/${RUNNER_OS:-}" == github-hosted/macOS && "$(uname -s)" == Darwin ]] || {
  echo "This install smoke requires a disposable GitHub-hosted macOS runner." >&2
  exit 1
}
source scripts/release/assets.sh
arch=$(go env GOHOSTARCH)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/bin" "$stage/assets" "$stage/home" "$stage/broken"
export HOME="$stage/home" PATH="$stage/bin:$stage/home/.local/bin:$PATH"
unset XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME XDG_STATE_HOME
export SMOKE_ASSETS="$stage/assets" SMOKE_TAG="v$version"
cli="zero_${version}_darwin_${arch}.tar.gz"
package="zero-app_${version}_darwin_${arch}.zip"
cp "$out/$cli" "$out/$package" "$out/checksums.txt" "$SMOKE_ASSETS/"
cat > "$stage/bin/curl" <<'SH'
#!/bin/sh
set -eu
dest=
while [ "$#" -gt 1 ]; do
  case "$1" in -o) dest=$2; shift ;; esac
  shift
done
case "$1" in
  https://github.com/flexdinesh/zero/releases/latest)
    printf 'https://github.com/flexdinesh/zero/releases/tag/%s' "$SMOKE_TAG" ;;
  "https://github.com/flexdinesh/zero/releases/download/$SMOKE_TAG/"*)
    cp "$SMOKE_ASSETS/${1##*/}" "$dest" ;;
  *) echo "Unexpected download: $1" >&2; exit 1 ;;
esac
SH
chmod 755 "$stage/bin/curl"

app=/Applications/Zero.app
if [[ ! -w /Applications ]]; then app="$HOME/Applications/Zero.app"; fi
[[ ! -e "$app" ]] || { echo "Pre-existing app at $app" >&2; exit 1; }
sh scripts/install.sh
/usr/bin/codesign --verify --strict "$app"
commit=$(git rev-parse --short=12 HEAD)
date=$(git show -s --format=%cI HEAD)
binary="$HOME/.local/bin/zero"
"$app/Contents/MacOS/Zero" --version | grep -Fx "zero-app $version $commit"
"$app/Contents/Resources/bin/zero" --version | grep -Fx "zero $version $commit $date"
"$binary" --version | grep -Fx "zero $version $commit $date"

record="$HOME/Library/Application Support/zero/install.tsv"
cp "$record" "$stage/original-record"
stat -f '%i' "$app" "$binary" "$record" > "$stage/inodes"
# Signing the outer bundle requires signed nested executables (Apple TN2206).
# Add one unsigned Mach-O to the original release ZIP as the only change.
helper=Zero.app/Contents/MacOS/unsigned-helper
mkdir -p "$stage/broken/Zero.app/Contents/MacOS"
cp "$app/Contents/MacOS/Zero" "$stage/broken/$helper"
/usr/bin/codesign --remove-signature "$stage/broken/$helper"
(cd "$stage/broken" && zip -q "$SMOKE_ASSETS/$package" "$helper")
(cd "$SMOKE_ASSETS" && shasum -a 256 "$cli" "$package" > checksums.txt)
if sh scripts/install.sh > "$stage/upgrade.log" 2>&1; then
  cat "$stage/upgrade.log" >&2
  echo "Invalid staged bundle replaced a working installation" >&2
  exit 1
fi
cat "$stage/upgrade.log"
grep -F 'could not sign' "$stage/upgrade.log"
stat -f '%i' "$app" "$binary" "$record" | diff -u "$stage/inodes" -
cmp "$record" "$stage/original-record"
/usr/bin/codesign --verify --strict "$app"
sh scripts/uninstall.sh
[[ ! -e "$app" && ! -e "$binary" ]]
