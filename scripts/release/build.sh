#!/usr/bin/env bash
# Build committed HEAD in a private checkout so local edits, ignored frontend
# outputs and development stamps cannot leak into the stable release.
set -euo pipefail
source scripts/release/assets.sh

if [[ -e "$out/checksums.txt" ]]; then
  echo "Checking existing release assets in $out"
  exec bash scripts/release/verify.sh
fi
commit=$(git rev-parse HEAD)
date=$(git show -s --format=%cI "$commit")
mkdir -p "$(dirname "$out")"
stage=$(mktemp -d "$(dirname "$out")/.zero-release.XXXXXX")
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/assets"
git clone --quiet --shared --no-checkout . "$stage/src"
git -C "$stage/src" checkout --quiet --detach "$commit"
# Tools reached through mise shims now see the same committed configuration
# in the private checkout. Scope trust to this build process.
export MISE_TRUSTED_CONFIG_PATHS="$stage/src"
cd "$stage/src"
short=$(git rev-parse --short=12 HEAD)

pnpm install --frozen-lockfile
pnpm build:web
go run ./tools/notices

module=github.com/flexdinesh/zero/internal/version
for os in linux darwin; do
  for arch in amd64 arm64; do
    name="zero_${version}_${os}_${arch}"
    mkdir "$stage/$name"
    CGO_ENABLED=0 GOOS="$os" GOARCH="$arch" go build -trimpath \
      -ldflags="-s -w -X $module.Version=$version -X $module.Commit=$short -X $module.Date=$date" \
      -o "$stage/$name/zero" ./apps/zero
    # On a Mac mygo signs unsigned nested executables when packaging the
    # bundle. Supply the same signed CLI to both archives.
    if [[ "$os" == darwin && "$(uname -s)" == Darwin ]] && ! /usr/bin/codesign --verify "$stage/$name/zero" 2>/dev/null; then
      /usr/bin/codesign --force --sign - "$stage/$name/zero"
    fi
    cp README.md LICENSE "$stage/$name/"
    gzip -dc apps/zero/internal/notices/embedded/THIRD_PARTY_NOTICES.txt.gz > "$stage/$name/THIRD_PARTY_NOTICES.txt"
    tar -czf "$stage/assets/$name.tar.gz" -C "$stage" "$name"
    rm -r "${stage:?}/$name"
  done
  ZERO_BUILD_CHANNEL=stable GOTOOLCHAIN=go1.27.5 apps/desktop/scripts/package.sh "$os" "$version" "$stage/assets" "$stage/assets"
done
checksums "$stage/assets" > "$stage/assets/checksums.txt"

# rename(2) makes the whole set visible at once. An existing completed set
# stays intact, including when two builders finish at the same time.
python3 - "$stage/assets" "$out" <<'PY'
import os, sys
try:
    os.rename(sys.argv[1], sys.argv[2])
except OSError as error:
    sys.exit(f"Could not publish the build to {sys.argv[2]}: {error}. Choose an empty ZERO_RELEASE_OUT.")
PY
echo "Release assets: $out"
