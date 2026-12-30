#!/bin/sh
# Builds install assets for this machine from the checked-out commit, for
# scripts/install-dev.sh (decision 0134). mise runs it after the frontend and
# the third-party notices are built: `mise run dist` and `mise run dist:image`.
#
#   apps/zero/scripts/dist.sh assets   zero-dev_<V>_<os>_<arch>.tar.gz and the
#                                      desktop package (package.sh) in
#                                      ZERO_DIST_OUT
#   apps/zero/scripts/dist.sh image    the local zero-dev:<V> image for the
#                                      Docker server's architecture, which zero
#                                      attach uses for development builds
#
# ZERO_DIST_VERSION and ZERO_DIST_OUT are install-dev.sh's contract with
# every ref it builds. Runs from the repository root.
set -eu

version="${ZERO_DIST_VERSION:?set ZERO_DIST_VERSION}"
commit="$(git rev-parse --short=12 HEAD)"
date="$(git show -s --format=%cI HEAD)"
module="github.com/flexdinesh/zero/internal/version"

# build GOOS GOARCH OUT builds the stamped zero binary.
build() {
  CGO_ENABLED=0 GOOS="$1" GOARCH="$2" go build \
    -trimpath \
    -ldflags="-s -w -X ${module}.Version=${version} -X ${module}.Commit=${commit} -X ${module}.Date=${date} -X github.com/flexdinesh/zero/pkg/buildidentity.Channel=dev" \
    -o "$3" \
    ./apps/zero
}

# notices DIR writes the license and third-party notices (decision 0219).
notices() {
  cp LICENSE "$1/"
  gzip -dc apps/zero/internal/notices/embedded/THIRD_PARTY_NOTICES.txt.gz >"$1/THIRD_PARTY_NOTICES.txt"
}

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

case "${1:-}" in
  assets)
    mkdir -p "${ZERO_DIST_OUT:?set ZERO_DIST_OUT}"
    out="$(cd "$ZERO_DIST_OUT" && pwd)"
    os="$(go env GOHOSTOS)"
    arch="$(go env GOHOSTARCH)"
    name="zero-dev_${version}_${os}_${arch}"
    mkdir "$stage/$name"
    build "$os" "$arch" "$stage/$name/zero"
    cp README.md "$stage/$name/"
    notices "$stage/$name"
    tar -C "$stage" -czf "$out/$name.tar.gz" "$name"
    # apps/desktop needs Go 1.27; GOTOOLCHAIN fetches it, as build.yml does.
    # Development installs always show experimental features (decision 0184).
    ZERO_BUILD_CHANNEL=dev GOTOOLCHAIN=go1.27.5 apps/desktop/scripts/package.sh "$os" "$version" "$out" "$out" "$arch"
    ;;
  image)
    arch="$(docker version --format '{{.Server.Arch}}')"
    case "$arch" in
      amd64 | arm64) ;;
      *) echo "unsupported Docker architecture $arch: zero supports amd64 and arm64" >&2; exit 1 ;;
    esac
    build linux "$arch" "$stage/linux/$arch/zero"
    notices "$stage/linux/$arch"
    # apps/zero/Dockerfile copies from <TARGETPLATFORM>/; the build arg covers
    # builders that do not set it.
    docker build \
      --platform "linux/$arch" \
      --build-arg "TARGETPLATFORM=linux/$arch" \
      --label "org.opencontainers.image.version=$version" \
      --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" \
      --file apps/zero/Dockerfile \
      --tag "zero-dev:$version" \
      "$stage"
    ;;
  *)
    echo "usage: apps/zero/scripts/dist.sh assets|image" >&2
    exit 2
    ;;
esac
