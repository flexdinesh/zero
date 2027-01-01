#!/bin/sh
# Installs the zero CLI and the Zero desktop app from the latest release.
# Decisions 0073, 0101, and 0151.
#
#   curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install.sh | sh -s -- --cli-only
#
# zero goes on PATH in ~/.local/bin (or ~/bin when that is on PATH). Linux: the
# app goes to ~/.local/share/zero-app/app with a desktop entry for zero:// links
# and an icon. macOS: Zero.app in /Applications (or ~/Applications). An install
# of the app's former name, zero-desktop, is retired and its page state moved.
# --cli-only writes only the zero binary. Every download
# must match the release's checksums.txt before anything unpacks or installs.
# A running daemon is stopped after installing, so the next zero serves this
# version (decision 0136). Any branch or commit, built from source:
# scripts/install-dev.sh. Remove with scripts/uninstall.sh.



# shared:base:begin
set -eu

REPO="flexdinesh/zero"

if [ -t 1 ]; then
  BOLD="$(printf '\033[1m')"
  GREEN="$(printf '\033[32m')"
  YELLOW="$(printf '\033[33m')"
  RED="$(printf '\033[31m')"
  RESET="$(printf '\033[0m')"
else
  BOLD=""
  GREEN=""
  YELLOW=""
  RED=""
  RESET=""
fi

step() { printf ' %s>%s %s\n' "$YELLOW" "$RESET" "$1"; }
ok() { printf ' %s✓%s %s\n' "$GREEN" "$RESET" "$1"; }
warn() { printf ' %s!%s %s\n' "$YELLOW" "$RESET" "$1"; }
fail() {
  printf ' %s✗ %s%s\n' "$RED" "$1" "$RESET" >&2
  exit 1
}
note() { printf '     %s%s%s\n' "$BOLD" "$1" "$RESET"; }
has() { command -v "$1" >/dev/null 2>&1; }

[ -n "${HOME:-}" ] || fail "HOME is not set"

detect_platform() {
  case "$(uname -s)" in
    Linux) OS=linux ;;
    Darwin) OS=darwin ;;
    *) fail "unsupported OS $(uname -s): zero supports macOS and Linux" ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) ARCH=amd64 ;;
    aarch64 | arm64) ARCH=arm64 ;;
    *) fail "unsupported architecture $(uname -m): zero supports amd64 and arm64" ;;
  esac
}

# fetch URL OUT downloads URL to OUT.
fetch() {
  if has curl; then
    curl -fsSL --retry 2 --connect-timeout 10 -o "$2" "$1"
  elif has wget; then
    wget -q -O "$2" "$1"
  else
    fail "curl or wget is required"
  fi
}

TMP=""
cleanup() {
  if [ -n "$TMP" ]; then rm -rf "$TMP"; fi
}
make_tmp() {
  TMP="$(mktemp -d 2>/dev/null || mktemp -d -t zero)"
  trap cleanup EXIT
  trap 'exit 130' INT TERM
}
# shared:base:end

PROFILE=zero

