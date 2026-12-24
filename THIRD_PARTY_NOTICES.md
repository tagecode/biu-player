# Third-party notices

BiuPlayer itself is licensed under the MIT License (see `LICENSE`).

## Audio engine

The standalone `biu-audio-engine` process uses the following components.

### FFmpeg 7.1.1

- Libraries: `libavformat`, `libavcodec`, `libavutil`, `libswresample`
- License: LGPL-2.1-or-later. Release builds use a minimal static build configured
  with `--disable-gpl --disable-nonfree --disable-version3` by
  `engine/scripts/build-ffmpeg.sh`.
- Upstream source: <https://ffmpeg.org/releases/ffmpeg-7.1.1.tar.xz>
- License texts are distributed with the application under `licenses/ffmpeg/`.

The project's FFmpeg build intentionally excludes GPL, nonfree, and LGPLv3-only
components. Homebrew's FFmpeg is used only as a local development dependency; it
is not copied into release packages.

### miniaudio 0.11.26

- Dual-licensed under the Unlicense (public domain) or MIT No Attribution.
- License text: `licenses/miniaudio.LICENSE`.
- The engine uses only the shared-mode output backend and does not enable
  miniaudio decoding, encoding, generation, or resource management.

### nlohmann/json 3.12.0

- MIT License; license text: `licenses/nlohmann.MIT`.
- Used for the engine's newline-delimited JSON-RPC protocol.

## Application runtime

### chardet 2.2.0

- MIT License, copyright (C) 2024 Dmitry Shirokov.
- Used to detect the character encoding of external `.lrc` lyric files.
- Upstream: <https://github.com/runk/node-chardet>
- License text: `licenses/chardet.LICENSE`.

### fflate 0.8.4

- MIT License, copyright (c) 2026 Arjun Barrett.
- Used to create local diagnostics bundles.
- Upstream: <https://github.com/101arrowz/fflate>
- License text: `licenses/fflate.LICENSE`.

BiuPlayer distributes Electron (MIT), Chromium (BSD-3-Clause and other
licenses), Node.js (MIT), and third-party npm packages. Electron's own license
files are included by electron-builder with the packaged application. The
project's production npm dependencies retain their respective licenses; the
`pnpm-lock.yaml` file records exactly which versions are used.

## Brand assets

- The BiuPlayer application icon in `build/icon.svg` and its generated platform
  exports are original artwork for this project. The 「音」 glyph outline was
  converted from Noto Serif CJK SC Black, copyright © 2017–2024 Adobe
  (<http://www.adobe.com/>). Noto is a trademark of Google Inc. The font
  software itself is not redistributed.
- Noto Serif CJK SC Black is licensed under the SIL Open Font License,
  Version 1.1. License text: `licenses/noto-serif-cjk.OFL`; upstream:
  <https://github.com/notofonts/noto-cjk>.

This file is a notice and build record, not legal advice. The authoritative
license text for each component is the license shipped with that component's
source or package.
