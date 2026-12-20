#!/usr/bin/env bash
#
# build-ffmpeg.sh - build a minimal, LGPL-only FFmpeg for biu-audio-engine.
#
# The engine only needs to demux and decode the MVP audio formats.  This script
# downloads the pinned upstream FFmpeg release tarball (or reuses --source-dir),
# configures a static, decoder-only build with no GPL and no nonfree
# components, and installs it under engine/third_party/ffmpeg/out (override
# with --prefix).  The engine's CMake build finds it through pkg-config.
#
# ---------------------------------------------------------------------------
# Source and license
# ---------------------------------------------------------------------------
# Upstream:  https://ffmpeg.org/  (release tarball/https://ffmpeg.org/releases/)
# Pinned:    FFmpeg 7.1.1
# Tarball:   https://ffmpeg.org/releases/ffmpeg-7.1.1.tar.xz
# SHA-256:   733984395e0dbbe5c046abda2dc49a5544e7e0e1e2366bba849222ae9e3a03b1
# License:   FFmpeg core libraries (libavformat, libavcodec, libavutil,
#            libswresample) are LGPL-2.1-or-later by default.  This script
#            explicitly passes --disable-gpl, --disable-nonfree and
#            --disable-version3, so the result stays under LGPL-2.1-or-later
#            (no GPL, no "nonfree" components, no LGPLv3-only parts).
#            See the FFmpeg source's LICENSE.md and COPYING.LGPLv2.1.
#
# If you redistribute binaries linked against this static FFmpeg, LGPL
# obligations apply: provide the license text and corresponding FFmpeg source,
# and preserve the user's ability to relink with a modified FFmpeg.  This
# script is a build helper, not legal advice.
#
# ---------------------------------------------------------------------------
# Components enabled (everything else is disabled)
# ---------------------------------------------------------------------------
#   libraries : libavformat, libavcodec, libavutil, libswresample
#   protocols : file (local paths only; no network)
#   demuxers  : mov (M4A/MP4: AAC, ALAC), mp3, flac, wav, ogg (Vorbis),
#               aiff, aac (raw ADTS)
#   decoders  : aac, alac, flac, mp3 + mp3float, vorbis,
#               pcm_s8/u8/s16le/s16be/s24le/s24be/s32le/s32be/f32le/f32be/f64le/f64be
#               (WAV and AIFF PCM variants)
#   parsers   : aac, mpegaudio, flac, vorbis
#   programs  : none (no ffmpeg/ffprobe CLI), docs and debug info disabled
#
# Usage:
#   engine/scripts/build-ffmpeg.sh [options]
#
# Options:
#   --source-dir DIR   Use an existing FFmpeg 7.1.1 source tree (download and
#                      checksum are skipped; configure still runs).
#   --work-dir DIR     Directory for the tarball, extraction and build tree
#                      (default: engine/third_party/ffmpeg).
#   --prefix DIR       Installation prefix (default: <work-dir>/out).
#   --clean            Remove the build tree and install prefix before building.
#   -h, --help         Show this help.
#
# Environment:
#   FFMPEG_VERSION         Default 7.1.1.  A different version requires
#                          FFMPEG_SHA256 to be set as well.
#   FFMPEG_SHA256          Expected tarball SHA-256.
#   FFMPEG_URL             Override the download URL.
#   FFMPEG_WORK_DIR        Same as --work-dir.
#   FFMPEG_INSTALL_PREFIX  Same as --prefix.
#   JOBS                   Parallel make jobs (default: CPU count).
#
# After a successful build:
#   export PKG_CONFIG_PATH="<prefix>/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
#   cmake -S engine -B engine/build -DCMAKE_BUILD_TYPE=Release
#   cmake --build engine/build -j"$JOBS"

set -euo pipefail

DEFAULT_VERSION="7.1.1"
DEFAULT_SHA256="733984395e0dbbe5c046abda2dc49a5544e7e0e1e2366bba849222ae9e3a03b1"

