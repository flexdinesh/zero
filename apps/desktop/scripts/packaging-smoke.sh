#!/bin/sh
# Run inside a Linux test container from the repo root. Arguments: release
# version, release asset directory (including checksums.txt), and dev asset
# directory built by dist with ZERO_DIST_VERSION=0.0.0-dev.smoke.
# Uses the real installers, archives, xdg-mime and daemons. The local git
# origin and release download fixture supply those archives without egress.
set -eu
version=${1:?release version required}
repo=$(pwd)
release=$(cd "${2:?release directory required}" && pwd)
dev_assets=$(cd "${3:?dev directory required}" && pwd)
export version release dev_assets

work=$(mktemp -d /tmp/zero-install.XXXXXX)
cd "$work"
export HOME="$work/home" XDG_CONFIG_HOME="$work/config" XDG_DATA_HOME="$work/data"
export XDG_RUNTIME_DIR="$work/run" XDG_CACHE_HOME="$work/cache" XDG_STATE_HOME="$work/state"
export GIT_CONFIG_GLOBAL="$work/gitconfig" DOCKER_HOST="unix://$work/no-docker"
unset ZERO_DESKTOP_SOCKET ZERO_DESKTOP_ROOTS_FILE SSH_CONNECTION SSH_CLIENT SSH_TTY
bin="$HOME/.local/bin"
mkdir -p "$bin" "$work/download" "$work/zero" "$work/zero-dev"
mkdir -m 700 "$XDG_RUNTIME_DIR"
export PATH="$bin:$PATH"
cleanup() {
  for name in zero zero-dev; do
    if [ -x "$bin/$name" ]; then "$bin/$name" daemon stop >/dev/null 2>&1 || true; fi
  done
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
fail() { echo "Packaging smoke: $*" >&2; exit 1; }

# Provide exactly the release redirects and downloads install.sh consumes.
cat >"$work/download/curl" <<'EOF'
#!/bin/sh
set -eu
dst=
while [ "$#" -gt 1 ]; do
  if [ "$1" = -o ]; then shift; dst=$1; fi
  shift
done
repo=https://github.com/flexdinesh/zero/releases
case "$1" in
  "$repo/latest") printf '%s/tag/v%s\n' "$repo" "$version" ;;
  "$repo/download/v$version/"*) cp "$release/${1##*/}" "$dst" ;;
  *) echo "Unexpected release URL: $1" >&2; exit 1 ;;
esac
EOF
chmod +x "$work/download/curl"
stable_install() { PATH="$work/download:$PATH" sh "$repo/scripts/install.sh"; }

# The installer clones the requested ref and asks its mise task for assets.
# Use the exact dev archives produced by dist, including their embedded CLIs.
git init -q -b smoke "$work/origin"
cat >"$work/origin/mise.toml" <<'EOF'
[tasks.dist]
run = 'mkdir -p "$ZERO_DIST_OUT" && cp "$dev_assets"/zero-dev*_"$ZERO_DIST_VERSION"_linux_*.tar.gz "$ZERO_DIST_OUT/"'
EOF
git -C "$work/origin" add mise.toml
git -C "$work/origin" -c user.name=Smoke -c user.email=smoke@example.invalid commit -qm smoke
git config --global "url.file://$work/origin.insteadOf" https://github.com/flexdinesh/zero.git
dev_install() { sh "$repo/scripts/install-dev.sh" --ref smoke; }

