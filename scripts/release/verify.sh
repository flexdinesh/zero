#!/usr/bin/env bash
# Inspect all packages. Run only the executables for the host OS and CPU.
set -euo pipefail
source scripts/release/assets.sh
export LC_ALL=C
commit=$(git rev-parse --short=12 HEAD)
date=$(git show -s --format=%cI HEAD)
host_os=$(go env GOHOSTOS)
host_arch=$(go env GOHOSTARCH)
stage=$(mktemp -d)
server=
cleanup() {
  if [[ -n "$server" ]]; then kill "$server" 2>/dev/null || true; wait "$server" || true; fi
  rm -rf "$stage"
}
trap cleanup EXIT
fail() { echo "$*" >&2; exit 1; }

# Check the exact file set before reading the manifest. Include hidden files.
(
  cd "$out"
  shopt -s dotglob nullglob
  files=(*)
  printf '%s\n' "${files[@]}" | sort > "$stage/actual"
  printf '%s\n' "${archives[@]}" checksums.txt | sort > "$stage/expected"
  diff -u "$stage/expected" "$stage/actual" || fail "Unexpected set of release assets"
  for file in "${files[@]}"; do
    [[ -f "$file" && ! -L "$file" ]] || fail "Expected regular file: $file"
  done
)
checksums "$out" > "$stage/checksums"
sort "$stage/checksums" > "$stage/expected"
sort "$out/checksums.txt" > "$stage/actual"
diff -u "$stage/expected" "$stage/actual" || fail "Release checksum manifest does not match archives"

check_executable() {
  [[ -f "$1" && -x "$1" ]] || fail "Missing executable: $1"
  go version -m "$1" > "$stage/build-info"
  for setting in "GOOS=$os" "GOARCH=$arch"; do
    grep -Fxq $'\tbuild\t'"$setting" "$stage/build-info" || fail "$1 lacks $setting"
  done
}

# check_notices DIR WHAT checks the license and third-party notices in DIR.
# The names stand for the CLI's Go modules, the desktop app's, the web app's
# packages, its fonts, and copied work: each comes from its own source.
check_notices() {
  cmp "$1/LICENSE" LICENSE || fail "Missing or different LICENSE: $2"
  [[ -s "$1/THIRD_PARTY_NOTICES.txt" ]] || fail "Missing THIRD_PARTY_NOTICES.txt: $2"
  local name
  for name in 'Go standard library and runtime' github.com/go-git/go-git/v5 github.com/egoist/mygo react @fontsource-variable/inter px0 jsdiff; do
    grep -Eq "^- $name( |:)" "$1/THIRD_PARTY_NOTICES.txt" || fail "THIRD_PARTY_NOTICES.txt lacks $name: $2"
  done
}

for os in linux darwin; do
  for arch in amd64 arm64; do
    echo "Checking $os/$arch"
    name="zero_${version}_${os}_${arch}"
    dir="$stage/$os-$arch"
    mkdir "$dir"
    tar -xzf "$out/$name.tar.gz" -C "$dir"
    cli="$dir/$name/zero"
    [[ -s "$dir/$name/README.md" ]] || fail "Missing CLI documentation: $name"
    check_notices "$dir/$name" "$name.tar.gz"
    if [[ "$os" == linux ]]; then
      tar -xzf "$out/zero-app_${version}_linux_${arch}.tar.gz" -C "$dir"
      desktop="$dir/zero-app"
      bundled="$dir/bin/zero"
      resources="$dir"
      grep -Eq '^MimeType=(.*;)?x-scheme-handler/zero(;|$)' "$dir/zero-app.desktop" || fail "Missing zero URL handler"
      [[ -s "$dir/zero-app.png" ]] || fail "Missing Linux icon"
      for size in 16 24 32 48 64 128 256; do
        [[ -s "$dir/icons/$size.png" ]] || fail "Missing ${size}px Linux icon"
      done
    else
      archive="$out/zero-app_${version}_darwin_${arch}.zip"
      unzip -q "$archive" -d "$dir"
      app="$dir/Zero.app"
      desktop="$app/Contents/MacOS/Zero"
      resources="$app/Contents/Resources"
      bundled="$resources/bin/zero"
      python3 - "$app/Contents" "$version" <<'PY'
import pathlib, plistlib, sys
contents = pathlib.Path(sys.argv[1])
with (contents / "Info.plist").open("rb") as file:
    info = plistlib.load(file)
if (info["CFBundleExecutable"] != "Zero"
    or info["CFBundleIdentifier"] != "io.github.flexdinesh.zero.desktop"
    or info["CFBundleShortVersionString"] != sys.argv[2]
    or not any("zero" in entry["CFBundleURLSchemes"] for entry in info["CFBundleURLTypes"])
    or not (contents / "Resources" / info["CFBundleIconFile"]).is_file()):
    sys.exit("Invalid stable Zero.app metadata")
PY
    fi
    check_notices "$resources" "zero-app_${version}_${os}_${arch}"
    cmp "$dir/$name/THIRD_PARTY_NOTICES.txt" "$resources/THIRD_PARTY_NOTICES.txt"
    check_executable "$cli"
    check_executable "$desktop"
    [[ -x "$bundled" ]] || fail "Missing bundled executable: $bundled"
    cmp "$cli" "$bundled"
    if [[ "$os/$arch" == "$host_os/$host_arch" ]]; then
      if [[ "$os" == darwin ]]; then
        # Exercise the installer's signing policy on the unpacked archive.
        # Only load its named function blocks; never run the installer here.
        sed -n '/^# shared:base:begin$/,/^# shared:base:end$/p; /^# shared:mac-sign:begin$/,/^# shared:mac-sign:end$/p' scripts/install.sh > "$stage/sign.sh"
        # shellcheck disable=SC2016 # evaluated by the staged shell
        printf '\nsign_staged_app "$1"\n' >> "$stage/sign.sh"
        sh "$stage/sign.sh" "$app"
        /usr/bin/codesign --verify --strict "$app"
      fi
      "$desktop" --version | grep -Fx "zero-app $version $commit"
      "$bundled" --version | grep -Fx "zero $version $commit $date"
      "$cli" --version | grep -Fx "zero $version $commit $date"
      { cat LICENSE; echo; cat "$dir/$name/THIRD_PARTY_NOTICES.txt"; } > "$stage/licenses"
      "$cli" licenses | cmp - "$stage/licenses" || fail "zero licenses differs from the packaged notices"
      # Use a private HOME and the OS-assigned port printed by this binary.
      mkdir "$stage/home" "$stage/www"
      env -u XDG_CACHE_HOME -u XDG_CONFIG_HOME -u XDG_DATA_HOME -u XDG_STATE_HOME \
        HOME="$stage/home" "$cli" browser "$stage/www" --host 127.0.0.1 --port 0 --no-open > "$stage/server.log" 2>&1 &
      server=$!
      url=
      for ((attempt=0; attempt<50; attempt++)); do
        url=$(sed -n 's|^  web: *\(http://127\.0\.0\.1:[0-9][0-9]*\)/.*|\1/|p' "$stage/server.log")
        [[ -z "$url" ]] || break
        kill -0 "$server" 2>/dev/null || break
        sleep 0.2
      done
      [[ -n "$url" ]] || { cat "$stage/server.log" >&2; fail "Packaged CLI did not start"; }
      curl -fsS --max-time 10 "$url" -o "$stage/index.html"
      grep -Fq '<div id="root"' "$stage/index.html" || fail "Missing embedded UI"
      kill "$server"
      wait "$server" || true
      server=
    fi
    rm -r "$dir"
  done
done
echo "Verified $out"
