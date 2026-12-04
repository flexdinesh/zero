# Sourced by the release commands. Run from the repository root.
release_tag=${ZERO_RELEASE_VERSION:-}
if [[ -z "$release_tag" ]]; then
  release_tag=$(go run ./tools/release-version)
fi
version=${release_tag#v}
number='(0|[1-9][0-9]*)'
if [[ ! "$version" =~ ^${number}\.${number}\.${number}$ ]]; then
  echo "Invalid stable release version: $release_tag" >&2
  exit 1
fi
out=${ZERO_RELEASE_OUT:-.dev/release/v$version}
case "$out" in /*) ;; *) out="$PWD/$out" ;; esac

archives=()
for os in linux darwin; do
  extension=tar.gz
  if [[ "$os" == darwin ]]; then extension=zip; fi
  for arch in amd64 arm64; do
    archives+=("zero_${version}_${os}_${arch}.tar.gz" "zero-app_${version}_${os}_${arch}.${extension}")
  done
done

# Always hash the installer contract's filenames. Never use paths supplied
# by the checksum manifest to read the filesystem.
checksums() (
  cd "$1" || exit 1
  if command -v sha256sum >/dev/null; then
    sha256sum "${archives[@]}"
  else
    shasum -a 256 "${archives[@]}"
  fi
)
