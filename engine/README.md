# BiuPlayer audio engine

`biu-audio-engine` is a standalone C++20 process that decodes audio files with
FFmpeg and plays them to the system's **shared-mode** output device (miniaudio).
The Electron app talks to it over stdio using newline-delimited JSON-RPC.
No Chromium or Node audio code is involved.

Scope is the MVP engine (T0-05 / T0-06 / T0-07 / T1-01 in `docs/Mvp.md`):

- local file playback of MP3, FLAC, WAV, AAC, M4A (AAC or ALAC), OGG Vorbis and AIFF
- open by content probe (never by file extension)
- streaming decode thread -> bounded ring buffer -> output pull callback, so a
  track is never loaded fully into memory
- fixed output stream: interleaved **S16, 48 kHz, stereo**; the decoder converts
  per track with swresample, so the output device is not torn down on track changes
- shared output only: play / pause / stop / seek / volume / mute, ~200 ms position
  events, end-of-stream and structured error events
- device enumeration and selection, with fallback to the system default when the
  selected device disappears
- null output backend for tests/CI (`BIU_AUDIO_NULL=1`)

Out of scope: DSP/EQ, exclusive or bit-perfect output, DSD, gapless playback,
video, playlists, remote/network sources.

## Layout

```
engine/
  CMakeLists.txt
  src/
    main.cpp              entry point, environment, FFmpeg log level
    engine.{h,cpp}        transport state, decoder thread, ring buffer, commands/events
    decoder.{h,cpp}       FFmpeg C API decoder + swresample
    audio_output.h        AudioOutput abstraction
    miniaudio_output.cpp  real shared-mode backend (miniaudio, single TU)
    null_output.cpp       null backend: enumerates 2 fake devices, paced like a device
    protocol.{h,cpp}      stdio JSON-RPC framing and dispatch loop
    log.h                 stderr logging (never stdout)
  tests/
    test_decoder.cpp      CTest unit tests (decoder, probe, seek, corrupt input)
    e2e/smoke_test.py     CTest end-to-end smoke test (stdlib only)
  third_party/
    miniaudio/            miniaudio.h 0.11.26 + LICENSE + README
    nlohmann/             json.hpp 3.12.0 + LICENSE.MIT
    README.md             pinned upstream URLs, versions and SHA-256 checksums
  scripts/build-ffmpeg.sh minimal LGPL static FFmpeg build
```

## Requirements

- CMake >= 3.20, a C++20 compiler (tested with Apple Clang 21 / Xcode toolchain)
- FFmpeg **development libraries** discoverable through pkg-config:
  `libavformat`, `libavcodec`, `libavutil`, `libswresample` (tested with 7.1.1:
  libavformat 61.7.100, libavcodec 61.19.101, libavutil 59.39.100,
  libswresample 5.3.100). On macOS with Homebrew: `brew install ffmpeg pkg-config`.
- macOS frameworks linked for the miniaudio CoreAudio backend: CoreFoundation,
  CoreAudio, AudioToolbox (the Linux/BSD build links `dl` and `m` and miniaudio
  loads PulseAudio/ALSA/JACK at runtime).
- Python 3 (stdlib only) for the e2e test. An `ffmpeg` CLI on `PATH` is optional
  and only used by the e2e test to generate FLAC/MP3/OGG/M4A/AIFF fixtures.
- The vendored headers are in `third_party/`; the build needs no network access.

## Build and run

```sh
cmake -S engine -B engine/build -DCMAKE_BUILD_TYPE=Release
cmake --build engine/build -j8
./engine/build/biu-audio-engine
```

Environment variables:

| Variable                                         | Effect                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `BIU_AUDIO_NULL=1`                               | Use the null output backend instead of real devices (any of `1`, `true`, `yes`; case-insensitive for `true`). |
| `BIU_AUDIO_LOG=debug\|info\|warn\|error\|silent` | stderr log level. Default `info`. Logs never go to stdout.                                                    |

Enable the tests with `-DBIU_BUILD_TESTS=ON` (the default). Run them with:

```sh
ctest --test-dir engine/build --output-on-failure
# or individually:
./engine/build/test_decoder
BIU_AUDIO_NULL=1 python3 engine/tests/e2e/smoke_test.py \
  --engine engine/build/biu-audio-engine --ffmpeg "$(command -v ffmpeg)"
```

