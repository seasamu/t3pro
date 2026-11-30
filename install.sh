#!/usr/bin/env bash
set -euo pipefail

GREEN='\033[0;32m'
YELLOW='\033[0;33m'
RED='\033[0;31m'
GRAY='\033[0;90m'
BOLD='\033[1m'
RESET='\033[0m'

show_bar() {
  local pct="$1"
  local label="$2"
  local width=28
  local filled=$(( pct * width / 100 ))
  local empty=$(( width - filled ))
  local bar
  bar="$(printf '%*s' "$filled" '' | tr ' ' '█')$(printf '%*s' "$empty" '' | tr ' ' '░')"
  if [ -t 1 ]; then
    printf "\r\033[2K  [${GREEN}%s${RESET}] ${GREEN}%3d%%${RESET}  %s" "$bar" "$pct" "$label"
  else
    printf "  [${GREEN}%s${RESET}] ${GREEN}%3d%%${RESET}  %s\n" "$bar" "$pct" "$label"
  fi
}

echo ""
echo -e "  ${BOLD}T3 Pro Installer${RESET}"
echo -e "  ${GRAY}Unofficial Mod for T3 Code${RESET}"
echo ""
echo -e "  ${YELLOW}${BOLD}[IMPORTANT] Disclaimer${RESET}"
echo -e "  ${YELLOW}Not affiliated with or endorsed by T3 Tools, Inc.${RESET}"
echo -e "  ${GRAY}All T3 Code trademarks and brand assets belong to T3 Tools, Inc.${RESET}"
echo -e "  ${GRAY}------------------------------------------------------------${RESET}"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo -e "  ${RED}✖ Node.js v20+ is required.${RESET}" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || pwd)"
SOURCE_DIR="$SCRIPT_DIR"

REAL_USER="${SUDO_USER:-${DOAS_USER:-}}"
REAL_HOME="$HOME"
if [ "$(id -u)" -eq 0 ] && [ -n "$REAL_USER" ] && [ "$REAL_USER" != "root" ]; then
  if command -v getent >/dev/null 2>&1; then
    USER_HOME="$(getent passwd "$REAL_USER" | cut -d: -f6 || true)"
  elif command -v dscl >/dev/null 2>&1; then
    USER_HOME="$(dscl . -read "/Users/$REAL_USER" NFSHomeDirectory 2>/dev/null | awk '{print $2}' || true)"
  else
    USER_HOME="$(eval echo "~$REAL_USER" 2>/dev/null || true)"
  fi
  [ -n "${USER_HOME:-}" ] && REAL_HOME="$USER_HOME"
fi

is_t3pro_source() {
  local dir="$1"
  [ -f "$dir/package.json" ] && grep -q '"name"[[:space:]]*:[[:space:]]*"t3pro"' "$dir/package.json" 2>/dev/null
}

REPO_ARG=""
CHANNEL_ARG=""
prev=""
for arg in "$@"; do
  case "$arg" in
    --repo=*) REPO_ARG="${arg#--repo=}" ;;
    --channel=*) CHANNEL_ARG="${arg#--channel=}" ;;
    --dev) CHANNEL_ARG="dev" ;;
    *)
      if [ "$prev" = "--repo" ]; then
        REPO_ARG="$arg"
      elif [ "$prev" = "--channel" ]; then
        CHANNEL_ARG="$arg"
      fi
      ;;
  esac
  prev="$arg"
done

REPO_SLUG="${REPO_ARG:-${T3PRO_REPO:-}}"
if [ -z "$REPO_SLUG" ] && [ -n "${T3PRO_REPO_URL:-}" ]; then
  REPO_SLUG="$(echo "$T3PRO_REPO_URL" | sed -E 's#(git@[^:]+:|https?://[^/]+/)([^/]+/[^/\.]+)(\.git)?#\2#' || true)"
fi
if [ -z "$REPO_SLUG" ]; then
  DETECTED_SLUG="$(git config --get remote.origin.url 2>/dev/null || git config --get remote.seasamu.url 2>/dev/null || true)"
  if [ -n "$DETECTED_SLUG" ]; then
    REPO_SLUG="$(echo "$DETECTED_SLUG" | sed -E 's#(git@[^:]+:|https?://[^/]+/)([^/]+/[^/\.]+)(\.git)?#\2#' || true)"
  fi
fi
if [ -z "$REPO_SLUG" ]; then
  REPO_SLUG="N1N4U/t3pro"
fi
export T3PRO_REPO="$REPO_SLUG"