# shared:desktop:begin
DESKTOP_DATA="${XDG_DATA_HOME:-}"
case "$DESKTOP_DATA" in
  /*) ;;
  *) DESKTOP_DATA="$HOME/.local/share" ;;
esac
DESKTOP_CONFIG="${XDG_CONFIG_HOME:-}"
case "$DESKTOP_CONFIG" in
  /*) ;;
  *) DESKTOP_CONFIG="$HOME/.config" ;;
esac
# The app has a directory of its own: WebKit keeps the page's localStorage
# beside the app, which lets updates and uninstall keep the user's state.
APP_NAME=Zero
if [ "$PROFILE" = zero-dev ]; then APP_NAME="Zero Dev"; fi
DESKTOP_SLUG="$PROFILE-app"
DESKTOP_HOME="$DESKTOP_DATA/$DESKTOP_SLUG/app"
DESKTOP_ID="$DESKTOP_SLUG.desktop"
DESKTOP_ICON="$DESKTOP_DATA/icons/hicolor/512x512/apps/$DESKTOP_SLUG.png"
# Smaller sizes have simpler art (decision 0225): scripts/icons.ts draws them.
DESKTOP_ICON_SIZES="16 24 32 48 64 128 256"
small_icon() { printf '%s' "$DESKTOP_DATA/icons/hicolor/$1x$1/apps/$DESKTOP_SLUG.png"; }
# The app was zero-desktop before decision 0151; installs retire those paths.
OLD_DESKTOP_HOME="$DESKTOP_DATA/zero-desktop/app"
OLD_DESKTOP_ID="zero-desktop.desktop"
OLD_DESKTOP_ICON="$DESKTOP_DATA/icons/hicolor/512x512/apps/zero-desktop.png"

desktop_running() {
  has pgrep || return 1
  if [ "$OS" = darwin ]; then
    pgrep -f "/$APP_NAME\\.app/Contents/MacOS/$APP_NAME([[:space:]]|$)" >/dev/null 2>&1 ||
      { [ "$PROFILE" = zero ] && pgrep -f 'zero-desktop\.app/Contents/MacOS/zero-desktop' >/dev/null 2>&1; }
  else
    pgrep -x -u "$(id -u)" "$DESKTOP_SLUG" >/dev/null 2>&1 ||
      { [ "$PROFILE" = zero ] && pgrep -x -u "$(id -u)" zero-desktop >/dev/null 2>&1; }
  fi
}
# shared:desktop:end

# shared:ownership:begin
# Data only: header, name<TAB>basename, then role<TAB>absolute-path<TAB>fingerprint.
# Never source this file or use unverified programs to identify an installation.
occupied() { [ -e "$1" ] || [ -L "$1" ]; }
valid_name() {
  case "$1" in
    '' | [!A-Za-z0-9_]* | *[!A-Za-z0-9_.+-]* | zero-desktop | zero-app) return 1 ;;
  esac
}

hash() {
  if has sha256sum; then sum="$(sha256sum)" || return 1
  elif has shasum; then sum="$(shasum -a 256)" || return 1
  else fail "sha256sum or shasum is required"
  fi
  printf '%s\n' "${sum%% *}"
}

# Includes names, empty directories, executable bits, link targets, and bytes.
# Directory traversal never follows symlinks.
fingerprint() (
  if [ -L "$1" ]; then
    link="$(readlink "$1")" || exit 1
    content="$(printf '%s\n' "$link" | hash)" || exit 1
    printf 'l:%s\n' "$content"
  elif [ -f "$1" ]; then
    executable=0
    if [ -x "$1" ]; then executable=1; fi
    content="$(hash <"$1")" || exit 1
    printf 'f:%s:%s\n' "$content" "$executable"
  elif [ -d "$1" ]; then
    cd "$1" || exit 1
    listing="$(mktemp "$TMP/tree.XXXXXX")"
    entries="$(mktemp "$TMP/entries.XXXXXX")"
    find . -print >"$listing" || exit 1
    LC_ALL=C sort "$listing" >"$entries"
    while IFS= read -r entry; do
      case "$entry" in *"$TAB"*) exit 1 ;; esac
      printf '%s\t' "$entry"
      if [ -L "$entry" ]; then
        link="$(readlink "$entry")" || exit 1
        content="$(printf '%s\n' "$link" | hash)" || exit 1
        printf 'l:%s\n' "$content"
      elif [ -f "$entry" ]; then
        executable=0
        if [ -x "$entry" ]; then executable=1; fi
        content="$(hash <"$entry")" || exit 1
        printf 'f:%s:%s\n' "$content" "$executable"
      elif [ -d "$entry" ]; then printf 'd\n'
      else exit 1
      fi
    done <"$entries" >"$listing" || exit 1
    content="$(hash <"$listing")" || exit 1
    printf 'd:%s\n' "$content"
  else return 1
  fi
)

init_records() {
  has sha256sum || has shasum || fail "sha256sum or shasum is required"
  TAB="$(printf '\t')"
  if [ "$OS" = darwin ]; then
    ZERO_CONFIG="$HOME/Library/Application Support/$PROFILE"
  else
    ZERO_CONFIG="$DESKTOP_CONFIG/$PROFILE"
  fi
  RECORD="$ZERO_CONFIG/install.tsv"
  OLD_RECORD="$TMP/old-record"
  : >"$OLD_RECORD"
  OLD_NAME=""
  # Line-oriented records cannot represent tabs/newlines. Refuse, never truncate.
  case "$HOME$ZERO_CONFIG$DESKTOP_DATA${PATH:-}" in
    *"$TAB"* | *'
'*) fail "installation paths cannot contain tabs or newlines" ;;
  esac
  [ ! -L "$ZERO_CONFIG" ] || fail "refusing symlink configuration directory $ZERO_CONFIG"
  if occupied "$ZERO_CONFIG" && [ ! -d "$ZERO_CONFIG" ]; then fail "configuration path is not a directory: $ZERO_CONFIG"; fi
  if occupied "$RECORD"; then
    { [ -f "$RECORD" ] && [ ! -L "$RECORD" ]; } || fail "invalid ownership record $RECORD"
    {
      IFS= read -r header || fail "invalid ownership record $RECORD"
      [ "$header" = zero-install-v1 ] || fail "invalid ownership record $RECORD"
      IFS="$TAB" read -r kind OLD_NAME extra || fail "invalid ownership record $RECORD"
      if [ "$kind" != name ] || [ -n "$extra" ] || ! valid_name "$OLD_NAME"; then
        fail "invalid ownership name in $RECORD"
      fi
      seen=' '
      while IFS="$TAB" read -r role path digest extra; do
        { [ -n "$digest" ] && [ -z "$extra" ]; } || fail "invalid ownership row in $RECORD"
        case "$seen" in *" $role "*) fail "duplicate ownership role in $RECORD" ;; esac
        seen="$seen$role "
        case "$role:$path" in
          "cli:$HOME/.local/bin/$OLD_NAME" | "cli:$HOME/bin/$OLD_NAME" | \
          "app:$DESKTOP_HOME" | "app:/Applications/$APP_NAME.app" | "app:$HOME/Applications/$APP_NAME.app" | \
          "entry:$DESKTOP_DATA/applications/$DESKTOP_ID" | "icon:$DESKTOP_ICON") ;;
          "link:$HOME/.local/bin/zero-desktop" | "link:$HOME/bin/zero-desktop" | \
          "app:$OLD_DESKTOP_HOME" | 'app:/Applications/zero-desktop.app' | "app:$HOME/Applications/zero-desktop.app" | \
          "entry:$DESKTOP_DATA/applications/$OLD_DESKTOP_ID" | "icon:$OLD_DESKTOP_ICON") [ "$PROFILE" = zero ] || fail "invalid ownership path in $RECORD" ;;
          icon-*)
            size="${role#icon-}"
            case " $DESKTOP_ICON_SIZES " in *" $size "*) ;; *) fail "invalid ownership path in $RECORD" ;; esac
            [ "$path" = "$(small_icon "$size")" ] || fail "invalid ownership path in $RECORD" ;;
          *) fail "invalid ownership path in $RECORD" ;;
        esac
        case "$digest" in *[!a-f0-9:ldx]*) fail "invalid fingerprint in $RECORD" ;; esac
        printf '%s\t%s\t%s\n' "$role" "$path" "$digest" >>"$OLD_RECORD"
      done
    } <"$RECORD"
  fi
}

owned() {
  [ -f "$OLD_RECORD" ] || return 1
  while IFS="$TAB" read -r _own_role own_path own_digest; do
    own_parent="$(dirname "$own_path")"
    query_parent="$(dirname "$1")"
    if [ "$own_path" = "$1" ] || { [ "${own_path##*/}" = "${1##*/}" ] &&
      [ -d "$own_parent" ] && [ -d "$query_parent" ] &&
      [ "$(cd "$own_parent" && pwd -P)" = "$(cd "$query_parent" && pwd -P)" ]; }; then
      actual="$(fingerprint "$1")" || return 1
      [ "$actual" = "$own_digest" ] && return 0
      return 1
    fi
  done <"$OLD_RECORD"
  return 1
}