The e2e test takes roughly 20 s (playback is real time, paced by the null
backend). It generates its own WAV/FLAC/MP3/OGG/M4A/AIFF fixtures in a temporary
directory and checks the protocol, transport, device, error and format paths.

## Using a self-built static FFmpeg

`scripts/build-ffmpeg.sh` builds a minimal LGPL FFmpeg (decoders, demuxers and
parsers needed by the engine only) and installs it to
`engine/third_party/ffmpeg/out`. Point pkg-config at it, then build in a fresh
directory:

```sh
engine/scripts/build-ffmpeg.sh
export PKG_CONFIG_PATH="$PWD/engine/third_party/ffmpeg/out/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
cmake -S engine -B engine/build-static -DCMAKE_BUILD_TYPE=Release
cmake --build engine/build-static -j8
```

To reuse an FFmpeg source tree you already have, pass
`--source-dir /path/to/ffmpeg-7.1.1`; the script still verifies/configures and
installs into `engine/third_party/ffmpeg/out`. Run `scripts/build-ffmpeg.sh --help`
for the other options.

## Protocol

Transport: the engine reads **one UTF-8 JSON object per line** from stdin and
writes **one JSON object per line** (no pretty printing, no extra whitespace) to
stdout. `\r` characters are ignored, so CRLF works. Blank lines are ignored.
Lines longer than 1 MiB are consumed and rejected with `messageTooLarge`; the
request line buffer never grows past the limit. Batch requests (`[...]`) are not
supported. Anything that is not an object is `invalidRequest`.

- **Requests** are `{"id": <string|integer|null>, "method": "<name>", "params": {...}}`.
  `params` is optional and defaults to `{}`; if present it must be an object or
  the response is `invalidParams`.
- **Responses** carry the JSON-RPC 2.0 envelope
  `{"jsonrpc":"2.0","id":<same id>,"result":{...}}` or
  `{"jsonrpc":"2.0","id":<same id>,"error":{"code":"...","message":"...","details":{...}}}`
  (`details` is omitted when empty). Error codes are camelCase **strings**, not
  numeric JSON-RPC codes.
- A request **without `id`** is a notification: it is executed but produces no
  response (events it causes are still emitted). Use `id: null` only if you want
  a response with a null id; an id of another type (object, array, boolean,
  float) is rejected with `invalidRequest` and id `null`.
- **Events** use the node-style shape `{"event":"<name>","data":{...}}` (no
  `jsonrpc` or `id` fields). All stdout output is serialized by a single writer
  thread, so every line is complete and messages never interleave.
- Protocol-level failures (malformed JSON, missing `method`, non-object request,
  oversize line) are answered with `"id": null` and are not fatal.
- The engine exits with status 0 when stdin closes (EOF), when `shutdown` is
  received, or on SIGTERM/SIGINT. The `shutdown` response is written before exit.
- Unknown methods return `methodNotFound`; malformed or mistyped parameters
  return `invalidParams`. The process does not crash on malformed input.

### Ready handshake

The first message on stdout is always `ready`:

```json
{
  "event": "ready",
  "data": {
    "protocolVersion": 1,
    "engineVersion": "0.1.0",
    "backend": "null",
    "ffmpegVersion": "7.1.1",
    "miniaudioVersion": "0.11.26",
    "output": {
      "backend": "null",
      "available": true,
      "deviceId": "null-default",
      "deviceName": "Null Output (test default)",
      "selectedDeviceId": null,
      "sampleRate": 48000,
      "channels": 2,
      "format": "s16"
    }
  }
}
```

`protocolVersion` is currently `1` (`kProtocolVersion` in `src/engine.h`).
Clients should check it and refuse to talk to an engine with a different
version. `backend` is `"miniaudio"` or `"null"`.

If the output opened, `outputFormatChanged` follows immediately:

```json
{
  "event": "outputFormatChanged",
  "data": {
    "sampleRate": 48000,
    "channels": 2,
    "format": "s16",
    "backend": "null",
    "deviceId": "null-default",
    "deviceName": "Null Output (test default)"
  }
}
```

If no output device could be opened at startup the engine still becomes ready
with `output.available` false. The monitor thread keeps retrying; if the output
stays unavailable it emits one `error` event with `code:"outputUnavailable"`
(and later a `deviceChanged` event when a device appears). Playback commands
also retry opening the output.

### Commands

