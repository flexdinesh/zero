#!/bin/sh
# Packages the desktop app (decisions 0094, 0095) for one OS, per
# architecture, bundling the zero binary, license, and third-party notices of
# the matching CLI archive.
#
#   apps/desktop/scripts/package.sh linux|darwin VERSION ARCHIVES OUT [ARCHES]
#
# ARCHES is a space-separated list, amd64 and arm64 by default.
# Stable (default) takes zero_<VERSION>_<os>_<arch>.tar.gz and writes
# zero-app_<VERSION>_<os>_<arch>.tar.gz (Linux) or .zip (macOS).
# ZERO_BUILD_CHANNEL=dev uses the zero-dev and zero-dev-app prefixes.
# Run from the repository root with Go 1.27, jq, and zip (for macOS bundles).
set -eu

os="$1"
version="$2"
archives="$(cd "$3" && pwd)"
mkdir -p "$4"
out="$(cd "$4" && pwd)"
arches="${5:-amd64 arm64}"
commit="$(git rev-parse --short=12 HEAD)"

case "$os" in
  linux | darwin) ;;
  *) echo "unsupported desktop OS: $os" >&2; exit 2 ;;
esac

# mygo reads its config and resources from the module directory. Stage that
# module with its sibling Go dependency so concurrent builds are independent.
export GOWORK=off
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
project="$stage/desktop"
mkdir -p "$project/resources/bin"
ln -s "$PWD/apps/zero" "$stage/zero"
cp -R apps/desktop/*.go apps/desktop/go.mod apps/desktop/go.sum apps/desktop/internal "$project/"

channel="${ZERO_BUILD_CHANNEL:-stable}"
case "$channel" in
  stable) cli=zero; icon=icon; icons=icons ;;
  dev) cli=zero-dev; icon="icon-dev"; icons="icons-dev" ;;
  *) echo "unsupported build channel: $channel" >&2; exit 2 ;;
esac
cp "apps/desktop/resources/$icon.png" "$project/resources/icon.png"
if [ "$os" = linux ]; then
  # The install script adds these to the icon theme (decision 0225).
  cp -R "apps/desktop/resources/$icons" "$project/resources/icons"
else
  cp "apps/desktop/resources/$icon.icns" "$project/resources/icon.icns"
fi
jq --arg version "$version" --arg channel "$channel" '
  .version = $version |
  if $channel == "dev" then
    .name = "Zero Dev" | .slug = "zero-dev-app" |
    .identifier += ".dev" | .urlSchemes = ["zero-dev"] |
    .linux.comment = "Browse local files with Zero Dev"
  else . end
' apps/desktop/mygo.json >"$project/mygo.json"
slug="$(jq -r .slug "$project/mygo.json")"
bundle="$(jq -r .name "$project/mygo.json").app"

MYGO_LDFLAGS="-X main.version=$version -X main.commit=$commit"
if [ "$channel" = dev ]; then
  MYGO_LDFLAGS="$MYGO_LDFLAGS -X github.com/flexdinesh/zero/pkg/buildidentity.Channel=dev -X main.experimentalBuild=1"
fi
export MYGO_LDFLAGS

for arch in $arches; do
  name="${cli}_${version}_${os}_${arch}"
  tar -xzOf "$archives/$name.tar.gz" "$name/zero" >"$project/resources/bin/zero"
  chmod 755 "$project/resources/bin/zero"
  # Resources sit beside the Linux executable and in the bundle's Resources.
  for file in LICENSE THIRD_PARTY_NOTICES.txt; do
    tar -xzOf "$archives/$name.tar.gz" "$name/$file" >"$project/resources/$file"
  done
  go -C "$project" tool mygo build -platform "$os/$arch" -skip-dmg
  build="$project/build/$os-$arch"
  package="${slug}_${version}_${os}_${arch}"
  if [ "$os" = linux ]; then
    mv "$build/$slug-$version-linux-$arch.tar.gz" "$out/$package.tar.gz"
  else
    # mygo ad-hoc signs the bundle on macOS and leaves it unsigned on Linux.
    (cd "$build" && zip -qr "$stage/$package.zip" "$bundle")
    mv "$stage/$package.zip" "$out/$package.zip"
  fi
done