check_target() {
  if occupied "$1" && ! owned "$1"; then
    fail "collision: $1 is unrelated or modified; left untouched"
  fi
}

record_path() {
  digest="$(fingerprint "$2")" || fail "cannot fingerprint $2"
  printf '%s\t%s\t%s\n' "$1" "$2" "$digest" >>"$NEW_RECORD"
}
# shared:ownership:end

# shared:cli:begin
on_path() {
  case ":${PATH:-}:" in *":$1:"*) return 0 ;; esac
  return 1
}

# Choose without creating destinations. Probe the nearest existing parent.
writable_dir() (
  probe="$1"
  while ! occupied "$probe"; do probe="$(dirname "$probe")"; done
  [ -d "$probe" ] && [ -w "$probe" ]
)
choose_bin_dir() {
  for dir in "$HOME/.local/bin" "$HOME/bin"; do
    if on_path "$dir" && writable_dir "$dir"; then BIN_DIR="$dir"; return; fi
  done
  BIN_DIR="$HOME/.local/bin"
  writable_dir "$BIN_DIR" || fail "cannot write $BIN_DIR"
}

# Check every executable file on PATH, including entries after our destination.
name_available() {
  candidate="$BIN_DIR/$1"
  if occupied "$candidate" && ! owned "$candidate"; then
    COLLISION="$candidate"
    return 1
  fi
  rest="${PATH:-}"
  while :; do
    dir="${rest%%:*}"
    [ -n "$dir" ] || dir=.
    path="$dir/$1"
    if [ -f "$path" ] && [ -x "$path" ]; then
      absolute="$(cd "$dir" 2>/dev/null && pwd -P)/$1"
      if ! owned "$absolute"; then COLLISION="$path"; return 1; fi
    fi
    case "$rest" in *:*) rest="${rest#*:}" ;; *) break ;; esac
  done
  return 0
}

