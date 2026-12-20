#!/usr/bin/env python3
"""End-to-end smoke test for the BiuPlayer C++ audio engine.

Runs the real `biu-audio-engine` executable with BIU_AUDIO_NULL=1 and drives it
exclusively over the newline-delimited JSON-RPC stdio protocol, exactly like the
Electron main process does.  Only the Python standard library is used.

The test covers:
  * readiness handshake and one-line JSON output
  * transport state machine: open, play, pause, stop, seek, replay, EOF
  * position events, pause freeze, ended/stateChanged ordering
  * volume/mute, device enumeration/selection and deviceChanged events
  * structured errors for missing/empty/corrupt files (RPC error + error event)
  * malformed JSON, unknown commands, invalid params, ids, notifications, CRLF
  * content probe independent of the file extension (incl. unicode file name)
  * clean exit on `shutdown` and on stdin close (T0-06)
  * if an ffmpeg CLI is available: FLAC/MP3/M4A(AAC)/M4A(ALAC)/OGG Vorbis/AIFF/
    raw AAC generation, open + decode-to-EOF through the null output, plus a
    truncated FLAC that must fail gracefully.

Exit code 0 means every check passed.
"""
import argparse
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import wave
from pathlib import Path

PROTOCOL_VERSION = 1
OUTPUT_RATE = 48000
OUTPUT_CHANNELS = 2
OUTPUT_FORMAT = "s16"
DEFAULT_TIMEOUT = 10.0

try:
    sys.stdout.reconfigure(line_buffering=True)
except AttributeError:  # pragma: no cover
    pass


def describe(value, limit=500):
    action = json.dumps(value, ensure_ascii=False, default=str)
    return action if len(action) <= limit else action[:limit] + "..."