if ! is_t3pro_source "$SOURCE_DIR"; then
  CHANNEL="${CHANNEL_ARG:-${T3PRO_CHANNEL:-main}}"
  if [ "$CHANNEL" = "dev" ]; then
    RELEASE_TAG="dev-latest"
    BRANCH="dev"
  else
    RELEASE_TAG="latest"
    BRANCH="main"
  fi

  REPO_URL="${T3PRO_REPO_URL:-https://github.com/${REPO_SLUG}.git}"
  BUNDLE_URL="${T3PRO_BUNDLE_URL:-https://github.com/${REPO_SLUG}/releases/download/${RELEASE_TAG}/t3pro-bundle.tar.gz}"
  SOURCE_DIR="$REAL_HOME/.t3pro/source"
  TAR_PATH="$(mktemp "${TMPDIR:-/tmp}/t3pro-bundle.XXXXXX.tar.gz")"
  trap 'rm -f "${TAR_PATH:-}"' EXIT
  show_bar 15 "Downloading T3 Pro (${BRANCH} from ${REPO_SLUG}) release bundle..."
  if curl -fsSL "$BUNDLE_URL" -o "$TAR_PATH"; then
    rm -rf "$SOURCE_DIR"
    mkdir -p "$SOURCE_DIR"
    tar -xzf "$TAR_PATH" -C "$SOURCE_DIR"
    rm -f "$TAR_PATH"
  else
    echo "" >&2
    echo -e "  ${YELLOW}! Release bundle download failed; falling back to GitHub clone...${RESET}" >&2
    show_bar 15 "Cloning T3 Pro (${BRANCH}) from GitHub..."
    if [ -d "$SOURCE_DIR/.git" ]; then
      git -C "$SOURCE_DIR" fetch origin "$BRANCH" --depth 1 >/dev/null
      git -C "$SOURCE_DIR" checkout "$BRANCH" >/dev/null
      git -C "$SOURCE_DIR" pull --ff-only origin "$BRANCH" >/dev/null
    else
      rm -rf "$SOURCE_DIR"
      git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$SOURCE_DIR" >/dev/null
    fi
  fi
fi

cd "$SOURCE_DIR"

if [ -d "src" ] || [ ! -f "dist/index.js" ]; then
  if [ ! -d "node_modules" ]; then
    show_bar 30 "Installing dependencies..."
    if [ -d "src" ] && command -v pnpm >/dev/null 2>&1; then
      pnpm install --silent
    elif [ -d "src" ]; then
      npm install --silent
    else
      npm install --omit=dev --silent
    fi
  fi
fi

if [ -d "src" ]; then
  show_bar 55 "Building T3 Pro..."
  npm run build --silent
fi

stop_t3code() {
  if [ "$(uname -s)" = "Darwin" ]; then
    local stopped=0
    for app_name in "T3 Code (Beta)" "T3 Code (Nightly)" "T3 Code (Alpha)" "T3 Code"; do
      if pgrep -x "$app_name" >/dev/null 2>&1; then
        osascript -e "tell application \"$app_name\" to quit" >/dev/null 2>&1 || true
        pkill -x "$app_name" >/dev/null 2>&1 || true
        stopped=1
      fi
    done
    [ "$stopped" -eq 1 ] && sleep 1 || true
  else
    local stopped=0
    local self_pid="$$"
    for proc_dir in /proc/[0-9]*; do
      local pid="${proc_dir##*/}"
      [ "$pid" = "$self_pid" ] && continue
      local exe=""
      exe="$(readlink "$proc_dir/exe" 2>/dev/null || true)"
      exe="${exe% (deleted)}"
      case "$exe" in
        */t3code|*/"T3 Code"*|*/t3code-bin/*)
          kill -TERM "$pid" 2>/dev/null || true
          stopped=1
          ;;
      esac
    done
    for proc_name in "t3code"; do
      if pgrep -x "$proc_name" >/dev/null 2>&1; then
        pkill -x "$proc_name" >/dev/null 2>&1 || true
        stopped=1
      fi
    done
    [ "$stopped" -eq 1 ] && sleep 1 || true
  fi
}

find_macos_app() {
  local prev=""
  for arg in "$@"; do
    if [ "$prev" = "--path" ] && [ -d "$arg" ]; then
      case "$arg" in
        *.app) echo "$arg"; return 0 ;;
        *.app/*) echo "${arg%%.app/*}.app"; return 0 ;;
      esac
    fi
    prev="$arg"
  done
  for base in "/Applications" "$HOME/Applications"; do
    for candidate in "$base/T3 Code (Beta).app" "$base/T3 Code.app" "$base/T3 Code (Nightly).app" "$base/T3 Code (Alpha).app"; do
      if [ -d "$candidate" ]; then
        echo "$candidate"
        return 0
      fi
    done
  done
  return 1
}

show_bar 65 "Closing running T3 Code..."
stop_t3code

if [ -t 1 ]; then
  printf "\r\033[2K"
fi
node dist/index.js install "$@"

if [ "$(id -u)" -eq 0 ] && [ -n "$REAL_USER" ] && [ "$REAL_USER" != "root" ] && [ -d "$REAL_HOME/.t3pro" ]; then
  chown -R "$REAL_USER" "$REAL_HOME/.t3pro" 2>/dev/null || true
fi

if [ "$(uname -s)" = "Darwin" ]; then
  if MAC_APP="$(find_macos_app "$@")"; then
    open -a "$MAC_APP" >/dev/null 2>&1 || true
  fi
fi