rerun() {
  printf 'Rerun: curl -fsSL https://raw.githubusercontent.com/%s/main/scripts/%s | sh -s --' "$REPO" "$INSTALL_SCRIPT" >&2
  if [ "$CLI_ONLY" = 1 ]; then printf ' --cli-only' >&2; fi
  if [ -n "${REQUESTED_REF:-}" ]; then printf ' --ref %s' "$REQUESTED_REF" >&2; fi
  printf ' --name %s\n' "$1" >&2
}
select_name() {
  choose_bin_dir
  NAME="${REQUESTED_NAME:-${OLD_NAME:-$PROFILE}}"
  fallback="$PROFILE-cli"
  if name_available "$NAME"; then return; fi
  warn "collision: $COLLISION is unrelated or modified; left untouched"
  if [ -n "$REQUESTED_NAME" ]; then
    rerun NAME
    fail "explicit name $NAME is occupied"
  fi
  if [ "$NAME" = "$fallback" ] || ! name_available "$fallback"; then
    rerun NAME
    fail "cannot use $NAME or $fallback; choose an available --name NAME"
  fi
  # /dev/tty reads the controlling terminal even when sh reads its script on stdin.
  # Open in a subshell: a failed special-builtin redirect must not kill the script.
  if ! (exec 3<>/dev/tty) 2>/dev/null; then
    rerun "$fallback"
    fail "confirmation requires a terminal; no destinations changed"
  fi
  answer=""
  answer="$(
    exec 3<>/dev/tty
    printf 'Install as %s instead? [y/N] ' "$fallback" >&3
    IFS= read -r reply <&3 || exit 1
    printf '%s' "$reply"
  )" || answer=""
  case "$answer" in y | Y | yes | YES) NAME="$fallback" ;;
    *) rerun "$fallback"; fail "installation cancelled; no destinations changed" ;;
  esac
}

install_cli() {
  target="$BIN_DIR/$NAME"
  updated=0
  if occupied "$target"; then updated=1; fi
  check_target "$target"
  mkdir -p "$BIN_DIR"
  staged="$(mktemp "$BIN_DIR/.zero.XXXXXX")"
  cp "$CLI" "$staged"
  chmod 755 "$staged"
  mv -f "$staged" "$target"
  record_path cli "$target"
  if [ "$updated" = 1 ]; then ok "updated $target (zero $VERSION)"
  else ok "installed $target (zero $VERSION)"
  fi
  if ! on_path "$BIN_DIR"; then
    warn "$BIN_DIR is not on PATH; add it:"
    case "$(basename "${SHELL:-sh}")" in
      fish) note "fish_add_path \"$BIN_DIR\"" ;;
      zsh) note "export PATH=\"$BIN_DIR:\$PATH\"   # in ~/.zshrc" ;;
      bash) note "export PATH=\"$BIN_DIR:\$PATH\"   # in ~/.bashrc" ;;
      *) note "export PATH=\"$BIN_DIR:\$PATH\"   # in ~/.profile" ;;
    esac
  fi
}

finish_records() {
  # Preserve components omitted by --cli-only, including their old fingerprints.
  while IFS="$TAB" read -r role path digest; do
    if [ "$role" != cli ] && [ "$CLI_ONLY" = 1 ]; then
      printf '%s\t%s\t%s\n' "$role" "$path" "$digest" >>"$NEW_RECORD"
    fi
  done <"$OLD_RECORD"
  mkdir -p "$ZERO_CONFIG"
  record_stage="$(mktemp "$ZERO_CONFIG/.install.XXXXXX")"
  { printf 'zero-install-v1\nname\t%s\n' "$NAME"; cat "$NEW_RECORD"; } >"$record_stage"
  chmod 600 "$record_stage"
  mv -f "$record_stage" "$RECORD"
  # Retire an old command, and old desktop paths the new record no longer
  # lists (zero-desktop before decision 0151), only after the new
  # installation and record succeed.
  while IFS="$TAB" read -r role path digest; do
    retire=0
    if [ "$role" = cli ]; then
      if [ "$path" != "$BIN_DIR/$NAME" ]; then retire=1; fi
    elif [ "$CLI_ONLY" = 0 ] && ! LC_ALL=C grep -qF -e "$TAB$path$TAB" "$NEW_RECORD"; then
      retire=1
    fi
    if [ "$retire" = 1 ] && occupied "$path"; then
      if owned "$path"; then rm -rf "$path"; ok "retired $path"
      else warn "kept $path: ownership changed"
      fi
    fi
  done <"$OLD_RECORD"
}

# shared:cli:end