die() {
  echo "build-ffmpeg: error: $*" >&2
  exit 1
}

log() {
  echo "==> $*"
}

usage() {
  sed -n '/^# Usage:/,/^#   cmake --build engine\/build/p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENGINE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

FFMPEG_VERSION="${FFMPEG_VERSION:-$DEFAULT_VERSION}"
if [ -z "${FFMPEG_SHA256:-}" ]; then
  if [ "$FFMPEG_VERSION" != "$DEFAULT_VERSION" ]; then
    die "FFMPEG_SHA256 must be set when FFMPEG_VERSION is overridden (pinned version is $DEFAULT_VERSION)"
  fi
  FFMPEG_SHA256="$DEFAULT_SHA256"
fi
FFMPEG_URL="${FFMPEG_URL:-https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz}"

WORK_DIR="${FFMPEG_WORK_DIR:-$ENGINE_DIR/third_party/ffmpeg}"
PREFIX="${FFMPEG_INSTALL_PREFIX:-}"
SOURCE_DIR=""
CLEAN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --source-dir)
      [ $# -ge 2 ] || die "--source-dir requires a directory"
      SOURCE_DIR="$2"
      shift 2
      ;;
    --work-dir)
      [ $# -ge 2 ] || die "--work-dir requires a directory"
      WORK_DIR="$2"
      shift 2
      ;;
    --prefix)
      [ $# -ge 2 ] || die "--prefix requires a directory"
      PREFIX="$2"
      shift 2
      ;;
    --clean)
      CLEAN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "unknown option '$1' (try --help)"
      ;;
  esac
done

[ -n "$WORK_DIR" ] || die "work directory must not be empty"
if [ -z "$PREFIX" ]; then
  PREFIX="$WORK_DIR/out"
fi
# Make the paths absolute, normalising any relative input.
mkdir -p "$WORK_DIR"
WORK_DIR="$(cd "$WORK_DIR" && pwd)"
mkdir -p "$(dirname "$PREFIX")"
PREFIX="$(cd "$(dirname "$PREFIX")" && pwd)/$(basename "$PREFIX")"
[ -n "$PREFIX" ] || die "install prefix must not be empty"
case "$PREFIX" in
  /) die "refusing to use / as install prefix" ;;
esac
BUILD_DIR="$WORK_DIR/build"

if [ "$CLEAN" -eq 1 ]; then
  log "Removing $BUILD_DIR and $PREFIX"
  rm -rf "$BUILD_DIR" "$PREFIX"
fi

find_tool() {
  local name
  for name in "$@"; do
    if command -v "$name" >/dev/null 2>&1; then
      command -v "$name"
      return 0
    fi
  done
  return 1
}

sha256_of() {
  local file="$1"
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$file" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$file" | awk '{print $1}'
  else
    die "neither shasum nor sha256sum is available to verify the tarball"
  fi
}

verify_tarball() {
  local file="$1" actual
  actual="$(sha256_of "$file")"
  if [ "$actual" != "$FFMPEG_SHA256" ]; then
    die "SHA-256 mismatch for $file: expected $FFMPEG_SHA256, got $actual"
  fi
  log "SHA-256 verified: $actual"
}

mkdir -p "$WORK_DIR"

if [ -n "$SOURCE_DIR" ]; then
  SOURCE_DIR="$(cd "$SOURCE_DIR" && pwd)"
  [ -x "$SOURCE_DIR/configure" ] || die "$SOURCE_DIR does not look like an FFmpeg source tree (configure not found)"
  SRC="$SOURCE_DIR"
  log "Using existing FFmpeg source tree: $SRC"