| Method             | Params                  | Result                                                                                                                                | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `open`             | `{"path": "/abs/file"}` | track object (below)                                                                                                                  | Probes by content. On success replaces the current track, stops playback, seeks to 0 and emits `stateChanged` (`stopped`). Does not start playback. On failure the previous track stays loaded, the response is an error and an `error` event is emitted with `source:"open"`.                                                                                                                                                                                               |
| `play`             | none                    | `{"state":"playing"}`                                                                                                                 | Requires a track (`noTrack`). Resumes from paused, or starts from the current position. If stopped at end-of-stream or after a failed attempt, restarts from 0. Fails with `outputUnavailable` if no device can be opened. Emits `stateChanged`.                                                                                                                                                                                                                             |
| `pause`            | none                    | `{"state":"playing\|paused\|stopped\|idle"}`                                                                                          | Only changes `playing` -> `paused`; otherwise idempotent. Emits `stateChanged` only on a change.                                                                                                                                                                                                                                                                                                                                                                             |
| `stop`             | none                    | `{"state":"stopped","positionMs":0}` (or `{"state":"idle"}` with no track)                                                            | Stops playback, seeks the decoder to 0 and emits `stateChanged` if the state changed. Keeps the track loaded.                                                                                                                                                                                                                                                                                                                                                                |
| `seek`             | `{"ms": 1234}`          | `{"positionMs":1234,"durationMs":2000}`                                                                                               | Requires a track. Finite number; clamped to `[0, duration]` when the duration is known. Works in playing, paused and stopped states and does not change the state. Emits `position` for the new position. Returns `seekFailed` if the container/codec cannot seek.                                                                                                                                                                                                           |
| `setVolume`        | `{"volume": 0.8}`       | `{"volume":0.8}`                                                                                                                      | Number; clamped to `[0, 1]`. No event. Applied as a software gain in the ring-buffer pull callback, so it takes effect immediately, including while paused.                                                                                                                                                                                                                                                                                                                  |
| `setMute`          | `{"muted": true}`       | `{"muted":true}`                                                                                                                      | Boolean. No event. Mute is applied after volume.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `enumerateDevices` | none                    | `{"backend":"...","selectedDeviceId":null\|"id","currentDeviceId":null\|"id","devices":[{"id":"...","name":"...","isDefault":true}]}` | `selectedDeviceId` is the device requested by `selectDevice` (null = system default). `currentDeviceId` is the device actually open (null if none). Enumeration is safe while a device is open.                                                                                                                                                                                                                                                                              |
| `selectDevice`     | `{"id": "device-id"}`   | `{"deviceId":"...","deviceName":"...","fallback":false,"previousDeviceId":"..."}`                                                     | Reopens the output on that device. Unknown id -> `deviceNotFound`. If the device is listed but cannot be opened, the engine falls back to the system default and returns `fallback:true` (and clears the selection back to default). If even the fallback fails, the previous device is reopened where possible and `outputOpenFailed` is returned. Emits `deviceChanged` (`reason:"selected"` or `"fallback"`). Works while playing (playback continues on the new device). |
| `getState`         | none                    | state object (below)                                                                                                                  | Snapshot; no event.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `shutdown`         | none                    | `{"ok":true}`                                                                                                                         | Response is flushed, then the process exits 0.                                                                                                                                                                                                                                                                                                                                                                                                                               |

Track object returned by `open` and embedded in state:

```json
{
  "path": "/tmp/song.wav",
  "durationMs": 2000,
  "sampleRate": 44100,
  "channels": 2,
  "codec": "pcm_s16le",
  "container": "wav",
  "probeFormat": "wav",
  "bitRate": 1411200,
  "sourceFormat": "pcm_s16le/44100Hz/2ch",
  "outputFormat": { "sampleRate": 48000, "channels": 2, "format": "s16" }
}
```

`sampleRate`, `channels`, `codec` and `sourceFormat` describe the source stream;
`container` (and `probeFormat`) is the FFmpeg demuxer chosen by content. For M4A
the container is `mov,mp4,m4a,3gp,3g2,mj2`. `durationMs` is `0` when the
container gives no duration. `bitRate` is the container/stream bit rate in
bits/s (0 if unknown).

State object returned by `getState`:

```json
{"state":"playing","track":{...},"positionMs":410,"durationMs":2000,"volume":1.0,"muted":false,"output":{"backend":"null","available":true,"deviceId":"null-default","deviceName":"Null Output (test default)","selectedDeviceId":null,"sampleRate":48000,"channels":2,"format":"s16"},"protocolVersion":1}
```