# shared:daemon:begin
# stop_daemon stops a running zero daemon with the CLI just installed. A daemon
# serves the web app of the build that started it until it exits, so without
# this the next zero would keep showing the old build (decision 0136). A
# running desktop app would start its own daemon again at once, so it is left
# alone then.
stop_daemon() {
  if desktop_running; then
    warn "the $APP_NAME app is running, so its daemon keeps the old build; quit the app, then run '$NAME daemon stop'"
    return 0
  fi
  if ! stopped="$("$BIN_DIR/$NAME" daemon stop 2>&1)"; then
    warn "could not stop the running $PROFILE daemon; run '$NAME daemon stop'"
    return 0
  fi
  if [ "$stopped" = stopped ]; then ok "stopped the running $PROFILE daemon; the next $NAME starts this build"; fi
}
# shared:daemon:end

# shared:args:begin
CLI_ONLY=0
REQUESTED_NAME=""
parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --cli-only) CLI_ONLY=1 ;;
      --name)
        [ "$#" -ge 2 ] || fail "--name requires a simple executable basename"
        shift
        valid_name "$1" || fail "invalid --name: use a simple executable basename"
        REQUESTED_NAME="$1"
        ;;
      *) fail "unknown option $1; use --cli-only or --name NAME" ;;
    esac
    shift
  done
}
# shared:args:end

# shared:desktop-install:begin
# check_webkit warns on Linux without WebKitGTK 4.1, which the app's window
# needs. The app still installs: the check cannot see every library path.
check_webkit() {
  [ "$OS" = linux ] || return 0
  finder="$(command -v ldconfig 2>/dev/null || true)"
  if [ -z "$finder" ] && [ -x /sbin/ldconfig ]; then finder=/sbin/ldconfig; fi
  [ -n "$finder" ] || return 0
  if ! "$finder" -p 2>/dev/null | grep -q 'libwebkit2gtk-4\.1\.so\.0'; then
    warn "WebKitGTK 4.1 not found; the app needs it to open a window. Debian, Ubuntu:"
    note "sudo apt install libwebkit2gtk-4.1-0"
  fi
}

LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

check_desktop_conflicts() {
  if desktop_running; then fail "the $APP_NAME app is running; quit it, then run this again"; fi
  if [ "$OS" = linux ]; then
    APP_TARGET="$DESKTOP_HOME"
    check_target "$DESKTOP_DATA/applications/$DESKTOP_ID"
    check_target "$DESKTOP_ICON"
    for size in $DESKTOP_ICON_SIZES; do check_target "$(small_icon "$size")"; done
  else
    apps=/Applications
    if [ ! -d "$apps" ] || [ ! -w "$apps" ]; then apps="$HOME/Applications"; fi
    APP_TARGET="$apps/$APP_NAME.app"
  fi
  check_target "$APP_TARGET"
  writable_dir "$(dirname "$APP_TARGET")" || fail "cannot write $APP_TARGET"
  if [ "$OS" = linux ]; then
    for destination in "$DESKTOP_DATA/applications/$DESKTOP_ID" "$DESKTOP_ICON"; do
      writable_dir "$(dirname "$destination")" || fail "cannot write $destination"
    done
    for size in $DESKTOP_ICON_SIZES; do
      destination="$(small_icon "$size")"
      writable_dir "$(dirname "$destination")" || fail "cannot write $destination"
    done
  fi
}