apps="$XDG_DATA_HOME/applications"
theme="$XDG_DATA_HOME/icons/hicolor"
icons="$theme/512x512/apps"
check_install() {
  name=$1 title=$2 icon=$3 expected=$4
  app="$XDG_DATA_HOME/$name-app/app"
  entry="$apps/$name-app.desktop"
  test -x "$app/$name-app"
  "$bin/$name" --version | grep -F "$name $expected "
  "$app/$name-app" --version | grep -F "$name-app $expected"
  cmp "$bin/$name" "$app/bin/zero"
  cmp "$repo/apps/desktop/resources/$icon.png" "$icons/$name-app.png"
  for source in "$repo/apps/desktop/resources/icons${icon#icon}"/*.png; do
    size="$(basename "$source" .png)"
    cmp "$source" "$theme/${size}x$size/apps/$name-app.png"
  done
  grep -Fxq "Name=$title" "$entry"
  grep -Fxq "Exec=$app/$name-app %U" "$entry"
  grep -Fxq "Icon=$name-app" "$entry"
  grep -Fxq "MimeType=x-scheme-handler/$name;" "$entry"
  [ "$(xdg-mime query default "x-scheme-handler/$name")" = "$name-app.desktop" ] ||
    fail "wrong installed handler for $name"
  test -s "$XDG_CONFIG_HOME/$name/install.tsv"
}
check_removed() {
  for path in "$bin/$1" "$apps/$1-app.desktop" "$theme"/*/apps/"$1-app.png" \
      "$XDG_DATA_HOME/$1-app/app" "$XDG_CONFIG_HOME/$1/install.tsv"; do
    [ ! -e "$path" ] || fail "uninstall left $path"
  done
}
open_project() {
  # --no-open exercises CLI handler discovery and returns the link without
  # opening a window. Bound the call in case it falls back to browser mode.
  link=$(DISPLAY=${DISPLAY:-:99} timeout 15 "$bin/$1" --no-open "$work/$1")
  case "$link" in "$1://local/?project="*) ;; *) fail "unexpected link: $link" ;; esac
}
check_daemon() {
  "$bin/$1" daemon status --json | jq -er --arg version "$2" \
    --arg root "$work/$1" --arg socket "$XDG_RUNTIME_DIR/$1/daemon.sock" \
    'select(.version == $version and .roots == [$root] and .socket == $socket) | .pid'
}

stable_install
open_project zero
stable_pid=$(check_daemon zero "$version")
dev_install
dev_version=0.0.0-dev.smoke
check_install zero Zero icon "$version"
check_install zero-dev "Zero Dev" icon-dev "$dev_version"
cmp -s "$icons/zero-app.png" "$icons/zero-dev-app.png" && fail "launcher icons are identical"
"$bin/zero-dev" update --check | grep -F 'install-dev.sh'
open_project zero-dev
dev_pid=$(check_daemon zero-dev "$dev_version")
[ "$dev_pid" != "$stable_pid" ] || fail "shared daemon"

# Each installer update stops only its daemon. Check the other process and
# its actual saved root, then restart the updated daemon and read its data.
dev_install
if "$bin/zero-dev" daemon status; then fail "dev update left its daemon running"; fi
[ "$(check_daemon zero "$version")" = "$stable_pid" ] || fail "dev update restarted stable"
"$bin/zero-dev" daemon ensure
dev_pid=$(check_daemon zero-dev "$dev_version")
stable_install
if "$bin/zero" daemon status; then fail "stable update left its daemon running"; fi
[ "$(check_daemon zero-dev "$dev_version")" = "$dev_pid" ] || fail "stable update restarted dev"

sh "$repo/scripts/uninstall.sh"
check_removed zero
check_install zero-dev "Zero Dev" icon-dev "$dev_version"
open_project zero-dev
[ "$(check_daemon zero-dev "$dev_version")" = "$dev_pid" ] || fail "stable uninstall restarted dev"
stable_install
"$bin/zero" daemon ensure
stable_pid=$(check_daemon zero "$version")
"$bin/zero-dev" daemon stop
sh "$repo/scripts/uninstall.sh" --dev
check_removed zero-dev
check_install zero Zero icon "$version"
open_project zero
[ "$(check_daemon zero "$version")" = "$stable_pid" ] || fail "dev uninstall restarted stable"
echo "Stable and dev Linux packaging smoke passed."