else
  TARBALL="$WORK_DIR/ffmpeg-${FFMPEG_VERSION}.tar.xz"
  if [ ! -f "$TARBALL" ]; then
    log "Downloading $FFMPEG_URL"
    if command -v curl >/dev/null 2>&1; then
      curl -fL --retry 3 --retry-delay 2 -o "$TARBALL.part" "$FFMPEG_URL"
    elif command -v wget >/dev/null 2>&1; then
      wget -O "$TARBALL.part" "$FFMPEG_URL"
    else
      die "curl or wget is required to download FFmpeg"
    fi
    mv "$TARBALL.part" "$TARBALL"
  else
    log "Using cached tarball: $TARBALL"
  fi
  verify_tarball "$TARBALL"

  log "Extracting FFmpeg $FFMPEG_VERSION"
  rm -rf "$WORK_DIR/src/ffmpeg-${FFMPEG_VERSION}"
  mkdir -p "$WORK_DIR/src"
  tar -xJf "$TARBALL" -C "$WORK_DIR/src"
  SRC="$WORK_DIR/src/ffmpeg-${FFMPEG_VERSION}"
  [ -x "$SRC/configure" ] || die "extracted source tree is missing configure"
fi

if [ -z "${JOBS:-}" ]; then
  JOBS="$(getconf _NPROCESSORS_ONLN 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)"
fi
case "$JOBS" in
  ''|*[!0-9]*) die "JOBS must be a positive integer" ;;
esac

MAKE_BIN="$(find_tool gmake make)" || die "make is required"
CC_BIN="${CC:-$(find_tool cc clang gcc || true)}"
[ -n "$CC_BIN" ] || die "a C compiler (cc/clang/gcc) is required; set CC"

mkdir -p "$BUILD_DIR"
cd "$BUILD_DIR"

CONFIGURE_ARGS=(
  --prefix="$PREFIX"
  --enable-static
  --disable-shared
  --enable-pic
  --disable-gpl
  --disable-nonfree
  --disable-version3
  --disable-programs
  --disable-doc
  --disable-debug
  --disable-avdevice
  --disable-avfilter
  --disable-postproc
  --disable-network
  --disable-autodetect
  --disable-everything
  --enable-protocol=file
  --enable-demuxer=mov,mp3,flac,wav,ogg,aiff,aac
  --enable-decoder=mp3,mp3float,flac,alac,aac,vorbis,pcm_s8,pcm_u8,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f32be,pcm_f64le,pcm_f64be
  --enable-parser=aac,mpegaudio,flac,vorbis
  --enable-swresample
)
# FFmpeg's configure refuses to continue on x86 when nasm/yasm is missing
# instead of disabling the assembly optimizations by itself.
if ! command -v nasm >/dev/null 2>&1 && ! command -v yasm >/dev/null 2>&1; then
  log "nasm/yasm not found; building without x86 assembly optimizations"
  CONFIGURE_ARGS+=(--disable-x86asm)
fi

log "Configuring FFmpeg $FFMPEG_VERSION (static, LGPL-only, minimal components)"
CC="$CC_BIN" "$SRC/configure" "${CONFIGURE_ARGS[@]}"

log "Building with $JOBS job(s)"
"$MAKE_BIN" -j"$JOBS"

log "Installing to $PREFIX"
"$MAKE_BIN" install

[ -f "$PREFIX/lib/pkgconfig/libavcodec.pc" ] || die "install finished but libavcodec.pc was not found under $PREFIX/lib/pkgconfig"

log "FFmpeg $FFMPEG_VERSION (LGPL-2.1-or-later) installed to $PREFIX"
echo
echo "Use it from the engine build with:"
echo "  export PKG_CONFIG_PATH=\"$PREFIX/lib/pkgconfig\${PKG_CONFIG_PATH:+:\$PKG_CONFIG_PATH}\""
echo "  cmake -S \"$ENGINE_DIR\" -B \"$ENGINE_DIR/build\" -DCMAKE_BUILD_TYPE=Release"
echo "  cmake --build \"$ENGINE_DIR/build\" -j\"$JOBS\""
echo
echo "License: LGPL-2.1-or-later (no GPL, no nonfree components). See LICENSE.md and COPYING.LGPLv2.1 in the FFmpeg source tree."