`state` is one of `idle` (nothing loaded), `stopped` (track loaded, not
playing), `playing`, `paused`. `track` is `null` when idle. `positionMs` is the playback position, computed
from the output frames consumed from the ring buffer, and is reset to 0 on
`stop`, on `ended` and on `open`. The position advances only while playing and
is not changed by volume or mute.

### Events

| Event                       | Data                                                                                 | When                                                                                                                                                                                                                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`                     | `{protocolVersion, engineVersion, backend, ffmpegVersion, miniaudioVersion, output}` | Once, first message after start-up.                                                                                                                                                                                                                                                                                       |
| `outputFormatChanged`       | `{sampleRate, channels, format, backend, deviceId, deviceName}`                      | When the output first opens successfully (after `ready`, on a later recovery, or after `selectDevice` if unavailable before). The format is fixed at 48 kHz / stereo / s16.                                                                                                                                               |
| `stateChanged`              | `{state, positionMs, durationMs}`                                                    | On transport transitions (`open`, `play`, `pause`, `stop`, end-of-stream, fatal playback error).                                                                                                                                                                                                                          |
| `position`                  | `{positionMs, durationMs}`                                                           | Every ~200 ms while playing (`playing` state only), and immediately after a successful `seek`. Stops while paused.                                                                                                                                                                                                        |
| `ended`                     | `{reason:"eof", durationMs, positionMs:0}`                                           | Natural end of stream. Followed by `stateChanged` (`stopped`, position 0); the `position` timer stops because the state is no longer `playing`. The track stays loaded; `play` restarts from 0.                                                                                                                           |
| `error`                     | `{code, message, source, recoverable, fatal, details?}`                              | Decoder/output failures. `source` is `open`, `playback` or `output`. Open errors are `recoverable:true, fatal:false` and keep the previous track; playback errors are `recoverable:false, fatal:false` (the engine stays responsive and the transport goes to `stopped`). `details` may contain `path` and `ffmpegError`. |
| `deviceChanged`             | `{deviceId, deviceName, previousDeviceId, reason}`                                   | Output device opened or switched. `reason` is `initial`, `fallback`, `selected` or `device-lost`. `deviceId`/`deviceName` are null if the device is lost and no fallback could be opened.                                                                                                                                 |
| `position`/`ended` ordering | —                                                                                    | A decoder thread never emits events; it records completion flags and the transport thread emits `ended`/`stateChanged`.                                                                                                                                                                                                   |

### Error codes

| Code                | Meaning                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `parseError`        | The line was not valid JSON (protocol-level, `id:null`).                                                           |
| `messageTooLarge`   | The request line exceeded 1 MiB (protocol-level, `id:null`).                                                       |
| `invalidRequest`    | Not an object, missing/non-string `method`, or an unsupported `id` type (protocol-level; `id` echoed when usable). |
| `methodNotFound`    | Unknown command name.                                                                                              |
| `invalidParams`     | Missing or mistyped parameter, or non-finite number.                                                               |
| `internalError`     | Unexpected C++ exception while handling a command (the engine keeps running).                                      |
| `fileNotFound`      | The path does not exist or cannot be opened.                                                                       |
| `emptyFile`         | The file is zero bytes.                                                                                            |
| `unsupportedFormat` | No FFmpeg demuxer recognized the content.                                                                          |
| `corruptFile`       | The demuxer matched but stream information could not be read.                                                      |
| `noAudioStream`     | A container with no decodable audio stream.                                                                        |
| `unsupportedAudio`  | Audio codec not supported by this FFmpeg build, or invalid stream parameters/layout.                               |
| `decodeError`       | Decoding or resampling failed (also used for mid-playback corruption/truncation).                                  |
| `readError`         | Reading the file failed (I/O error).                                                                               |
| `seekFailed`        | The stream could not be seeked.                                                                                    |
| `noTrack`           | `play`/`pause`/`seek`/`stop` needing a track was called in `idle`.                                                 |
| `deviceNotFound`    | `selectDevice` was given an id that is not currently enumerated.                                                   |
| `outputOpenFailed`  | The selected device could not be opened and neither fallback nor restoring succeeded.                              |
| `outputUnavailable` | `play` could not open any output device.                                                                           |

### Example session

```text
S: {"event":"ready","data":{"protocolVersion":1,...}}
S: {"event":"outputFormatChanged","data":{...}}
C: {"id":1,"method":"open","params":{"path":"/tmp/sine.wav"}}
S: {"event":"stateChanged","data":{"state":"stopped","positionMs":0,"durationMs":2000}}
S: {"jsonrpc":"2.0","id":1,"result":{"path":"/tmp/sine.wav","durationMs":2000,...}}
C: {"id":2,"method":"play"}
S: {"event":"stateChanged","data":{"state":"playing","positionMs":0,"durationMs":2000}}
S: {"jsonrpc":"2.0","id":2,"result":{"state":"playing"}}
S: {"event":"position","data":{"positionMs":0,"durationMs":2000}}
S: {"event":"position","data":{"positionMs":210,"durationMs":2000}}
S: {"event":"position","data":{"positionMs":410,"durationMs":2000}}
C: {"id":3,"method":"seek","params":{"ms":1500}}
S: {"event":"position","data":{"positionMs":1500,"durationMs":2000}}
S: {"jsonrpc":"2.0","id":3,"result":{"positionMs":1500,"durationMs":2000}}
...
S: {"event":"ended","data":{"reason":"eof","durationMs":2000,"positionMs":0}}
S: {"event":"stateChanged","data":{"state":"stopped","positionMs":0,"durationMs":2000}}
C: {"id":4,"method":"shutdown"}
S: {"jsonrpc":"2.0","id":4,"result":{"ok":true}}
```

Because events and responses share one writer thread, a response may appear
before or after the events caused by the same command; clients should
correlate by `id` and treat state via events/`getState`, not by ordering.

## Decoder behavior

- `avformat_open_input` gets a probe buffer and empty format hint, so the
  container is always detected from content. A WAV file named `.mp3`, a file
  with no extension, and Unicode file names all open as WAV.
- Supported input content (with the system FFmpeg): MP3 (MPEG audio), FLAC,
  WAV (PCM), AAC (ADTS), M4A/MP4 (AAC and ALAC), OGG Vorbis, AIFF (PCM). AAC,
  MP3, FLAC and Vorbis decoders, MOV/MP4, WAV, AIFF, OGG, FLAC, MP3 and ADTS
  demuxers are the minimum set; `scripts/build-ffmpeg.sh` enables exactly those
  plus the PCM variants and parsers they need.
- Output is always interleaved S16 stereo at 48 kHz. If the source is already
  S16 stereo at 48 kHz, no resampler is allocated. Otherwise swresample
  converts sample format/rate and channel layout. Mono is upmixed with
  swresample's default equal-power matrix (-3 dB per channel); multichannel
  input is downmixed to stereo with the default matrix and clamped to S16.
- Seeking flushes the decoder and resampler, seeks to the audio stream
  timestamp before the target, and drops decoded frames before the target so
  position resumes at (or within about one frame of) the requested millisecond.
- Truncated/corrupt input: open-time failures map to `corruptFile` /
  `unsupportedFormat`; corruption discovered while decoding produces an `error`
  event (`source:"playback"`, `code:"decodeError"`) and the transport stops.
  Truncated-but-decodable files play what is available and end naturally.
- Memory is bounded: the decoder holds one packet/frame and a small converted
  sample buffer; the ring buffer is 2 s of stereo S16 (~384 KiB); the event
  queue is capped (100,000 messages, drops new events instead of growing).

## Output and device behavior

- Fixed stream format: S16, 48 kHz, stereo, shared mode. The engine never
  requests exclusive access and never changes the device sample rate.
- `enumerateDevices` on the miniaudio backend returns the system playback
  devices. An id is the hex encoding of miniaudio's `ma_device_id` (so its
  length depends on the platform's id type) and is opaque to clients; "default"
  flags are `isDefault` from miniaudio. An id is only valid while that device is
  enumerated, and the id of the currently open device is reported as
  `currentDeviceId`.
- `selectedDeviceId` is the user's chosen device. An empty/never-selected value
  means "system default", and a fallback to default clears the selection.
- If opening the selected device at `open`/`play` time fails, the engine opens
  the system default instead and emits `deviceChanged` with `reason:"fallback"`
  (`selectDevice` reports `fallback:true` in its result).
- **Device loss:** the miniaudio backend has a notification callback for device
  stop/removal, and a monitor thread also re-enumerates every 500 ms. When the
  active device disappears, the engine closes it, opens the system default,
  emits `deviceChanged` with `reason:"device-lost"`, and continues playback
  from the same buffered position. If no output can be opened, it emits
  `deviceChanged` with null device fields plus one `error` event
  (`code:"outputUnavailable"`, `recoverable:true`); the monitor keeps retrying
  every 500 ms and emits `deviceChanged` (`reason:"initial"` or `"fallback"`)
  when an output becomes available. Callback work is deferred to the monitor
  thread, never done on the audio thread.
- The null backend (`BIU_AUDIO_NULL=1`) enumerates two fake devices:
  `null-default` ("Null Output (test default)", default) and `null-alt`
  ("Null Output (test alternate)"). It accepts only those ids (empty id selects
  `null-default`), consumes samples in real time based on a wall clock, and
  never touches real audio hardware. It uses the same pull-callback path, ring
  buffer, position accounting and device-loss flow as the real backend, so it
  is suitable for deterministic CI tests.
- Volume and mute are applied in software in the ring-buffer pull callback
  (only buffered frames are scaled; the position counter counts frames that
  would have been played). There is no device volume control, no fade and no
  replay-gain/normalization.

## FFmpeg licensing notes

- The engine links against FFmpeg's `libavformat`, `libavcodec`, `libavutil`
  and `libswresample`. Upstream FFmpeg is LGPL-2.1-or-later by default (the
  core libraries; some optional components are GPL). This engine only uses the
  standard LGPL decoders/demuxers above and does not enable GPL or nonfree
  components.
- The Homebrew FFmpeg used for local development is a distributor build with
  its own configuration (it may contain GPL components such as x264). For
  release, use an FFmpeg build you control: `scripts/build-ffmpeg.sh` configures
  FFmpeg with `--disable-gpl --disable-nonfree` (explicitly no `--enable-gpl`,
  no `--enable-nonfree`), `--enable-static --disable-shared`, and only the
  needed decoders/demuxers/parsers. See the script header for the exact list
  and source details.
- If you redistribute binaries with statically linked LGPL FFmpeg, LGPL
  obligations still apply (include the license text, provide the corresponding
  source, and keep the ability to relink against a modified FFmpeg). Dynamic
  linking against a separately installed FFmpeg is the simpler distribution
  path. This document is not legal advice.
- Vendored components: miniaudio 0.11.26 (public domain / MIT-0),
  nlohmann/json 3.12.0 (MIT). Licenses and pinned URLs are in
  `third_party/README.md` and alongside the sources.

## Known limitations

- Only the fixed output format (48 kHz / S16 / stereo) and shared mode are
  implemented; no exclusive/bit-perfect mode, no native-rate output, and no
  device-level volume.
- No gapless playback; there is a small audible gap at track changes and the
  output stream does not overlap tracks.
- No crossfade, EQ, DSP, replay gain, ReplayGain tags, or visualizer tap.
- Format support depends on the FFmpeg build. With the minimal script build,
  WAV/AIFF files using ADPCM or other non-PCM codecs are rejected as
  `unsupportedAudio`; Opus, WMA, APE, DSD and video containers are not enabled.
  Durations for raw streams (e.g. ADTS AAC) may be estimated or 0; seeking in
  such streams can be approximate or fail.
- `pause`/`stop` while already paused/stopped are idempotent no-ops. There is
  no separate "resume" command (use `play`).
- The position is computed from frames consumed by the output callback, so it
  can lead the audible sound by up to the device buffer (a few tens of
  milliseconds) and is not sample-accurate. Position events are emitted every
  ~200 ms plus the timer's scheduling jitter; end-of-stream is detected once
  the ring buffer has drained and the decoder reached EOF, so `ended` arrives
  after the last frame has been handed to the output (silence may still be in
  the device buffer).
- Rapid successive `open`/`seek` commands are serialized by a control mutex;
  decoding happens on its own thread, and a seek waits for the current decode
  step to finish, so seeks during corrupted input can take a moment.
- Input paths are passed to FFmpeg as local file paths. There is no network
  protocol enabled by the minimal build, no playlist parsing, and no URL
  handling beyond what FFmpeg's `file` protocol accepts.
- The JSON-RPC parser accepts requests up to 1 MiB only; very large `params`
  are rejected even if otherwise valid.
- Protocol version is 1 and is not configurable; clients must accept the exact
  field set documented above (extra fields should be ignored by clients for
  forward compatibility).
