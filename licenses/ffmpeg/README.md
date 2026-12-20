# FFmpeg license and source information

BiuPlayer release builds ship `biu-audio-engine`, which statically links a
minimal FFmpeg 7.1.1 build (libavformat, libavcodec, libavutil, libswresample)
configured by `engine/scripts/build-ffmpeg.sh` with:

- `--disable-gpl`
- `--disable-nonfree`
- `--disable-version3`
- `--disable-programs`
- `--disable-doc`
- `--disable-avdevice`
- `--disable-avfilter`
- `--disable-swscale`

The resulting libraries are licensed under LGPL-2.1-or-later. The applicable
license texts are in this directory as `COPYING.LGPLv2.1` and
`COPYING.LGPLv3`.

Corresponding FFmpeg source is available from
<https://ffmpeg.org/releases/ffmpeg-7.1.1.tar.xz> and can be rebuilt with the
exact configure options in `engine/scripts/build-ffmpeg.sh`. The script is part
of the source distribution of BiuPlayer and writes its output to
`engine/third_party/ffmpeg/`. The engine is a separate executable and can be
relinked against a modified FFmpeg build using the same CMake toolchain and
`PKG_CONFIG_PATH` shown in `engine/README.md`.
