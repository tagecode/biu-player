# Vendored third-party sources

These files are checked into the repository so the audio engine builds without
a package manager and without network access. Only the files listed here are
vendored; nothing in this directory is patched after download.

## miniaudio 0.11.26

Upstream project: <https://github.com/mackron/miniaudio> (tag `0.11.26`)

| File                    | Upstream URL                                                              | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `miniaudio/miniaudio.h` | <https://raw.githubusercontent.com/mackron/miniaudio/0.11.26/miniaudio.h> | `6b376c7fbb1352ba1e0e432ab66069b335ea9405e45cb6c30b97ef0f3c9c3e0e` |
| `miniaudio/LICENSE`     | <https://raw.githubusercontent.com/mackron/miniaudio/0.11.26/LICENSE>     | `457f1b500e0adf6bc059edddfa78a2f62012e7c3bb43476c20e0bd23b25ba0eb` |
| `miniaudio/README.md`   | <https://raw.githubusercontent.com/mackron/miniaudio/0.11.26/README.md>   | `3189aa9039ba073fab747948435e0fa5e279a32384c311ac87e9ff970eef037e` |

License: dual-licensed, **public domain (The Unlicense) OR MIT No Attribution
(MIT-0)** — the author's choice, see `miniaudio/LICENSE`. Both are permissive
and impose no attribution or source-disclosure obligations on BiuPlayer.

The engine compiles the implementation exactly once, in
`src/miniaudio_output.cpp`, with `MA_NO_DECODING`, `MA_NO_ENCODING`,
`MA_NO_GENERATION` and `MA_NO_RESOURCE_MANAGER` defined so no miniaudio
decoders or generators are linked. miniaudio is used only as the real-time
output backend (CoreAudio on macOS, and the native shared-mode backends on
Linux/Windows); decoding is done by FFmpeg.

## nlohmann/json 3.12.0

Upstream project: <https://github.com/nlohmann/json> (tag `v3.12.0`)

| File                   | Upstream URL                                                          | SHA-256                                                            |
| ---------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `nlohmann/json.hpp`    | <https://github.com/nlohmann/json/releases/download/v3.12.0/json.hpp> | `aaf127c04cb31c406e5b04a63f1ae89369fccde6d8fa7cdda1ed4f32dfc5de63` |
| `nlohmann/LICENSE.MIT` | <https://raw.githubusercontent.com/nlohmann/json/v3.12.0/LICENSE.MIT> | `46a65cffd1ea955132d95a8dd921640714a8d6b537d2e4e482d31145ae95b603` |

License: MIT, see `nlohmann/LICENSE.MIT`.

Used for JSON-RPC request parsing and event/response serialization. Only the
single-header `json.hpp` is vendored.

## Verifying a re-download

```sh
shasum -a 256 engine/third_party/miniaudio/miniaudio.h \
              engine/third_party/miniaudio/LICENSE \
              engine/third_party/miniaudio/README.md \
              engine/third_party/nlohmann/json.hpp \
              engine/third_party/nlohmann/LICENSE.MIT
```

The hashes were re-checked against the upstream URLs above when this file was
written (2026-12-20).