# ---------------------------------------------------------------------------
# Engine process driver
# ---------------------------------------------------------------------------
class EngineProcess:
    """Spawns the engine and multiplexes stdout events/response lines."""

    def __init__(self, binary):
        env = dict(os.environ)
        env["BIU_AUDIO_NULL"] = "1"
        env.setdefault("BIU_AUDIO_LOG", "warn")
        self.proc = subprocess.Popen(
            [str(binary)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=env,
        )
        self._cond = threading.Condition()
        self._events = []
        self._responses = {}
        self._stdout_lines = []
        self._bad_lines = []
        self._stderr_lines = []
        self.stdout_closed = False
        self._next_id = 1
        self._stdout_thread = threading.Thread(target=self._read_stdout, name="engine-stdout", daemon=True)
        self._stderr_thread = threading.Thread(target=self._read_stderr, name="engine-stderr", daemon=True)
        self._stdout_thread.start()
        self._stderr_thread.start()

    # -- reader threads -----------------------------------------------------
    @staticmethod
    def _id_key(request_id):
        if request_id is None:
            return ("null", None)
        if isinstance(request_id, bool):
            return ("bool", request_id)
        if isinstance(request_id, int):
            return ("int", request_id)
        if isinstance(request_id, str):
            return ("str", request_id)
        return ("other", repr(request_id))

    def _read_stdout(self):
        try:
            for raw in self.proc.stdout:
                line = raw.rstrip("\n")
                with self._cond:
                    self._stdout_lines.append(line)
                try:
                    message = json.loads(line.strip())
                except json.JSONDecodeError as exc:
                    with self._cond:
                        self._bad_lines.append((line, f"invalid JSON: {exc}"))
                        self._cond.notify_all()
                    continue
                with self._cond:
                    if isinstance(message, dict) and isinstance(message.get("event"), str) and "id" not in message:
                        self._events.append((message["event"], message.get("data")))
                    elif isinstance(message, dict) and "id" in message:
                        self._responses[self._id_key(message["id"])] = message
                    else:
                        self._bad_lines.append((line, "not an event or response object"))
                    self._cond.notify_all()
        except Exception as exc:  # pragma: no cover - defensive
            with self._cond:
                self._bad_lines.append(("", f"stdout reader error: {exc}"))
        finally:
            with self._cond:
                self.stdout_closed = True
                self._cond.notify_all()

    def _read_stderr(self):
        try:
            for raw in self.proc.stderr:
                with self._cond:
                    self._stderr_lines.append(raw.rstrip("\n"))
        except Exception:  # pragma: no cover - defensive
            pass

    # -- sending ------------------------------------------------------------
    def send_raw(self, text):
        if self.proc.stdin is None or self.proc.stdin.closed:
            raise AssertionError("engine stdin is closed")
        try:
            self.proc.stdin.write(text + "\n")
            self.proc.stdin.flush()
        except (BrokenPipeError, OSError) as exc:
            raise AssertionError(f"failed to write to engine stdin (engine exit={self.proc.poll()}): {exc}")

    def send_json(self, message):
        self.send_raw(json.dumps(message, separators=(",", ":")))

    def request(self, method, params=None, request_id=None, timeout=DEFAULT_TIMEOUT):
        if request_id is None:
            request_id = self._next_id
            self._next_id += 1
        message = {"jsonrpc": "2.0", "id": request_id, "method": method}
        if params is not None:
            message["params"] = params
        self.send_json(message)
        return self.wait_response(request_id, timeout=timeout)

    # -- receiving ----------------------------------------------------------
    def wait_response(self, request_id, timeout=DEFAULT_TIMEOUT):
        """Waits for the response with the given id (None means JSON null id)."""
        key = self._id_key(request_id)
        deadline = time.monotonic() + timeout
        with self._cond:
            while True:
                if key in self._responses:
                    response = self._responses.pop(key)
                    break
                if self.stdout_closed:
                    raise AssertionError(
                        f"engine stdout closed while waiting for response id={request_id!r}; "
                        f"recent events={self.event_names_locked()[-8:]}"
                    )
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise AssertionError(
                        f"timed out after {timeout}s waiting for response id={request_id!r}; "
                        f"recent events={self.event_names_locked()[-8:]}"
                    )
                self._cond.wait(remaining)
        if response.get("jsonrpc") != "2.0":
            raise AssertionError(f"response is missing jsonrpc '2.0': {describe(response)}")
        if self._id_key(response.get("id")) != key:
            raise AssertionError(f"response id mismatch: expected {request_id!r}, got {describe(response)}")
        return response

    def take_response(self, request_id):
        """Non-blocking variant of wait_response (returns None when absent)."""
        with self._cond:
            return self._responses.pop(self._id_key(request_id), None)

    def event_mark(self):
        with self._cond:
            return len(self._events)

    def events_since(self, mark):
        with self._cond:
            return list(self._events[mark:])

    def event_names_locked(self):
        return [name for name, _ in self._events]

    def event_names(self):
        with self._cond:
            return self.event_names_locked()

    def wait_event(self, name, after=0, predicate=None, timeout=DEFAULT_TIMEOUT, description=""):
        """Waits for event `name` at index >= after; returns (data, event_index)."""
        deadline = time.monotonic() + timeout
        with self._cond:
            while True:
                for index in range(after, len(self._events)):
                    event_name, data = self._events[index]
                    if event_name == name and (predicate is None or predicate(data)):
                        return data, index
                if self.stdout_closed:
                    raise AssertionError(
                        f"engine stdout closed while waiting for event '{name}'"
                        f"{' (' + description + ')' if description else ''}; "
                        f"events={self.event_names_locked()}"
                    )
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise AssertionError(
                        f"timed out after {timeout}s waiting for event '{name}'"
                        f"{' (' + description + ')' if description else ''}; "
                        f"recent events={self.event_names_locked()[-10:]}"
                    )
                self._cond.wait(remaining)

    def is_stdout_closed(self):
        with self._cond:
            return self.stdout_closed

    # -- process lifecycle --------------------------------------------------
    def wait_exit(self, timeout=8.0):
        try:
            code = self.proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            raise AssertionError(f"engine did not exit within {timeout}s")
        self.join_reader(timeout=3.0)
        return code

    def join_reader(self, timeout=3.0):
        self._stdout_thread.join(timeout)
        self._stderr_thread.join(timeout)

    def kill(self):
        if self.proc.poll() is None:
            try:
                self.proc.kill()
            except OSError:
                pass
        try:
            self.proc.wait(timeout=5.0)
        except Exception:  # pragma: no cover - defensive
            pass

    def bad_lines(self):
        with self._cond:
            return list(self._bad_lines)

    def raw_lines(self):
        with self._cond:
            return list(self._stdout_lines)

    def stderr_tail(self, count=25):
        with self._cond:
            return self._stderr_lines[-count:]


# ---------------------------------------------------------------------------
# Assertions
# ---------------------------------------------------------------------------
def expect_result(response, context="request"):
    if "result" not in response or "error" in response:
        raise AssertionError(f"{context}: expected a result, got {describe(response)}")
    return response["result"]


def expect_error(response, code=None, context="request"):
    if "error" not in response or "result" in response:
        raise AssertionError(f"{context}: expected an error, got {describe(response)}")
    error = response["error"]
    if not isinstance(error, dict):
        raise AssertionError(f"{context}: error must be an object, got {describe(response)}")
    if not isinstance(error.get("code"), str) or not error["code"]:
        raise AssertionError(f"{context}: error.code missing: {describe(error)}")
    if not isinstance(error.get("message"), str) or not error["message"]:
        raise AssertionError(f"{context}: error.message missing: {describe(error)}")
    if code is not None:
        allowed = {code} if isinstance(code, str) else set(code)
        if error["code"] not in allowed:
            raise AssertionError(
                f"{context}: expected error code in {sorted(allowed)}, got {error['code']!r} ({describe(error)})"
            )
    return error


def wait_position(engine, after, minimum=None, timeout=DEFAULT_TIMEOUT, description=""):
    predicate = (lambda data: data["positionMs"] >= minimum) if minimum is not None else None
    label = description or (f"position >= {minimum}ms" if minimum is not None else "position event")
    return engine.wait_event("position", after=after, predicate=predicate, timeout=timeout, description=label)


def wait_for_any(engine, names, after, timeout):
    deadline = time.monotonic() + timeout
    while True:
        for index, (name, data) in enumerate(engine.events_since(after), start=after):
            if name in names:
                return name, data, index
        if engine.is_stdout_closed():
            raise AssertionError(f"engine stdout closed while waiting for any of {names}")
        if time.monotonic() > deadline:
            raise AssertionError(
                f"timed out waiting for any of {names}; recent events={engine.event_names()[-8:]}"
            )
        time.sleep(0.02)


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------
def generate_tone_wav(path, seconds, sample_rate=OUTPUT_RATE, left_hz=440.0, right_hz=660.0, amplitude=0.3):
    frames = int(round(seconds * sample_rate))
    pcm = bytearray()
    for i in range(frames):
        t = i / sample_rate
        left = int(round(amplitude * 32767.0 * math.sin(2.0 * math.pi * left_hz * t)))
        right = int(round(amplitude * 32767.0 * math.sin(2.0 * math.pi * right_hz * t)))
        pcm += struct.pack("<hh", left, right)
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(OUTPUT_CHANNELS)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(bytes(pcm))


def list_ffmpeg_encoders(ffmpeg):
    try:
        proc = subprocess.run(
            [str(ffmpeg), "-hide_banner", "-encoders"], capture_output=True, text=True, timeout=30
        )
    except Exception:
        return None
    if proc.returncode != 0:
        return None
    found = set()
    for line in proc.stdout.splitlines():
        match = re.match(r"^\s*[A-Z.]{6}\s+(\S+)\s", line)
        if match:
            found.add(match.group(1))
    return found


def dump_diagnostics(engine):
    print("--- last engine stderr ---")
    for line in engine.stderr_tail(30):
        print("  " + line)
    print("--- last events ---")
    mark = max(0, engine.event_mark() - 12)
    for name, data in engine.events_since(mark):
        print(f"  {name}: {describe(data, 300)}")
    print("--- last stdout lines ---")
    for line in engine.raw_lines()[-8:]:
        print("  " + line[:400])


# ---------------------------------------------------------------------------
# Test phases
# ---------------------------------------------------------------------------
def run_checks(binary, ffmpeg, keep_temp=False):
    tmp = Path(tempfile.mkdtemp(prefix="biu_engine_e2e_"))
    two_sec = tmp / "two_seconds.wav"
    one_sec = tmp / "one_second.wav"
    generate_tone_wav(two_sec, 2.0)
    generate_tone_wav(one_sec, 1.0)

    empty_file = tmp / "empty.wav"
    empty_file.write_bytes(b"")
    corrupt_file = tmp / "corrupt.wav"
    corrupt_file.write_bytes(bytes((i * 73 + 41) % 251 for i in range(4096)))
    text_file = tmp / "not_audio.mp3"
    text_file.write_text("%PDF-1.4\nthis is definitely not audio\n", encoding="utf-8")
    disguised_file = tmp / "disguised_mp3.mp3"
    shutil.copyfile(one_sec, disguised_file)
    noext_file = tmp / "audio_without_extension"
    shutil.copyfile(one_sec, noext_file)
    unicode_file = tmp / "track with space \u00fcn\u00efcode.wav"
    shutil.copyfile(one_sec, unicode_file)
    missing_file = tmp / "missing.wav"

    ctx = {}
    engine = EngineProcess(binary)
    passed = []

    def run_phase(title, fn):
        print(f"[ RUN  ] {title}")
        try:
            fn()
        except AssertionError as exc:
            print(f"[FAIL] {title}: {exc}")
            dump_diagnostics(engine)
            raise
        passed.append(title)
        print(f"[PASS] {title}")

    # -- 1. startup / readiness handshake ----------------------------------
    def phase_startup():
        ready, index = engine.wait_event("ready", timeout=DEFAULT_TIMEOUT, description="readiness handshake")
        assert index == 0, f"'ready' must be the first protocol message, got event index {index} ({engine.event_names()})"
        assert isinstance(ready, dict), ready
        assert ready.get("protocolVersion") == PROTOCOL_VERSION, f"protocolVersion: {describe(ready)}"
        assert isinstance(ready.get("engineVersion"), str) and ready["engineVersion"], ready
        assert ready.get("backend") == "null", f"BIU_AUDIO_NULL=1 must select the null backend: {describe(ready)}"
        assert isinstance(ready.get("ffmpegVersion"), str) and ready["ffmpegVersion"], ready
        assert isinstance(ready.get("miniaudioVersion"), str) and ready["miniaudioVersion"], ready
        output = ready.get("output")
        assert isinstance(output, dict), ready
        assert output.get("available") is True, output
        assert isinstance(output.get("deviceId"), str) and output["deviceId"], output
        assert output.get("sampleRate") == OUTPUT_RATE and output.get("channels") == OUTPUT_CHANNELS, output
        assert output.get("format") == OUTPUT_FORMAT, output
        fmt, fmt_index = engine.wait_event(
            "outputFormatChanged", after=0, timeout=5.0, description="output format announcement"
        )
        assert fmt_index > index, "outputFormatChanged must follow ready"
        assert fmt.get("sampleRate") == OUTPUT_RATE and fmt.get("channels") == OUTPUT_CHANNELS, fmt
        assert fmt.get("format") == OUTPUT_FORMAT and fmt.get("backend") == "null", fmt
        assert fmt.get("deviceId") == output["deviceId"], fmt
        print(
            f"  ready: protocol={ready['protocolVersion']} engine={ready['engineVersion']} "
            f"backend={ready['backend']} ffmpeg={ready['ffmpegVersion']} miniaudio={ready['miniaudioVersion']}"
        )

    # -- 2. initial state and commands without a track ----------------------
    def phase_initial_state():
        state = expect_result(engine.request("getState"), "getState")
        assert state["state"] == "idle" and state["track"] is None, describe(state)
        assert state["positionMs"] == 0 and state["durationMs"] == 0, describe(state)
        assert state["volume"] == 1.0 and state["muted"] is False, describe(state)
        assert state["protocolVersion"] == PROTOCOL_VERSION, describe(state)
        output = state["output"]
        assert output["backend"] == "null" and output["available"] is True, output
        assert output["sampleRate"] == OUTPUT_RATE and output["channels"] == OUTPUT_CHANNELS, output
        assert output["format"] == OUTPUT_FORMAT, output
        expect_error(engine.request("play"), "noTrack", "play without a track")
        expect_error(engine.request("seek", {"ms": 10}), "noTrack", "seek without a track")
        assert expect_result(engine.request("pause"), "pause without a track") == {"state": "idle"}
        assert expect_result(engine.request("stop"), "stop without a track") == {"state": "idle"}

    # -- 3. open errors are structured and non-fatal ------------------------
    def phase_open_errors():
        cases = [
            (missing_file, {"fileNotFound"}),
            (empty_file, {"emptyFile"}),
            (corrupt_file, {"unsupportedFormat", "corruptFile"}),
            (text_file, {"unsupportedFormat", "corruptFile"}),
        ]
        for path, allowed in cases:
            mark = engine.event_mark()
            response = engine.request("open", {"path": str(path)})
            error = expect_error(response, allowed, f"open({path.name})")
            assert error.get("details", {}).get("path") == str(path), f"details.path: {describe(error)}"
            event, _ = engine.wait_event(
                "error",
                after=mark,
                timeout=3.0,
                predicate=lambda data, p=str(path): (
                    data.get("source") == "open" and data.get("details", {}).get("path") == p
                ),
                description=f"open error event for {path.name}",
            )
            assert event.get("code") == error["code"], f"event/response code mismatch: {describe(event)}"
            assert event.get("recoverable") is True and event.get("fatal") is False, describe(event)
            assert isinstance(event.get("message"), str) and event["message"], describe(event)
            state = expect_result(engine.request("getState"), "getState")
            assert state["state"] == "idle" and state["track"] is None, f"failed open changed state: {describe(state)}"
            print(f"  open error: {path.name} -> {error['code']}: {error['message']}")

    # -- 4. devices: enumerate, select, idempotence --------------------------
    def phase_devices():
        devices = expect_result(engine.request("enumerateDevices"), "enumerateDevices")
        assert devices["backend"] == "null", devices
        entries = devices["devices"]
        assert isinstance(entries, list) and len(entries) >= 2, f"null backend must list >= 2 devices: {describe(devices)}"
        for entry in entries:
            assert isinstance(entry.get("id"), str) and entry["id"], entry
            assert isinstance(entry.get("name"), str) and entry["name"], entry
            assert isinstance(entry.get("isDefault"), bool), entry
        defaults = [entry for entry in entries if entry["isDefault"]]
        assert len(defaults) == 1, f"exactly one default device expected: {describe(entries)}"
        default_device = defaults[0]
        alt_device = next(entry for entry in entries if not entry["isDefault"])
        assert devices["selectedDeviceId"] is None, f"no explicit selection before selectDevice: {describe(devices)}"
        assert devices["currentDeviceId"] == default_device["id"], f"engine should start on the default device: {describe(devices)}"
        ctx["default_device"] = default_device
        ctx["alt_device"] = alt_device
        ctx["device_count"] = len(entries)

        expect_error(engine.request("selectDevice", {"id": "no-such-device"}), "deviceNotFound", "selectDevice unknown")
        expect_error(engine.request("selectDevice", {"id": 42}), "invalidParams", "selectDevice non-string")
        expect_error(engine.request("selectDevice", {}), "invalidParams", "selectDevice missing id")

        mark = engine.event_mark()
        result = expect_result(engine.request("selectDevice", {"id": alt_device["id"]}), "selectDevice alt")
        assert result.get("deviceId") == alt_device["id"], result
        assert result.get("deviceName") == alt_device["name"], result
        assert result.get("fallback") is False, result
        assert result.get("previousDeviceId") == default_device["id"], result
        changed, _ = engine.wait_event(
            "deviceChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("deviceId") == alt_device["id"] and data.get("reason") == "selected",
            description="deviceChanged selected",
        )
        assert changed.get("previousDeviceId") == default_device["id"], changed
        assert changed.get("deviceName") == alt_device["name"], changed

        state = expect_result(engine.request("getState"), "getState")
        output = state["output"]
        assert output["available"] is True, output
        assert output["deviceId"] == alt_device["id"] and output["selectedDeviceId"] == alt_device["id"], output
        assert output["deviceName"] == alt_device["name"], output
        assert output["sampleRate"] == OUTPUT_RATE and output["channels"] == OUTPUT_CHANNELS, output
        assert output["format"] == OUTPUT_FORMAT, output

        again = expect_result(engine.request("enumerateDevices"), "enumerateDevices")
        assert again["currentDeviceId"] == alt_device["id"] and again["selectedDeviceId"] == alt_device["id"], again

        # Selecting the already active device is idempotent and emits no event.
        mark = engine.event_mark()
        same = expect_result(engine.request("selectDevice", {"id": alt_device["id"]}), "selectDevice same")
        assert same.get("deviceId") == alt_device["id"] and same.get("fallback") is False, same
        time.sleep(0.1)
        assert not any(name == "deviceChanged" for name, _ in engine.events_since(mark)), (
            "re-selecting the active device must not emit deviceChanged"
        )

        mark = engine.event_mark()
        back = expect_result(engine.request("selectDevice", {"id": default_device["id"]}), "selectDevice default")
        assert back.get("deviceId") == default_device["id"] and back.get("fallback") is False, back
        assert back.get("previousDeviceId") == alt_device["id"], back
        changed, _ = engine.wait_event(
            "deviceChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("deviceId") == default_device["id"] and data.get("reason") == "selected",
            description="deviceChanged default",
        )
        assert changed.get("previousDeviceId") == alt_device["id"], changed
        print(f"  devices: {ctx['device_count']} null devices, selection round-trip verified")

    # -- 5. open a real WAV track -------------------------------------------
    def phase_open_track():
        mark = engine.event_mark()
        track = expect_result(engine.request("open", {"path": str(two_sec)}), "open(two_seconds.wav)")
        assert track.get("path") == str(two_sec), track
        assert isinstance(track.get("durationMs"), int) and 1900 <= track["durationMs"] <= 2100, track
        assert track.get("sampleRate") == OUTPUT_RATE and track.get("channels") == OUTPUT_CHANNELS, track
        assert track.get("codec") == "pcm_s16le" and track.get("container") == "wav", track
        assert track.get("outputFormat") == {
            "sampleRate": OUTPUT_RATE,
            "channels": OUTPUT_CHANNELS,
            "format": OUTPUT_FORMAT,
        }, track
        changed, _ = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "stopped",
            description="stateChanged stopped after open",
        )
        assert changed.get("positionMs") == 0 and changed.get("durationMs") == track["durationMs"], changed
        state = expect_result(engine.request("getState"), "getState")
        assert state["state"] == "stopped" and state["track"] is not None, describe(state)
        assert state["track"]["path"] == str(two_sec), describe(state)
        assert state["positionMs"] == 0 and state["durationMs"] == track["durationMs"], describe(state)
        ctx["two_sec_duration"] = track["durationMs"]
        print(f"  track: duration={track['durationMs']}ms codec={track['codec']} container={track['container']}")

    # -- 6. play + position events ------------------------------------------
    def phase_playback():
        duration = ctx["two_sec_duration"]
        mark = engine.event_mark()
        play_result = expect_result(engine.request("play"), "play")
        assert play_result == {"state": "playing"}, play_result
        _, playing_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "playing",
            description="stateChanged playing",
        )
        positions = []
        cursor = playing_index
        for _ in range(3):
            data, cursor = wait_position(engine, cursor + 1, timeout=3.0, description="position during playback")
            positions.append(data)
        assert all(item["durationMs"] == duration for item in positions), positions
        values = [item["positionMs"] for item in positions]
        assert 0 <= values[0] < values[1] < values[2] < duration, f"positions must increase: {values}"
        gaps = [values[1] - values[0], values[2] - values[1]]
        assert all(100 <= gap <= 400 for gap in gaps), f"position cadence should be ~200ms, got gaps {gaps}"
        print(f"  positions: {values} (gaps {gaps} ms)")

    # -- 7. pause freeze, resume, ended, replay ------------------------------
    def phase_pause_resume():
        duration = ctx["two_sec_duration"]
        mark = engine.event_mark()
        pause_result = expect_result(engine.request("pause"), "pause")
        assert pause_result == {"state": "paused"}, pause_result
        paused_event, paused_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "paused",
            description="stateChanged paused",
        )
        paused_at = paused_event["positionMs"]
        assert 0 < paused_at < duration, f"unexpected paused position: {paused_at}"
        time.sleep(0.45)
        after = engine.events_since(paused_index + 1)
        assert not any(name in ("position", "ended") for name, _ in after), (
            f"paused engine must not advance or end: {describe(after)}"
        )
        state = expect_result(engine.request("getState"), "getState while paused")
        assert state["state"] == "paused", state["state"]
        assert abs(state["positionMs"] - paused_at) <= 30, (
            f"getState position moved while paused: {state['positionMs']} vs {paused_at}"
        )

        mark = engine.event_mark()
        play_result = expect_result(engine.request("play"), "play (resume)")
        assert play_result == {"state": "playing"}, play_result
        _, playing_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "playing",
            description="stateChanged playing (resume)",
        )
        data, _ = wait_position(
            engine, playing_index + 1, minimum=paused_at + 100, timeout=3.0, description="position after resume"
        )
        assert data["durationMs"] == duration, data
        ended, ended_index = engine.wait_event("ended", after=playing_index, timeout=6.0, description="ended after resume")
        assert ended.get("reason") == "eof", ended
        assert ended.get("durationMs") == duration and ended.get("positionMs") == 0, ended
        stopped_event, _ = engine.wait_event(
            "stateChanged",
            after=ended_index,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "stopped",
            description="stateChanged stopped after ended",
        )
        assert stopped_event.get("positionMs") == 0 and stopped_event.get("durationMs") == duration, stopped_event
        state = expect_result(engine.request("getState"), "getState after ended")
        assert state["state"] == "stopped" and state["positionMs"] == 0, describe(state)
        assert state["track"] is not None and state["track"]["path"] == str(two_sec), "track must stay loaded after EOF"
        print(f"  paused at {paused_at}ms without drift; resumed and reached ended (reason=eof)")

        # Playing after EOF restarts from the beginning.
        mark = engine.event_mark()
        assert expect_result(engine.request("play"), "replay after EOF") == {"state": "playing"}
        _, playing_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "playing",
            description="stateChanged playing (replay)",
        )
        data, _ = wait_position(engine, playing_index + 1, minimum=60, timeout=3.0, description="position after replay")
        assert 0 < data["positionMs"] < duration, f"replay should restart near 0: {data['positionMs']}"
        mark = engine.event_mark()
        stop_result = expect_result(engine.request("stop"), "stop after replay")
        assert stop_result == {"state": "stopped", "positionMs": 0}, stop_result
        stopped_event, _ = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "stopped",
            description="stateChanged stopped after replay stop",
        )
        assert stopped_event.get("positionMs") == 0, stopped_event

    # -- 8. stop semantics ---------------------------------------------------
    def phase_stop():
        duration = ctx["two_sec_duration"]
        mark = engine.event_mark()
        assert expect_result(engine.request("play"), "play") == {"state": "playing"}
        _, playing_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "playing",
            description="stateChanged playing",
        )
        wait_position(engine, playing_index + 1, minimum=150, timeout=3.0, description="position before stop")
        mark = engine.event_mark()
        stop_result = expect_result(engine.request("stop"), "stop")
        assert stop_result == {"state": "stopped", "positionMs": 0}, stop_result
        stopped_event, stopped_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "stopped",
            description="stateChanged stopped",
        )
        assert stopped_event.get("positionMs") == 0 and stopped_event.get("durationMs") == duration, stopped_event
        time.sleep(0.4)
        after = engine.events_since(stopped_index + 1)
        assert not any(name in ("position", "ended") for name, _ in after), (
            f"stopped engine must not emit transport events: {describe(after)}"
        )
        state = expect_result(engine.request("getState"), "getState after stop")
        assert state["state"] == "stopped" and state["positionMs"] == 0 and state["track"] is not None, describe(state)
        mark = engine.event_mark()
        assert expect_result(engine.request("stop"), "stop (already stopped)") == {"state": "stopped", "positionMs": 0}
        time.sleep(0.1)
        assert not any(name == "stateChanged" for name, _ in engine.events_since(mark)), (
            "repeated stop must not emit stateChanged"
        )

    # -- 9. seek -------------------------------------------------------------
    def phase_seek():
        duration = ctx["two_sec_duration"]
        expect_error(engine.request("seek"), "invalidParams", "seek without params")
        expect_error(engine.request("seek", {}), "invalidParams", "seek missing ms")
        expect_error(engine.request("seek", {"ms": "fast"}), "invalidParams", "seek non-numeric")
        expect_error(engine.request("seek", {"ms": None}), "invalidParams", "seek null")

        # 1) Seek while playing to 1500ms: jumps, plays the tail, ends naturally.
        mark = engine.event_mark()
        assert expect_result(engine.request("play"), "play") == {"state": "playing"}
        _, playing_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "playing",
            description="stateChanged playing",
        )
        wait_position(engine, playing_index + 1, minimum=120, timeout=3.0, description="position before seek")
        seek_mark = engine.event_mark()
        seek_result = expect_result(engine.request("seek", {"ms": 1500}), "seek(1500)")
        assert seek_result == {"positionMs": 1500, "durationMs": duration}, seek_result
        _, seek_position_index = engine.wait_event(
            "position",
            after=seek_mark,
            timeout=3.0,
            predicate=lambda data: data.get("positionMs") == 1500,
            description="position event for seek target",
        )
        ended, ended_index = engine.wait_event("ended", after=seek_mark, timeout=4.0, description="ended after seek(1500)")
        assert ended.get("reason") == "eof" and ended.get("durationMs") == duration, ended
        assert ended_index > seek_position_index, "ended must follow the seek position event"
        positions = [data["positionMs"] for name, data in engine.events_since(seek_mark) if name == "position"]
        assert positions == sorted(positions), f"positions after seek must be monotonic: {positions}"
        assert max(positions) >= 1600, f"expected playback to advance after seek(1500), got {positions}"
        engine.wait_event(
            "stateChanged",
            after=ended_index,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "stopped",
            description="stateChanged stopped after seek-ended",
        )
        print(f"  seek(1500) while playing: positions {positions}, ended naturally")

        # 2) Clamping of out-of-range targets while stopped.
        mark = engine.event_mark()
        assert expect_result(engine.request("seek", {"ms": -100}), "seek(-100)") == {
            "positionMs": 0,
            "durationMs": duration,
        }
        engine.wait_event(
            "position",
            after=mark,
            timeout=2.0,
            predicate=lambda data: data.get("positionMs") == 0,
            description="position event for clamped seek(-100)",
        )
        mark = engine.event_mark()
        assert expect_result(engine.request("seek", {"ms": 999999}), "seek(999999)") == {
            "positionMs": duration,
            "durationMs": duration,
        }
        engine.wait_event(
            "position",
            after=mark,
            timeout=2.0,
            predicate=lambda data: data.get("positionMs") == duration,
            description="position event for clamped seek(999999)",
        )
        state = expect_result(engine.request("getState"), "getState at end")
        assert state["state"] == "stopped" and state["positionMs"] == duration, describe(state)

        # 3) Seek while paused freezes at the target and resumes correctly.
        mark = engine.event_mark()
        assert expect_result(engine.request("seek", {"ms": 0}), "seek(0)") == {
            "positionMs": 0,
            "durationMs": duration,
        }
        engine.wait_event(
            "position",
            after=mark,
            timeout=2.0,
            predicate=lambda data: data.get("positionMs") == 0,
            description="position event for seek(0)",
        )
        mark = engine.event_mark()
        assert expect_result(engine.request("play"), "play") == {"state": "playing"}
        _, playing_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "playing",
            description="stateChanged playing",
        )
        wait_position(engine, playing_index + 1, minimum=120, timeout=3.0, description="position before pause")
        mark = engine.event_mark()
        assert expect_result(engine.request("pause"), "pause") == {"state": "paused"}
        _, paused_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "paused",
            description="stateChanged paused",
        )
        del paused_index
        mark = engine.event_mark()
        assert expect_result(engine.request("seek", {"ms": 700}), "seek(700) while paused") == {
            "positionMs": 700,
            "durationMs": duration,
        }
        engine.wait_event(
            "position",
            after=mark,
            timeout=2.0,
            predicate=lambda data: data.get("positionMs") == 700,
            description="position event for seek(700) while paused",
        )
        state = expect_result(engine.request("getState"), "getState after paused seek")
        assert state["state"] == "paused" and state["positionMs"] == 700, f"paused seek: {describe(state)}"
        time.sleep(0.35)
        state = expect_result(engine.request("getState"), "getState after paused seek wait")
        assert state["state"] == "paused" and state["positionMs"] == 700, f"paused seek moved: {describe(state)}"
        mark = engine.event_mark()
        assert expect_result(engine.request("play"), "play (after paused seek)") == {"state": "playing"}
        _, playing_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "playing",
            description="stateChanged playing",
        )
        ended, ended_index = engine.wait_event(
            "ended", after=playing_index, timeout=4.0, description="ended after paused seek resume"
        )
        assert ended.get("reason") == "eof" and ended.get("durationMs") == duration, ended
        positions = [data["positionMs"] for name, data in engine.events_since(mark) if name == "position"]
        assert positions and all(700 <= p <= duration for p in positions), f"positions after paused seek: {positions}"
        engine.wait_event(
            "stateChanged",
            after=ended_index,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "stopped",
            description="stateChanged stopped",
        )

    # -- 10. volume / mute ---------------------------------------------------
    def phase_volume_mute():
        assert expect_result(engine.request("setVolume", {"volume": 0.25}), "setVolume(0.25)") == {"volume": 0.25}
        state = expect_result(engine.request("getState"), "getState")
        assert abs(state["volume"] - 0.25) < 1e-9, state["volume"]
        assert expect_result(engine.request("setVolume", {"volume": 2}), "setVolume(2)") == {"volume": 1.0}
        assert expect_result(engine.request("setVolume", {"volume": -1}), "setVolume(-1)") == {"volume": 0.0}
        assert expect_result(engine.request("setVolume", {"volume": 0}), "setVolume(0)") == {"volume": 0.0}
        expect_error(engine.request("setVolume", {"volume": "loud"}), "invalidParams", "setVolume string")
        expect_error(engine.request("setVolume", {}), "invalidParams", "setVolume missing volume")
        expect_error(engine.request("setVolume"), "invalidParams", "setVolume without params")
        assert expect_result(engine.request("setMute", {"muted": True}), "setMute(true)") == {"muted": True}
        assert expect_result(engine.request("getState"), "getState")["muted"] is True
        assert expect_result(engine.request("setMute", {"muted": False}), "setMute(false)") == {"muted": False}
        expect_error(engine.request("setMute", {"muted": 1}), "invalidParams", "setMute numeric")
        expect_error(engine.request("setMute", {}), "invalidParams", "setMute missing muted")
        assert expect_result(engine.request("setVolume", {"volume": 1}), "setVolume(1)") == {"volume": 1.0}
        state = expect_result(engine.request("getState"), "getState")
        assert state["volume"] == 1.0 and state["muted"] is False, describe(state)

        # Muting during playback must not disturb the transport.
        mark = engine.event_mark()
        assert expect_result(engine.request("play"), "play") == {"state": "playing"}
        _, playing_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "playing",
            description="stateChanged playing",
        )
        expect_result(engine.request("setMute", {"muted": True}), "setMute(true) while playing")
        wait_position(engine, playing_index + 1, minimum=100, timeout=3.0, description="position while muted")
        state = expect_result(engine.request("getState"), "getState while muted")
        assert state["state"] == "playing" and state["muted"] is True, describe(state)
        mark = engine.event_mark()
        assert expect_result(engine.request("stop"), "stop") == {"state": "stopped", "positionMs": 0}
        engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "stopped",
            description="stateChanged stopped",
        )
        expect_result(engine.request("setMute", {"muted": False}), "setMute(false)")

    # -- 11. malformed input and protocol robustness -------------------------
    def phase_protocol():
        expect_result(engine.request("getState"), "getState before malformed input")

        engine.send_raw("{this is not json")
        response = engine.wait_response(None, timeout=3.0)
        expect_error(response, "parseError", "malformed JSON")
        assert response.get("id") is None, describe(response)
        expect_result(engine.request("getState"), "getState after malformed JSON")

        for raw in ("[]", "42", '"hello"', "null", "true", "{}"):
            engine.send_raw(raw)
            response = engine.wait_response(None, timeout=3.0)
            expect_error(response, "invalidRequest", f"invalid request {raw}")
            assert response.get("id") is None, describe(response)

        for raw in (
            '{"jsonrpc":"2.0","id":{},"method":"getState"}',
            '{"jsonrpc":"2.0","id":[1,2],"method":"getState"}',
            '{"jsonrpc":"2.0","id":true,"method":"getState"}',
        ):
            engine.send_raw(raw)
            response = engine.wait_response(None, timeout=3.0)
            expect_error(response, "invalidRequest", f"invalid id {raw}")
            assert response.get("id") is None, describe(response)

        engine.send_raw('{"jsonrpc":"2.0","id":9001}')
        expect_error(engine.wait_response(9001, timeout=3.0), "invalidRequest", "missing method")
        engine.send_raw('{"jsonrpc":"2.0","id":9002,"method":123}')
        expect_error(engine.wait_response(9002, timeout=3.0), "invalidRequest", "non-string method")

        expect_error(engine.request("definitelyNotACommand"), "methodNotFound", "unknown method")
        engine.send_raw('{"jsonrpc":"2.0","id":9003,"method":"getState","params":[]}')
        expect_error(engine.wait_response(9003, timeout=3.0), "invalidParams", "array params")
        expect_result(
            engine.request("getState", {"ignored": {"nested": [1, 2, 3]}}), "getState with unused params"
        )
        expect_error(engine.request("open", {}), "invalidParams", "open missing path")
        expect_error(engine.request("open", {"path": ""}), "invalidParams", "open empty path")
        expect_error(engine.request("open", {"path": 5}), "invalidParams", "open non-string path")

        response = engine.request("setMute", {"muted": True}, request_id="mute-string-id")
        assert response.get("id") == "mute-string-id", describe(response)
        assert expect_result(response, "string id") == {"muted": True}
        expect_result(
            engine.request("setMute", {"muted": False}, request_id="mute-string-id-2"), "second string id"
        )

        engine.send_raw('{"jsonrpc":"2.0","id":null,"method":"getState"}')
        response = engine.wait_response(None, timeout=3.0)
        assert response.get("id") is None, describe(response)
        expect_result(response, "explicit null id")

        engine.send_raw('{"jsonrpc":"2.0","id":9004,"method":"getState"}   ')
        expect_result(engine.wait_response(9004, timeout=3.0), "trailing whitespace")
        engine.send_raw('  {"jsonrpc":"2.0","id":9005,"method":"getState"}')
        expect_result(engine.wait_response(9005, timeout=3.0), "leading whitespace")
        engine.send_raw('{"jsonrpc":"2.0","id":9006,"method":"getState"}\r')  # CRLF line ending
        expect_result(engine.wait_response(9006, timeout=3.0), "CRLF line ending")
        engine.send_raw('{"jsonrpc":"2.0","id":9007,"method":"getState"}')
        engine.send_raw('{"jsonrpc":"2.0","id":9008,"method":"enumerateDevices"}')
        expect_result(engine.wait_response(9007, timeout=3.0), "pipelined id 9007")
        expect_result(engine.wait_response(9008, timeout=3.0), "pipelined id 9008")

        # Notifications produce no response but are executed.
        engine.send_raw('{"jsonrpc":"2.0","method":"setMute","params":{"muted":true}}')
        engine.send_raw('{"jsonrpc":"2.0","method":"getState"}')
        engine.send_raw('{"jsonrpc":"2.0","method":"unknownNotification"}')
        response = engine.request("getState")  # acts as a barrier
        assert expect_result(response, "getState after notifications")["muted"] is True
        assert engine.take_response(None) is None, "notifications must not produce responses"
        expect_result(engine.request("setMute", {"muted": False}), "setMute(false)")

        bad = engine.bad_lines()
        assert not bad, f"engine wrote non-JSON or malformed stdout lines: {describe(bad)}"
        print("  malformed JSON, unknown methods, invalid params, ids, CRLF, pipelining, notifications handled")

    # -- 12. content probe, unicode path, failed open keeps the track --------
    def phase_probe_and_unicode():
        for path in (disguised_file, noext_file, unicode_file):
            mark = engine.event_mark()
            track = expect_result(engine.request("open", {"path": str(path)}), f"open({path.name})")
            assert track.get("path") == str(path), f"path round-trip failed for {path.name}: {track.get('path')!r}"
            assert track.get("container") == "wav" and track.get("codec") == "pcm_s16le", (
                f"content probe for {path.name}: {describe(track)}"
            )
            assert 950 <= track.get("durationMs", 0) <= 1050, f"duration for {path.name}: {track.get('durationMs')}"
            engine.wait_event(
                "stateChanged",
                after=mark,
                timeout=3.0,
                predicate=lambda data: data.get("state") == "stopped",
                description=f"stateChanged stopped for {path.name}",
            )

        expect_error(
            engine.request("open", {"path": str(missing_file)}), "fileNotFound", "open missing with track loaded"
        )
        state = expect_result(engine.request("getState"), "getState after failed open")
        assert state["track"] is not None and state["track"]["path"] == str(unicode_file), (
            f"failed open must keep the loaded track: {describe(state)}"
        )

        mark = engine.event_mark()
        assert expect_result(engine.request("play"), "play 1s WAV") == {"state": "playing"}
        _, playing_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "playing",
            description="stateChanged playing",
        )
        ended, ended_index = engine.wait_event(
            "ended", after=playing_index, timeout=4.0, description="ended for 1s WAV"
        )
        assert ended.get("reason") == "eof", ended
        engine.wait_event(
            "stateChanged",
            after=ended_index,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "stopped",
            description="stateChanged stopped",
        )
        print("  content probe: .mp3 name, no extension and unicode filename decode as WAV; failed open keeps track")

    # -- 13. device switch during playback ------------------------------------
    def phase_device_switch():
        alt_device = ctx["alt_device"]
        default_device = ctx["default_device"]
        track = expect_result(engine.request("open", {"path": str(two_sec)}), "open(two_seconds.wav)")
        assert 1900 <= track["durationMs"] <= 2100, track
        mark = engine.event_mark()
        assert expect_result(engine.request("play"), "play") == {"state": "playing"}
        _, playing_index = engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "playing",
            description="stateChanged playing",
        )
        wait_position(engine, playing_index + 1, minimum=100, timeout=3.0, description="position before device switch")
        mark = engine.event_mark()
        result = expect_result(engine.request("selectDevice", {"id": alt_device["id"]}), "selectDevice during playback")
        assert result.get("deviceId") == alt_device["id"] and result.get("fallback") is False, result
        engine.wait_event(
            "deviceChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("deviceId") == alt_device["id"] and data.get("reason") == "selected",
            description="deviceChanged during playback",
        )
        wait_position(engine, mark, minimum=120, timeout=2.0, description="position after device switch")
        ended, ended_index = engine.wait_event("ended", after=mark, timeout=5.0, description="ended after device switch")
        assert ended.get("reason") == "eof", ended
        engine.wait_event(
            "stateChanged",
            after=ended_index,
            timeout=3.0,
            predicate=lambda data: data.get("state") == "stopped",
            description="stateChanged stopped",
        )
        errors = [data for name, data in engine.events_since(mark) if name == "error"]
        assert not errors, f"device switch must not produce errors: {describe(errors)}"

        mark = engine.event_mark()
        result = expect_result(engine.request("selectDevice", {"id": default_device["id"]}), "restore default device")
        assert result.get("deviceId") == default_device["id"] and result.get("fallback") is False, result
        engine.wait_event(
            "deviceChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda data: data.get("deviceId") == default_device["id"] and data.get("reason") == "selected",
            description="deviceChanged restoring default",
        )
        print("  device switch during playback continues cleanly; default device restored")

    # -- 14. optional ffmpeg CLI format matrix --------------------------------
    def phase_ffmpeg_formats():
        if not ffmpeg:
            print("  skipped: no ffmpeg CLI was available")
            return
        encoders = list_ffmpeg_encoders(ffmpeg)
        cases = [
            {
                "name": "flac",
                "args": ["-c:a", "flac"],
                "ext": ".flac",
                "encoders": ["flac"],
                "codecs": {"flac"},
                "containers": {"flac"},
                "duration": (850, 1150),
            },
            {
                "name": "mp3",
                "args": ["-c:a", "libmp3lame", "-b:a", "128k"],
                "ext": ".mp3",
                "encoders": ["libmp3lame"],
                "codecs": {"mp3"},
                "containers": {"mp3"},
                "duration": (850, 1350),
            },
            {
                "name": "ogg_vorbis",
                "args": ["-c:a", "libvorbis", "-q:a", "4"],
                "ext": ".ogg",
                "encoders": ["libvorbis"],
                "codecs": {"vorbis"},
                "containers": {"ogg"},
                "duration": (800, 1350),
            },
            {
                "name": "m4a_aac",
                "args": ["-c:a", "aac", "-b:a", "128k"],
                "ext": ".m4a",
                "encoders": ["aac"],
                "codecs": {"aac"},
                "containers": None,  # any MP4-family container
                "duration": (800, 1350),
            },
            {
                "name": "m4a_alac",
                "args": ["-c:a", "alac"],
                "ext": ".m4a",
                "encoders": ["alac"],
                "codecs": {"alac"},
                "containers": None,
                "duration": (950, 1100),
            },
            {
                "name": "aiff",
                "args": [],
                "ext": ".aiff",
                "encoders": ["pcm_s16be"],
                "codecs": {"pcm_s16be", "pcm_s16le"},
                "containers": {"aiff"},
                "duration": (950, 1100),
            },
            {
                "name": "aac_adts",
                "args": ["-c:a", "aac", "-b:a", "128k", "-f", "adts"],
                "ext": ".aac",
                "encoders": ["aac"],
                "codecs": {"aac"},
                "containers": {"aac"},
                "duration": (500, 1600),
            },
        ]
        ctx["flac_file"] = None
        for case in cases:
            name = case["name"]
            if encoders is not None and any(enc not in encoders for enc in case["encoders"]):
                missing = [enc for enc in case["encoders"] if enc not in encoders]
                print(f"  [SKIP] {name}: ffmpeg CLI lacks encoder(s) {missing}")
                continue
            output = tmp / f"ffmpeg_{name}{case['ext']}"
            cmd = (
                [str(ffmpeg), "-hide_banner", "-loglevel", "error", "-y", "-i", str(one_sec)]
                + case["args"]
                + [str(output)]
            )
            try:
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            except (OSError, subprocess.TimeoutExpired) as exc:
                print(f"  [SKIP] {name}: ffmpeg could not be run: {exc}")
                continue
            if proc.returncode != 0 or not output.is_file() or output.stat().st_size == 0:
                print(f"  [SKIP] {name}: ffmpeg encode failed (exit {proc.returncode}): {proc.stderr.strip()[:300]}")
                continue

            mark = engine.event_mark()
            track = expect_result(engine.request("open", {"path": str(output)}), f"open({name})")
            assert track["codec"] in case["codecs"], (
                f"{name}: expected codec in {sorted(case['codecs'])}, got {track['codec']}"
            )
            if case["containers"] is not None:
                assert track["container"] in case["containers"], (
                    f"{name}: expected container in {sorted(case['containers'])}, got {track['container']}"
                )
            else:
                assert "mp4" in track["container"] or track["container"].startswith("mov"), (
                    f"{name}: expected an MP4-family container, got {track['container']}"
                )
            assert track["sampleRate"] == OUTPUT_RATE and track["channels"] == OUTPUT_CHANNELS, (
                f"{name}: unexpected source format: {describe(track)}"
            )
            low, high = case["duration"]
            assert low <= track["durationMs"] <= high, (
                f"{name}: durationMs {track['durationMs']} outside {low}..{high}"
            )
            engine.wait_event(
                "stateChanged",
                after=mark,
                timeout=3.0,
                predicate=lambda data: data.get("state") == "stopped",
                description=f"stateChanged stopped after open({name})",
            )

            play_mark = engine.event_mark()
            assert expect_result(engine.request("play"), f"play({name})") == {"state": "playing"}
            ended, ended_index = engine.wait_event(
                "ended", after=play_mark, timeout=high / 1000.0 + 4.0, description=f"ended for {name}"
            )
            assert ended.get("reason") == "eof", f"{name}: {describe(ended)}"
            assert ended.get("durationMs") == track["durationMs"], f"{name}: {describe(ended)}"
            engine.wait_event(
                "stateChanged",
                after=ended_index,
                timeout=3.0,
                predicate=lambda data: data.get("state") == "stopped",
                description=f"stateChanged stopped after {name} ended",
            )
            errors = [data for nm, data in engine.events_since(mark) if nm == "error"]
            assert not errors, f"{name}: unexpected error events: {describe(errors)}"
            print(
                f"  [OK] {name}: codec={track['codec']} container={track['container']} "
                f"durationMs={track['durationMs']} source={track['sampleRate']}Hz/{track['channels']}ch"
            )
            if name == "flac":
                ctx["flac_file"] = output

    # -- 15. truncated FLAC must fail gracefully ------------------------------
    def phase_truncated_flac():
        flac_file = ctx.get("flac_file")
        if not flac_file:
            print("  skipped: no FLAC file was generated")
            return
        data = flac_file.read_bytes()
        truncated = tmp / "truncated.flac"
        truncated.write_bytes(data[: max(4096, len(data) // 3)])
        mark = engine.event_mark()
        response = engine.request("open", {"path": str(truncated)})
        if "error" in response:
            error = expect_error(
                response, {"corruptFile", "unsupportedFormat", "decodeError", "readError"}, "open truncated FLAC"
            )
            event, _ = engine.wait_event(
                "error",
                after=mark,
                timeout=3.0,
                predicate=lambda d: d.get("source") == "open",
                description="error event for truncated FLAC",
            )
            assert event.get("code") == error["code"], describe(event)
            state = expect_result(engine.request("getState"), "getState")
            assert state["state"] in ("idle", "stopped"), describe(state)
            print(f"  truncated FLAC rejected at open: {error['code']}")
            return
        track = expect_result(response, "open truncated FLAC")
        play_mark = engine.event_mark()
        assert expect_result(engine.request("play"), "play truncated FLAC") == {"state": "playing"}
        name, data, index = wait_for_any(engine, ("ended", "error"), play_mark, timeout=6.0)
        if name == "error":
            assert data.get("source") == "playback", describe(data)
            assert isinstance(data.get("code"), str) and data["code"], describe(data)
            assert isinstance(data.get("message"), str) and data["message"], describe(data)
            assert data.get("recoverable") is False and data.get("fatal") is False, describe(data)
            print(f"  truncated FLAC: structured playback error [{data['code']}]")
        else:
            assert data.get("reason") == "eof", describe(data)
            print(f"  truncated FLAC: decoder reported EOF after {track['durationMs']}ms (no crash)")
        engine.wait_event(
            "stateChanged",
            after=index,
            timeout=3.0,
            predicate=lambda d: d.get("state") == "stopped",
            description="stateChanged stopped after truncated FLAC",
        )
        # The engine stays usable after a truncated file.
        mark = engine.event_mark()
        good = expect_result(engine.request("open", {"path": str(two_sec)}), "open good track after truncated FLAC")
        assert good.get("codec") == "pcm_s16le" and good.get("container") == "wav", describe(good)
        engine.wait_event(
            "stateChanged",
            after=mark,
            timeout=3.0,
            predicate=lambda d: d.get("state") == "stopped",
            description="stateChanged stopped after recovery open",
        )
        assert expect_result(engine.request("getState"), "getState")["track"] is not None
        print("  engine remains responsive after the truncated file")

    # -- 16. graceful shutdown via command ------------------------------------
    def phase_shutdown():
        response = engine.request("shutdown")
        result = expect_result(response, "shutdown")
        assert result == {"ok": True}, result
        code = engine.wait_exit(8.0)
        assert code == 0, f"expected exit code 0 after shutdown, got {code}"
        bad = engine.bad_lines()
        assert not bad, f"invalid stdout lines: {describe(bad)}"
        assert len(engine.raw_lines()) > 0, "engine produced no stdout"
        print(f"  shutdown -> clean exit code {code}")

    # -- 17. T0-06: clean exit when stdin closes ------------------------------
    def phase_stdin_close():
        other = EngineProcess(binary)
        try:
            other.wait_event("ready", timeout=DEFAULT_TIMEOUT, description="ready (stdin close instance)")
            expect_result(other.request("getState"), "getState")
            other.proc.stdin.close()
            code = other.proc.wait(timeout=8.0)
            other.join_reader()
            assert code == 0, f"expected exit code 0 on stdin close, got {code}"
            bad = other.bad_lines()
            assert not bad, f"invalid stdout lines after stdin close: {describe(bad)}"
            print(f"  stdin close -> clean exit code {code}")
        finally:
            other.kill()

    phases = [
        ("startup and readiness handshake", phase_startup),
        ("initial state and no-track errors", phase_initial_state),
        ("structured open errors", phase_open_errors),
        ("device enumerate/select", phase_devices),
        ("open WAV track", phase_open_track),
        ("play and position events", phase_playback),
        ("pause, resume, ended and replay", phase_pause_resume),
        ("stop semantics", phase_stop),
        ("seek", phase_seek),
        ("volume and mute", phase_volume_mute),
        ("protocol robustness", phase_protocol),
        ("content probe and unicode paths", phase_probe_and_unicode),
        ("device switch during playback", phase_device_switch),
        ("ffmpeg format matrix", phase_ffmpeg_formats),
        ("truncated FLAC", phase_truncated_flac),
        ("shutdown command", phase_shutdown),
        ("stdin close clean exit", phase_stdin_close),
    ]

    failure = False
    try:
        for title, fn in phases:
            try:
                run_phase(title, fn)
            except AssertionError:
                failure = True
                break
            except Exception as exc:  # unexpected: show diagnostics too
                print(f"[FAIL] {title}: unexpected {type(exc).__name__}: {exc}")
                dump_diagnostics(engine)
                failure = True
                break
    finally:
        engine.kill()
        if keep_temp:
            print(f"temporary files kept in {tmp}")
        else:
            shutil.rmtree(tmp, ignore_errors=True)

    if failure:
        print(f"E2E smoke test FAILED after {len(passed)}/{len(phases)} phases")
        return 1
    bad = engine.bad_lines()
    if bad:
        print(f"E2E smoke test FAILED: invalid stdout lines: {describe(bad)}")
        return 1
    print(f"E2E smoke test passed: {len(passed)}/{len(phases)} phases")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="End-to-end smoke test for biu-audio-engine")
    parser.add_argument("--engine", required=True, help="Path to the biu-audio-engine executable")
    parser.add_argument("--ffmpeg", default=None, help="Optional ffmpeg CLI for generating extra format fixtures")
    parser.add_argument("--keep-temp", action="store_true", help="Keep generated temporary files")
    args = parser.parse_args(argv)

    engine_path = Path(args.engine)
    if not engine_path.is_file():
        print(f"engine executable not found: {engine_path}")
        return 2
    ffmpeg = None
    if args.ffmpeg:
        candidate = shutil.which(args.ffmpeg) or (args.ffmpeg if Path(args.ffmpeg).is_file() else None)
        if candidate:
            ffmpeg = candidate
        else:
            print(f"note: ffmpeg CLI '{args.ffmpeg}' is not usable; extra format tests will be skipped")
    return run_checks(engine_path, ffmpeg, keep_temp=args.keep_temp)


if __name__ == "__main__":
    sys.exit(main())