# desktop_exec PATH renders PATH as one desktop entry Exec argument.
desktop_exec() {
  value="$(printf '%s' "$1" | sed 's/%/%%/g')"
  case "$value" in
    *[!A-Za-z0-9_./+,:@=-]*)
      # shellcheck disable=SC2016 # sed expression, not shell expansion
      value="\"$(printf '%s' "$value" | sed 's/[\\"`$]/\\&/g')\""
      ;;
  esac
  printf '%s' "$value" | sed 's/\\/\\\\/g'
}

# replace_path SRC DEST copies SRC over DEST, swapping it in once copied.
replace_path() {
  check_target "$2"
  parent="$(dirname "$2")"
  mkdir -p "$parent"
  replacement="$(mktemp -d "$parent/.zero.XXXXXX")"
  if has ditto; then ditto "$1" "$replacement/app"
  else cp -R "$1" "$replacement/app"
  fi
  rm -rf "$2"
  mv "$replacement/app" "$2"
  rmdir "$replacement"
}

# Install metadata through a private file, including over read-only owned files.
install_file() {
  check_target "$2"
  metadata_stage="$(mktemp "$(dirname "$2")/.zero.XXXXXX")"
  cp "$1" "$metadata_stage"
  chmod 644 "$metadata_stage"
  mv -f "$metadata_stage" "$2"
}

# install_desktop_linux DIR installs the unpacked Linux archive DIR, its
# desktop entry and icon, and registers its URL scheme.
install_desktop_linux() {
  if ! [ -x "$1/$DESKTOP_SLUG" ] || ! [ -x "$1/bin/zero" ]; then
    fail "$package has no $DESKTOP_SLUG app"
  fi
  mkdir -p "$(dirname "$DESKTOP_HOME")"
  replace_path "$1" "$DESKTOP_HOME"
  record_path app "$DESKTOP_HOME"
  ok "installed $DESKTOP_HOME ($DESKTOP_SLUG $VERSION)"
  exec_arg="$(desktop_exec "$DESKTOP_HOME/$DESKTOP_SLUG")"
  mkdir -p "$DESKTOP_DATA/applications" "$(dirname "$DESKTOP_ICON")" "$DESKTOP_CONFIG"
  install_file "$DESKTOP_HOME/$DESKTOP_SLUG.png" "$DESKTOP_ICON"
  cat >"$TMP/desktop-entry" <<EOF2
[Desktop Entry]
Type=Application
Name=$APP_NAME
Comment=Browse local files with $APP_NAME
Exec=$exec_arg %U
Icon=$DESKTOP_SLUG
Terminal=false
Categories=Development;
MimeType=x-scheme-handler/$PROFILE;
EOF2
  install_file "$TMP/desktop-entry" "$DESKTOP_DATA/applications/$DESKTOP_ID"
  record_path entry "$DESKTOP_DATA/applications/$DESKTOP_ID"
  record_path icon "$DESKTOP_ICON"
  # Releases before decision 0225 have only the large icon.
  for size in $DESKTOP_ICON_SIZES; do
    [ -f "$DESKTOP_HOME/icons/$size.png" ] || continue
    destination="$(small_icon "$size")"
    mkdir -p "$(dirname "$destination")"
    install_file "$DESKTOP_HOME/icons/$size.png" "$destination"
    record_path "icon-$size" "$destination"
  done
  if has update-desktop-database; then
    update-desktop-database "$DESKTOP_DATA/applications" >/dev/null 2>&1 || true
  fi
  if has xdg-mime && xdg-mime default "$DESKTOP_ID" "x-scheme-handler/$PROFILE"; then
    ok "registered $PROFILE:// links"
  else
    warn "could not set the $PROFILE:// handler (xdg-mime); $NAME . may serve in a browser instead"
  fi
}

# install_desktop_macos APP installs the bundle into /Applications, or
# ~/Applications when /Applications is not writable.
install_desktop_macos() {
  replace_path "$1" "$APP_TARGET"
  record_path app "$APP_TARGET"
  if [ -x "$LSREGISTER" ]; then
    "$LSREGISTER" -f "$APP_TARGET" >/dev/null 2>&1 || true
  fi
  ok "installed $APP_TARGET"
}

# install_desktop installs the app unpack_desktop unpacked.
install_desktop() {
  if [ "$OS" = linux ]; then
    install_desktop_linux "$TMP/desktop"
  else
    [ -d "$TMP/desktop/$APP_NAME.app" ] || fail "$package has no $APP_NAME.app"
    install_desktop_macos "$TMP/desktop/$APP_NAME.app"
  fi
}
# shared:desktop-install:end

# has_state DIR reports whether DIR holds anything besides the app itself.
has_state() {
  for entry in "$1"/* "$1"/.[!.]* "$1"/..?*; do
    occupied "$entry" || continue
    [ "${entry##*/}" = app ] || return 0
  done
  return 1
}

# migrate_desktop_state moves what the app kept under its former name,
# zero-desktop (decision 0151): on Linux WebKit's page state beside the app,
# and the remembered window looks. Existing state under the new name wins.
migrate_desktop_state() {
  if [ "$OS" = linux ]; then
    old_state="$(dirname "$OLD_DESKTOP_HOME")"
    new_state="$(dirname "$DESKTOP_HOME")"
    if [ -d "$old_state" ] && [ ! -L "$old_state" ] && has_state "$old_state"; then
      if has_state "$new_state"; then
        warn "kept $old_state: $new_state already has page state"
      else
        for entry in "$old_state"/* "$old_state"/.[!.]* "$old_state"/..?*; do
          occupied "$entry" || continue
          [ "${entry##*/}" = app ] || mv "$entry" "$new_state/"
        done
        ok "moved page state from $old_state to $new_state"
      fi
    fi
    rmdir "$old_state" 2>/dev/null || true
    looks_from="$DESKTOP_CONFIG/zero-desktop"
    looks_to="$DESKTOP_CONFIG/Zero"
  else
    looks_from="$HOME/Library/Application Support/zero-desktop"
    looks_to="$HOME/Library/Application Support/Zero"
  fi
  if [ -f "$looks_from/appearance.json" ] && [ ! -L "$looks_from/appearance.json" ] &&
    ! occupied "$looks_to/appearance.json"; then
    mkdir -p "$looks_to"
    mv "$looks_from/appearance.json" "$looks_to/appearance.json"
    ok "moved window looks to $looks_to"
  fi
  rmdir "$looks_from" 2>/dev/null || true
}

# shared:mac-sign:begin
# Sign only the outer bundle. The bundled CLI already has its own signature.
sign_staged_app() {
  codesign=/usr/bin/codesign
  [ -x "$codesign" ] || fail "missing $codesign; nothing installed"
  if signature="$(LC_ALL=C "$codesign" --display --verbose=4 "$1" 2>&1)"; then
    if ! printf '%s\n' "$signature" | grep -qx 'Signature=adhoc'; then
      # Keep certificate signatures, including Developer ID. An invalid
      # signature must fail verification, never fall back to ad-hoc signing.
      "$codesign" --verify --strict "$1" || fail "could not verify the signed $1; nothing installed"
      return 0
    fi
  else
    case "$signature" in
      *": code object is not signed at all") ;;
      *) fail "could not inspect $1: $signature; nothing installed" ;;
    esac
  fi
  "$codesign" --force --sign - "$1" || fail "could not sign $1; nothing installed"
  "$codesign" --verify --strict "$1" || fail "could not verify $1; nothing installed"
}
# shared:mac-sign:end

# shared:unpack:begin
validate_members() {
  [ -s "$1" ] || fail "empty archive"
  while IFS= read -r member; do
    case "$member" in /* | ../* | */../* | */.. | .. | *\\* | *"$TAB"*) fail "unsafe archive member: $member" ;; esac
  done <"$1"
}
validate_tar() {
  tar -tzf "$1" >"$TMP/archive-list" || fail "invalid archive $1"
  validate_members "$TMP/archive-list"
  # Release tarballs contain files and directories, never device nodes or links.
  tar -tvzf "$1" >"$TMP/archive-types" || fail "invalid archive $1"
  if LC_ALL=C grep -q '^[^d-]' "$TMP/archive-types"; then fail "unsafe archive entry in $1"; fi
}

# unpack_cli ARCHIVE extracts the selected CLI package and sets CLI.
unpack_cli() {
  name="${PROFILE}_${VERSION}_${OS}_${ARCH}"
  validate_tar "$1"
  mkdir -p "$TMP/cli"
  tar -xzf "$1" -C "$TMP/cli"
  CLI="$TMP/cli/$name/zero"
  { [ -f "$CLI" ] && [ -x "$CLI" ] && [ ! -L "$CLI" ]; } || fail "$name.tar.gz has no executable zero binary"
}

# desktop_package sets package, the desktop app's asset name for VERSION.
desktop_package() {
  if [ "$OS" = linux ]; then
    package="${DESKTOP_SLUG}_${VERSION}_linux_${ARCH}.tar.gz"
  else
    package="${DESKTOP_SLUG}_${VERSION}_darwin_${ARCH}.zip"
  fi
}

# unpack_desktop ARCHIVE unpacks the desktop app package into TMP/desktop.
unpack_desktop() {
  mkdir -p "$TMP/desktop"
  if [ "$OS" = linux ]; then
    validate_tar "$1"
    tar -xzf "$1" -C "$TMP/desktop"
  else
    unzip -tq "$1" >/dev/null || fail "invalid archive $package"
    unzip -Z -l "$1" >"$TMP/archive-types" || fail "invalid archive $package"
    if LC_ALL=C grep -q '^[lbcps]' "$TMP/archive-types"; then fail "unsafe archive entry in $package"; fi
    unzip -Z1 "$1" >"$TMP/archive-list" || fail "invalid archive $package"
    validate_members "$TMP/archive-list"
    if has ditto; then
      ditto -x -k "$1" "$TMP/desktop"
    else
      unzip -q "$1" -d "$TMP/desktop"
    fi
  fi
  if [ "$OS" = linux ]; then
    { [ -f "$TMP/desktop/$DESKTOP_SLUG" ] && [ -x "$TMP/desktop/$DESKTOP_SLUG" ] &&
      [ -f "$TMP/desktop/bin/zero" ] && [ -x "$TMP/desktop/bin/zero" ] &&
      [ -f "$TMP/desktop/$DESKTOP_SLUG.png" ]; } || fail "$package has no valid $DESKTOP_SLUG app"
  else
    app="$TMP/desktop/$APP_NAME.app"
    for executable in "$app/Contents/MacOS/$APP_NAME" "$app/Contents/Resources/bin/zero"; do
      { [ -f "$executable" ] && [ -x "$executable" ]; } || fail "$package has no valid $APP_NAME.app"
    done
    sign_staged_app "$app"
  fi
}
# shared:unpack:end

# shared:release:begin
release_url() {
  printf 'https://github.com/%s/releases/download/%s/%s' "$REPO" "$TAG" "$1"
}

# fetch_checksums downloads release TAG's checksums.txt once.
fetch_checksums() {
  if [ -f "$TMP/checksums.txt" ]; then return 0; fi
  fetch "$(release_url checksums.txt)" "$TMP/checksums.txt" ||
    fail "could not download checksums.txt from zero $TAG; nothing installed"
}

# verify_asset FILE NAME requires exactly one checksums.txt line for NAME
# (shasum -a 256 format) whose digest is FILE's sha256.
verify_asset() {
  fetch_checksums
  expected=""
  matches=0
  while read -r line_digest line_name line_extra; do
    [ -z "$line_extra" ] || continue
    [ "${line_name#\*}" = "$2" ] || continue
    matches=$((matches + 1))
    expected="$line_digest"
  done <"$TMP/checksums.txt"
  [ "$matches" -gt 0 ] || fail "checksums.txt of zero $TAG has no line for $2; nothing installed"
  [ "$matches" -eq 1 ] || fail "checksums.txt of zero $TAG has $matches lines for $2; nothing installed"
  case "$expected" in *[!0-9a-f]*) expected="" ;; esac
  [ "${#expected}" -eq 64 ] || fail "checksums.txt of zero $TAG has a malformed digest for $2; nothing installed"
  actual="$(hash <"$1")" || fail "cannot hash $2"
  [ "$actual" = "$expected" ] || fail "$2 does not match its checksum in zero $TAG; nothing installed"
}

download_cli() {
  name="${PROFILE}_${VERSION}_${OS}_${ARCH}"
  step "downloading zero $TAG ($OS/$ARCH)"
  fetch_checksums
  fetch "$(release_url "$name.tar.gz")" "$TMP/$name.tar.gz" || fail "could not download $name.tar.gz from zero $TAG"
  verify_asset "$TMP/$name.tar.gz" "$name.tar.gz"
  unpack_cli "$TMP/$name.tar.gz"
}

# download_desktop unpacks the desktop app of release TAG into TMP/desktop.
download_desktop() {
  desktop_package
  step "downloading the Zero app $TAG ($OS/$ARCH)"
  fetch "$(release_url "$package")" "$TMP/$package" ||
    fail "zero $TAG has no $package (releases before the Zero app rename lack it); nothing installed. Install the CLI alone with --cli-only"
  verify_asset "$TMP/$package" "$package"
  unpack_desktop "$TMP/$package"
}
# shared:release:end

# shared:latest:begin
# latest_release sets TAG and VERSION (TAG without its leading v) from the tag
# the releases/latest page redirects to; the GitHub API is rate limited.
latest_release() {
  url="https://github.com/$REPO/releases/latest"
  location=""
  if has curl; then
    location="$(curl -fsS -o /dev/null -w '%{redirect_url}' "$url" || true)"
  elif has wget; then
    location="$(wget -S --max-redirect=0 -O /dev/null "$url" 2>&1 | sed -n 's/^ *[Ll]ocation: *//p' | tr -d '\r' | tail -n 1)"
  else
    fail "curl or wget is required"
  fi
  tag="${location##*/tag/}"
  case "$tag" in
    v[0-9]*)
      TAG="$tag"
      VERSION="${tag#v}"
      ;;
    *) fail "could not find the latest zero release at $url" ;;
  esac
}
# shared:latest:end

INSTALL_SCRIPT=install.sh

# main runs from the last line, so a download cut off at any byte runs nothing.
main() {
  parse_args "$@"
  detect_platform
  make_tmp
  init_records
  select_name
  writable_dir "$ZERO_CONFIG" || fail "cannot write $ZERO_CONFIG"
  if [ "$CLI_ONLY" = 0 ]; then check_desktop_conflicts; fi
  latest_release
  download_cli
  if [ "$CLI_ONLY" = 0 ]; then download_desktop; fi
  # All preflight checks and downloads finish before either destination changes.
  NEW_RECORD="$TMP/new-record"
  : >"$NEW_RECORD"
  if [ "$CLI_ONLY" = 0 ]; then install_desktop; fi
  install_cli
  finish_records
  if [ "$CLI_ONLY" = 0 ]; then migrate_desktop_state; fi
  stop_daemon
  if [ "$CLI_ONLY" = 0 ]; then check_webkit; fi
  ok "done; open the current directory with:"
  note "$NAME ."
}
{ main "$@"; }
