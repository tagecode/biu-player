#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "usage: $0 IMAGE FLAVOR [APPIMAGE]" >&2
  exit 2
fi

image="$1"
flavor="$2"
with_appimage="${3:-false}"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dist="$root/dist"

require_file() {
  if [ ! -f "$1" ]; then
    echo "missing package: $1" >&2
    exit 1
  fi
}

case "$flavor" in
  deb)
    deb="$(ls "$dist"/BiuPlayer_*_linux_x64.deb 2>/dev/null | head -n 1 || true)"
    require_file "$deb"
    ;;
  rpm)
    rpm="$(ls "$dist"/BiuPlayer_*_linux_x64.rpm 2>/dev/null | head -n 1 || true)"
    require_file "$rpm"
    ;;
  *)
    echo "unsupported flavor: $flavor" >&2
    exit 2
    ;;
esac

appimage=""
if [ "$with_appimage" = "true" ]; then
  appimage="$(ls "$dist"/BiuPlayer_*_linux_x64.AppImage 2>/dev/null | head -n 1 || true)"
  require_file "$appimage"
fi

container_script="$(mktemp)"
trap 'rm -f "$container_script"' EXIT

cat >"$container_script" <<'CONTAINER'
#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

launch_and_check() {
  local executable="$1"
  local log=/tmp/biu-player-smoke.log

  if [ ! -x "$executable" ]; then
    echo "executable not found: $executable" >&2
    exit 1
  fi

  BIU_AUDIO_NULL=1 BIU_USER_DATA_DIR=/tmp/biu-user-data \
    xvfb-run -a "$executable" --no-sandbox --disable-dev-shm-usage \
    --disable-gpu >"$log" 2>&1 &
  local pid=$!
  sleep 8

  if ! kill -0 "$pid" 2>/dev/null; then
    echo "electron exited before the smoke window elapsed:" >&2
    cat "$log" >&2 || true
    exit 1
  fi

  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  echo "launched: $executable"
}

if [ "$SMOKE_FLAVOR" = "deb" ]; then
  apt-get update
  apt-get install -y --no-install-recommends ca-certificates xvfb xauth \
    libgbm1 libxshmfence1 libxdamage1 libxcomposite1 libxrandr2 libxfixes3 \
    libxcursor1 libxi6 libcups2 libdrm2 libxkbcommon0 libxkbcommon-x11-0 \
    libatk-bridge2.0-0 libx11-xcb1 libxcb-dri3-0
  if ! apt-get install -y libasound2t64; then
    apt-get install -y libasound2
  fi
  apt-get install -y /dist/BiuPlayer_*_linux_x64.deb

  executable="$(find /opt -maxdepth 3 -type f -name biu-player -perm -111 | head -n 1)"
  launch_and_check "$executable"
  dpkg-query -W -f='${Package} ${Version}\n' biu-player
  apt-get purge -y biu-player
  if dpkg-query -W biu-player >/dev/null 2>&1; then
    echo "deb package still installed after purge" >&2
    exit 1
  fi
else
  dnf install -y xorg-x11-server-Xvfb xorg-x11-xauth gtk3 nss libnotify \
    libXScrnSaver libXtst xdg-utils at-spi2-core libsecret mesa-libgbm \
    alsa-lib libXdamage libxshmfence libXcomposite libXrandr libXfixes \
    libXcursor libXi cups-libs libdrm libxkbcommon libxkbcommon-x11
  dnf install -y /dist/BiuPlayer_*_linux_x64.rpm

  executable="$(find /opt -maxdepth 3 -type f -name biu-player -perm -111 | head -n 1)"
  launch_and_check "$executable"
  rpm -q biu-player
  dnf remove -y biu-player
  if rpm -q biu-player >/dev/null 2>&1; then
    echo "rpm package still installed after remove" >&2
    exit 1
  fi
fi

if [ "$SMOKE_APPIMAGE" = "1" ]; then
  export APPIMAGE_EXTRACT_AND_RUN=1
  launch_and_check /dist/BiuPlayer_*_linux_x64.AppImage
fi
CONTAINER

chmod +x "$container_script"

docker_args=(
  run --rm
  -e "SMOKE_FLAVOR=$flavor"
  -e "SMOKE_APPIMAGE=$([ "$with_appimage" = "true" ] && echo 1 || echo 0)"
  -v "$dist:/dist:ro"
  -v "$container_script:/smoke.sh:ro"
  -w /tmp
)

if [ "$flavor" = "deb" ]; then
  docker_args+=(-e DEBIAN_FRONTEND=noninteractive)
fi

docker "${docker_args[@]}" "$image" /bin/bash /smoke.sh
