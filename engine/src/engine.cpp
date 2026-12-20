#include "engine.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <deque>
#include <limits>
#include <string>
#include <utility>

extern "C" {
#include <libavutil/avutil.h>
}

#include "log.h"

#ifndef BIU_ENGINE_VERSION
#define BIU_ENGINE_VERSION "0.1.0"
#endif

namespace biu {

namespace {

constexpr size_t kChunkFrames = 4096;
constexpr int kPositionIntervalMs = 200;
constexpr int kDevicePollMs = 500;

json stringOrNull(const std::string& value) {
  return value.empty() ? json(nullptr) : json(value);
}

json resultEnvelope(const json& result) { return json{{"result", result}}; }

json errorEnvelope(const std::string& code, const std::string& message, const json& details = json()) {
  json error{{"code", code}, {"message", message}};
  if (!details.is_null() && !(details.is_object() && details.empty())) error["details"] = details;
  return json{{"error", std::move(error)}};
}

}  // namespace

const char* transportStateName(TransportState state) {
  switch (state) {
    case TransportState::Idle:
      return "idle";
    case TransportState::Stopped:
      return "stopped";
    case TransportState::Playing:
      return "playing";
    case TransportState::Paused:
      return "paused";
  }
  return "idle";
}

// ---------------------------------------------------------------------------
// EventSink: dedicated stdout writer so a slow/blocked reader never blocks the
// audio thread or the decoder.  One newline-delimited JSON object per line.
// ---------------------------------------------------------------------------
class EventSink {
 public:
  EventSink() = default;
  ~EventSink() { stop(); }

  void start() {
    std::lock_guard<std::mutex> lock(mutex_);
    if (started_) return;
    stopping_ = false;
    started_ = true;
    thread_ = std::thread([this] { writerLoop(); });
  }

  void stop() {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (!started_) return;
      stopping_ = true;
    }
    cv_.notify_all();
    if (thread_.joinable()) thread_.join();
    std::lock_guard<std::mutex> lock(mutex_);
    started_ = false;
    stopping_ = false;
    queue_.clear();
  }

  void push(const json& message) {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (stopping_ || queue_.size() > 100000) return;  // never grow without bound
      queue_.push_back(message);
    }
    cv_.notify_one();
  }

 private:
  void writerLoop() {
    for (;;) {
      json message;
      {
        std::unique_lock<std::mutex> lock(mutex_);
        cv_.wait(lock, [this] { return stopping_ || !queue_.empty(); });
        if (queue_.empty()) {
          if (stopping_) break;
          continue;
        }
        message = std::move(queue_.front());
        queue_.pop_front();
      }
      std::string line = message.dump(-1, ' ', false, json::error_handler_t::replace);
      line.push_back('\n');
      std::fwrite(line.data(), 1, line.size(), stdout);
      std::fflush(stdout);
    }
  }

  std::mutex mutex_;
  std::condition_variable cv_;
  std::deque<json> queue_;
  std::thread thread_;
  bool started_ = false;
  bool stopping_ = false;
};

// ---------------------------------------------------------------------------
// Construction / lifecycle
// ---------------------------------------------------------------------------
Engine::Engine(EngineConfig config) : config_(config) {
  if (config_.ringBufferFrames < kChunkFrames * 2) config_.ringBufferFrames = kChunkFrames * 2;
  ring_.assign(config_.ringBufferFrames * kOutputChannels, 0);
  output_ = config_.nullOutput ? createNullOutput() : createMiniaudioOutput();
  sink_ = std::make_unique<EventSink>();
}

Engine::~Engine() {
  shutdown();
  output_.reset();
}

void Engine::start() {
  {
    std::lock_guard<std::mutex> lock(controlMutex_);
    if (threadsStarted_) return;
    threadsStarted_ = true;
  }

  sink_->start();

  output_->setDeviceLostCallback([this] {
    // Called from the backend's notification context.  Only signal; the
    // monitor thread performs re-enumeration/reopen on its own thread.
    deviceLostFlag_.store(true);
    monitorCv_.notify_one();
  });

  {
    std::lock_guard<std::mutex> lock(outputMutex_);
    std::string error;
    bool fellBack = false;
    if (!openOutputLocked("", false, &fellBack, &error)) {
      log::warn("initial output open failed: " + error);
    }
  }

  if (config_.nullOutput) log::info("using null audio output (BIU_AUDIO_NULL=1)");

  // `ready` is the first protocol message.
  json ready;
  ready["protocolVersion"] = kProtocolVersion;
  ready["engineVersion"] = BIU_ENGINE_VERSION;
  ready["backend"] = output_->backendName();
  ready["ffmpegVersion"] = av_version_info();
  ready["miniaudioVersion"] = miniaudioVersion();
  {
    std::lock_guard<std::mutex> lock(outputMutex_);
    ready["output"] = outputJsonLocked();
  }
  emitEvent("ready", ready);

  {
    std::lock_guard<std::mutex> lock(outputMutex_);
    maybeEmitOutputFormatLocked();
  }

  decoderThread_ = std::thread([this] { decoderLoop(); });
  timerThread_ = std::thread([this] { timerLoop(); });
  monitorThread_ = std::thread([this] { monitorLoop(); });
  log::info("engine ready (protocol v" + std::to_string(kProtocolVersion) + ", backend " +
            output_->backendName() + ")");
}

void Engine::shutdown() {
  if (shutdownDone_.exchange(true)) return;
  quit_.store(true);
  {
    std::lock_guard<std::mutex> lock(timerMutex_);
  }
  timerCv_.notify_all();
  {
    std::lock_guard<std::mutex> lock(monitorMutex_);
  }
  monitorCv_.notify_all();
  ringCv_.notify_all();

  if (decoderThread_.joinable()) decoderThread_.join();
  if (timerThread_.joinable()) timerThread_.join();
  if (monitorThread_.joinable()) monitorThread_.join();

  {
    std::lock_guard<std::mutex> lock(outputMutex_);
    if (output_ && outputOpen_) {
      output_->close();
      outputOpen_ = false;
    }
  }
  {
    std::lock_guard<std::mutex> lock(decoderMutex_);
    decoder_.reset();
  }
  if (sink_) sink_->stop();
  log::info("engine stopped");
}

// ---------------------------------------------------------------------------
// Protocol plumbing
// ---------------------------------------------------------------------------
void Engine::sendMessage(const json& message) { sink_->push(message); }

json Engine::handleCommand(const std::string& method, const json& params, const json& id) {
  json response{{"jsonrpc", "2.0"}, {"id", id}};
  try {
    if (!params.is_object()) {
      response["error"] = errorEnvelope("invalidParams", "params must be an object")["error"];
      return response;
    }
    json body = dispatch(method, params);
    if (body.contains("error")) {
      response["error"] = std::move(body["error"]);
    } else {
      response["result"] = std::move(body["result"]);
    }
  } catch (const std::exception& e) {
    response["error"] = errorEnvelope("internalError", std::string("Internal engine error: ") + e.what())["error"];
  } catch (...) {
    response["error"] = errorEnvelope("internalError", "Internal engine error")["error"];
  }
  return response;
}

json Engine::dispatch(const std::string& method, const json& params) {
  if (method == "open") return commandOpen(params);
  if (method == "play") return commandPlay();
  if (method == "pause") return commandPause();
  if (method == "stop") return commandStop();
  if (method == "seek") return commandSeek(params);
  if (method == "setVolume") return commandSetVolume(params);
  if (method == "setMute") return commandSetMute(params);
  if (method == "enumerateDevices") return commandEnumerateDevices();
  if (method == "selectDevice") return commandSelectDevice(params);
  if (method == "getState") return commandGetState();
  if (method == "shutdown") {
    exitRequested_.store(true);
    return resultEnvelope(json{{"ok", true}});
  }
  return errorEnvelope("methodNotFound", "Unknown method: " + method);
}

// ---------------------------------------------------------------------------
// Event emission
// ---------------------------------------------------------------------------
void Engine::emitEvent(const std::string& name, const json& data) {
  sendMessage(json{{"event", name}, {"data", data}});
}

void Engine::emitErrorEvent(const std::string& code, const std::string& message, const std::string& source,
                            bool recoverable, const json& details, bool fatal) {
  json data{{"code", code}, {"message", message}, {"source", source}, {"recoverable", recoverable}, {"fatal", fatal}};
  if (!details.is_null() && !(details.is_object() && details.empty())) data["details"] = details;
  emitEvent("error", data);
}

void Engine::emitPositionEventLocked(int64_t positionMs) {
  emitEvent("position", json{{"positionMs", positionMs}, {"durationMs", trackDurationMs_.load()}});
}

void Engine::emitStateChangedLocked() {
  emitEvent("stateChanged", json{{"state", transportStateName(state_.load())},
                                 {"positionMs", currentPositionMs()},
                                 {"durationMs", trackDurationMs_.load()}});
}

json Engine::trackJsonLocked() const {
  json track;
  track["path"] = trackPath_;
  track["durationMs"] = trackDurationMs_.load();
  track["sampleRate"] = trackInfo_.sampleRate;
  track["channels"] = trackInfo_.channels;
  track["codec"] = trackInfo_.codec;
  track["container"] = trackInfo_.container;
  track["probeFormat"] = trackInfo_.probeFormat;
  track["bitRate"] = trackInfo_.bitRate;
  track["sourceFormat"] = trackInfo_.codec + "/" + std::to_string(trackInfo_.sampleRate) + "Hz/" +
                          std::to_string(trackInfo_.channels) + "ch";
  track["outputFormat"] = json{{"sampleRate", kOutputSampleRate},
                               {"channels", kOutputChannels},
                               {"format", kOutputSampleFormat}};
  return track;
}

json Engine::outputJsonLocked() const {
  json output;
  output["backend"] = output_ ? output_->backendName() : "none";
  output["available"] = outputOpen_;
  output["deviceId"] = stringOrNull(outputOpen_ ? currentDeviceId_ : std::string());
  output["deviceName"] = stringOrNull(outputOpen_ ? currentDeviceName_ : std::string());
  output["selectedDeviceId"] = stringOrNull(requestedDeviceId_);
  output["sampleRate"] = kOutputSampleRate;
  output["channels"] = kOutputChannels;
  output["format"] = kOutputSampleFormat;
  return output;
}

json Engine::outputJson() const {
  std::lock_guard<std::mutex> lock(outputMutex_);
  return outputJsonLocked();
}

json Engine::stateJsonLocked() {
  json state;
  state["state"] = transportStateName(state_.load());
  state["track"] = decoderAvailable_.load() ? trackJsonLocked() : json(nullptr);
  state["positionMs"] = currentPositionMs();
  state["durationMs"] = trackDurationMs_.load();
  state["volume"] = volume_.load();
  state["muted"] = muted_.load();
  state["output"] = outputJson();
  state["protocolVersion"] = kProtocolVersion;
  return state;
}

// ---------------------------------------------------------------------------
// Ring buffer / position
// ---------------------------------------------------------------------------
int64_t Engine::positionMsLocked() const {
  if (!decoderAvailable_.load()) return 0;
  const int64_t computed =
      basePositionMs_ + static_cast<int64_t>((static_cast<double>(playedFrames_) * 1000.0) / kOutputSampleRate);
  const int64_t duration = trackDurationMs_.load();
  if (duration > 0) return std::min(computed, duration);
  return computed;
}

int64_t Engine::currentPositionMs() const {
  std::lock_guard<std::mutex> lock(ringMutex_);
  return positionMsLocked();
}

size_t Engine::ringFreeFramesLocked() const {
  return ring_.size() / kOutputChannels - ringCount_;
}

void Engine::ringClearLocked() {
  ringRead_ = 0;
  ringCount_ = 0;
}

void Engine::ringPushLocked(const int16_t* data, size_t frames) {
  const size_t capacity = ring_.size() / kOutputChannels;
  if (frames > capacity - ringCount_) frames = capacity - ringCount_;  // defensive; should never happen
  if (frames == 0) return;
  const size_t writeIndex = (ringRead_ + ringCount_) % capacity;
  const size_t first = std::min(frames, capacity - writeIndex);
  std::memcpy(ring_.data() + writeIndex * kOutputChannels, data,
              first * kOutputChannels * sizeof(int16_t));
  if (frames > first) {
    std::memcpy(ring_.data(), data + first * kOutputChannels,
                (frames - first) * kOutputChannels * sizeof(int16_t));
  }
  ringCount_ += frames;
}

size_t Engine::ringPull(int16_t* out, size_t frames) {
  size_t produced = 0;
  {
    std::lock_guard<std::mutex> lock(ringMutex_);
    // Paused / stopped / no track: let the device output silence and leave the
    // ring buffer (and therefore the reported position) untouched.
    if ((!playing_.load() || !decoderAvailable_.load()) && frames > 0) {
      ringCv_.notify_all();
      return 0;
    }
    if (ringCount_ > 0 && frames > 0) {
      const size_t capacity = ring_.size() / kOutputChannels;
      const size_t n = std::min(frames, ringCount_);
      const size_t first = std::min(n, capacity - ringRead_);
      std::memcpy(out, ring_.data() + ringRead_ * kOutputChannels, first * kOutputChannels * sizeof(int16_t));
      if (n > first) {
        std::memcpy(out + first * kOutputChannels, ring_.data(),
                    (n - first) * kOutputChannels * sizeof(int16_t));
      }
      ringRead_ = (ringRead_ + n) % capacity;
      ringCount_ -= n;
      playedFrames_ += n;
      produced = n;
    }
    // Wake the decoder whenever space may have become available or the buffer
    // drained at end-of-stream.
    ringCv_.notify_all();
  }

  if (produced > 0) {
    const bool muted = muted_.load();
    const double volume = volume_.load();
    const int16_t* data = out;
    int16_t* target = out;
    const size_t samples = produced * kOutputChannels;
    if (muted) {
      std::memset(target, 0, samples * sizeof(int16_t));
    } else if (volume != 1.0) {
      const double gain = std::clamp(volume, 0.0, 1.0);
      for (size_t i = 0; i < samples; ++i) {
        const long value = std::lround(static_cast<double>(data[i]) * gain);
        target[i] = static_cast<int16_t>(std::clamp(value, -32768L, 32767L));
      }
    }
  }
  return produced;
}

// ---------------------------------------------------------------------------
// Output / device management
// ---------------------------------------------------------------------------
bool Engine::openOutputLocked(const std::string& wantedId, bool fallbackToDefault, bool* usedFallback,
                              std::string* error) {
  if (usedFallback) *usedFallback = false;
  if (!output_) {
    if (error) *error = "No audio output backend";
    return false;
  }
  if (outputOpen_) {
    output_->close();
    outputOpen_ = false;
  }

  const OutputFormat format{kOutputSampleRate, kOutputChannels};
  const AudioPullCallback callback = [this](int16_t* out, size_t frames) { return ringPull(out, frames); };

  std::string firstError;
  std::string secondError;
  if (output_->open(wantedId, format, callback, &firstError)) {
    outputOpen_ = true;
    requestedDeviceId_ = wantedId;
    currentDeviceId_ = output_->currentDeviceId();
    currentDeviceName_ = output_->currentDeviceName();
    return true;
  }
  if (!wantedId.empty() && fallbackToDefault && output_->open("", format, callback, &secondError)) {
    outputOpen_ = true;
    requestedDeviceId_.clear();
    currentDeviceId_ = output_->currentDeviceId();
    currentDeviceName_ = output_->currentDeviceName();
    if (usedFallback) *usedFallback = true;
    log::warn("failed to open selected output device (" + firstError + "), using default device");
    return true;
  }

  outputOpen_ = false;
  currentDeviceId_.clear();
  currentDeviceName_.clear();
  if (error) {
    *error = firstError;
    if (!wantedId.empty() && fallbackToDefault && !secondError.empty()) {
      error->append("; default device: ");
      error->append(secondError);
    }
  }
  return false;
}

void Engine::emitDeviceChangedLocked(const std::string& reason, const std::string& previousDeviceId) {
  emitEvent("deviceChanged", json{{"deviceId", stringOrNull(currentDeviceId_)},
                                  {"deviceName", stringOrNull(currentDeviceName_)},
                                  {"previousDeviceId", stringOrNull(previousDeviceId)},
                                  {"reason", reason}});
}

void Engine::maybeEmitOutputFormatLocked() {
  if (!outputOpen_ || formatAnnounced_) return;
  emitEvent("outputFormatChanged", json{{"sampleRate", kOutputSampleRate},
                                        {"channels", kOutputChannels},
                                        {"format", kOutputSampleFormat},
                                        {"backend", output_ ? output_->backendName() : "none"},
                                        {"deviceId", stringOrNull(currentDeviceId_)},
                                        {"deviceName", stringOrNull(currentDeviceName_)}});
  formatAnnounced_ = true;
}

void Engine::reportOutputOutageLocked(const std::string& message) {
  if (outputOutageReported_) return;
  outputOutageReported_ = true;
  emitErrorEvent("outputUnavailable", "No audio output device is available: " + message, "output", true, json(), false);
}

bool Engine::ensureOutputAvailable(std::string* error) {
  std::lock_guard<std::mutex> lock(outputMutex_);
  if (outputOpen_) return true;
  bool fellBack = false;
  if (!openOutputLocked(requestedDeviceId_, true, &fellBack, error)) {
    reportOutputOutageLocked(*error);
    return false;
  }
  outputOutageReported_ = false;
  emitDeviceChangedLocked(fellBack ? "fallback" : "initial", "");
  maybeEmitOutputFormatLocked();
  return true;
}

void Engine::checkDevices() {
  std::lock_guard<std::mutex> lock(outputMutex_);
  if (!output_) return;

  if (!outputOpen_) {
    // Output was unavailable (or lost); keep trying the selected/default device.
    std::string error;
    bool fellBack = false;
    if (openOutputLocked(requestedDeviceId_, true, &fellBack, &error)) {
      outputOutageReported_ = false;
      emitDeviceChangedLocked(fellBack ? "fallback" : "initial", "");
      maybeEmitOutputFormatLocked();
      log::info("audio output became available: " + currentDeviceName_);
    } else {
      reportOutputOutageLocked(error);
    }
    return;
  }

  const std::vector<AudioDeviceInfo> devices = output_->enumerateDevices();
  bool found = false;
  for (const auto& device : devices) {
    if (device.id == currentDeviceId_) {
      found = true;
      break;
    }
  }
  if (found) return;

  // The active device disappeared (unplugged, switched, backend removed, ...).
  // Fall back to the system default and tell the app.
  const std::string previousId = currentDeviceId_;
  const std::string previousName = currentDeviceName_;
  std::string error;
  bool fellBack = false;
  if (openOutputLocked("", true, &fellBack, &error)) {
    outputOutageReported_ = false;
    emitDeviceChangedLocked("device-lost", previousId);
    maybeEmitOutputFormatLocked();
    log::info("output device '" + previousName + "' was lost, switched to '" + currentDeviceName_ + "'");
  } else {
    reportOutputOutageLocked(error);
    emitDeviceChangedLocked("device-lost", previousId);
    log::warn("output device '" + previousName + "' was lost and no fallback device is available: " + error);
  }
}

// ---------------------------------------------------------------------------
// Threads
// ---------------------------------------------------------------------------
void Engine::decoderLoop() {
  std::vector<int16_t> chunk;
  chunk.reserve(kChunkFrames * kOutputChannels);

  for (;;) {
    bool shouldDecode = false;
    {
      std::unique_lock<std::mutex> lock(ringMutex_);
      ringCv_.wait(lock, [this] {
        if (quit_.load()) return true;
        if (!playing_.load() || !decoderAvailable_.load() || decodeFailed_.load()) return false;
        if (eofDecoded_.load()) return ringCount_ == 0;
        return ringFreeFramesLocked() >= kChunkFrames;
      });
      if (quit_.load()) break;
      if (!playing_.load() || !decoderAvailable_.load() || decodeFailed_.load()) continue;

      if (eofDecoded_.load()) {
        if (ringCount_ == 0) {
          lock.unlock();
          handleEndOfStream();
        }
        continue;
      }
      if (ringFreeFramesLocked() >= kChunkFrames) shouldDecode = true;
    }
    if (!shouldDecode) continue;

    int frames = -1;
    bool eof = false;
    DecodeError decodeError;
    uint64_t generation = 0;
    {
      std::lock_guard<std::mutex> decodeLock(decoderMutex_);
      if (quit_.load() || !playing_.load() || !decoderAvailable_.load() || decodeFailed_.load() || !decoder_) {
        continue;
      }
      generation = generation_.load();
      frames = decoder_->decode(static_cast<int>(kChunkFrames), chunk, &eof, &decodeError);
    }
    if (frames < 0) {
      handleDecodeError(generation, decodeError);
      continue;
    }
    if (frames > 0 || eof) {
      std::lock_guard<std::mutex> ringLock(ringMutex_);
      // Ignore output that belongs to a track/seek that has since been replaced.
      if (generation == generation_.load() && decoderAvailable_.load()) {
        if (frames > 0) ringPushLocked(chunk.data(), static_cast<size_t>(frames));
        if (eof) eofDecoded_.store(true);
      }
    }
  }
}

void Engine::timerLoop() {
  using namespace std::chrono;
  auto next = steady_clock::now() + milliseconds(kPositionIntervalMs);
  for (;;) {
    {
      std::unique_lock<std::mutex> lock(timerMutex_);
      if (timerCv_.wait_until(lock, next, [this] { return quit_.load(); })) break;
    }
    if (quit_.load()) break;

    {
      std::lock_guard<std::mutex> control(controlMutex_);
      if (state_.load() == TransportState::Playing) {
        emitPositionEventLocked(currentPositionMs());
      }
    }

    next += milliseconds(kPositionIntervalMs);
    const auto now = steady_clock::now();
    if (next + milliseconds(kPositionIntervalMs) < now) next = now + milliseconds(kPositionIntervalMs);
  }
}

void Engine::monitorLoop() {
  for (;;) {
    {
      std::unique_lock<std::mutex> lock(monitorMutex_);
      monitorCv_.wait_for(lock, std::chrono::milliseconds(kDevicePollMs),
                          [this] { return quit_.load() || deviceLostFlag_.load(); });
      if (quit_.load()) break;
    }
    if (quit_.load()) break;
    deviceLostFlag_.store(false);
    checkDevices();
  }
}

void Engine::handleEndOfStream() {
  std::lock_guard<std::mutex> control(controlMutex_);
  bool handled = false;
  {
    std::lock_guard<std::mutex> lock(ringMutex_);
    if (state_.load() == TransportState::Playing && eofDecoded_.load() && ringCount_ == 0 &&
        !decodeFailed_.load()) {
      playing_.store(false);
      eofDecoded_.store(false);
      state_.store(TransportState::Stopped);
      atEof_ = true;
      basePositionMs_ = 0;
      playedFrames_ = 0;
      handled = true;
    }
  }
  if (!handled) return;
  emitEvent("ended", json{{"reason", "eof"}, {"durationMs", trackDurationMs_.load()}, {"positionMs", 0}});
  emitStateChangedLocked();
  ringCv_.notify_all();
}

void Engine::handleDecodeError(uint64_t generation, const DecodeError& decodeError) {
  std::lock_guard<std::mutex> control(controlMutex_);
  bool handled = false;
  {
    std::lock_guard<std::mutex> lock(ringMutex_);
    if (generation != generation_.load() || !decoderAvailable_.load()) return;
    playing_.store(false);
    eofDecoded_.store(false);
    decodeFailed_.store(true);
    state_.store(TransportState::Stopped);
    atEof_ = false;
    basePositionMs_ = 0;
    playedFrames_ = 0;
    ringRead_ = 0;
    ringCount_ = 0;
    handled = true;
  }
  if (!handled) return;
  log::error("playback failed: " + decodeError.message);
  json details{{"path", trackPath_}};
  if (decodeError.ffmpegError != 0) details["ffmpegError"] = decodeError.ffmpegError;
  emitErrorEvent(decodeError.code.empty() ? "decodeError" : decodeError.code,
                 decodeError.message.empty() ? "Failed to decode audio" : decodeError.message, "playback", false,
                 details, false);
  emitStateChangedLocked();
  ringCv_.notify_all();
}

// ---------------------------------------------------------------------------
// Command handlers
// ---------------------------------------------------------------------------
json Engine::commandOpen(const json& params) {
  if (!params.contains("path") || !params["path"].is_string()) {
    return errorEnvelope("invalidParams", "Parameter 'path' must be a string");
  }
  const std::string path = params["path"].get<std::string>();
  if (path.empty()) return errorEnvelope("invalidParams", "Parameter 'path' must not be empty");

  DecodeError decodeError;
  std::unique_ptr<Decoder> decoder = Decoder::open(path, &decodeError);
  if (!decoder) {
    json details{{"path", path}};
    if (decodeError.ffmpegError != 0) details["ffmpegError"] = decodeError.ffmpegError;
    const std::string code = decodeError.code.empty() ? "unsupportedFormat" : decodeError.code;
    const std::string message = decodeError.message.empty() ? "Failed to open audio file" : decodeError.message;
    emitErrorEvent(code, message, "open", true, details, false);
    return errorEnvelope(code, message, details);
  }
  const AudioInfo info = decoder->info();

  std::lock_guard<std::mutex> control(controlMutex_);
  playing_.store(false);
  {
    std::lock_guard<std::mutex> decodeLock(decoderMutex_);
    decoder_ = std::move(decoder);
    decoderAvailable_.store(true);
    ++generation_;
  }
  {
    std::lock_guard<std::mutex> ringLock(ringMutex_);
    ringClearLocked();
    basePositionMs_ = 0;
    playedFrames_ = 0;
    eofDecoded_.store(false);
  }
  decodeFailed_.store(false);
  atEof_ = false;
  trackInfo_ = info;
  trackPath_ = path;
  trackDurationMs_.store(info.durationMs);
  state_.store(TransportState::Stopped);
  ringCv_.notify_all();
  emitStateChangedLocked();
  return resultEnvelope(trackJsonLocked());
}

json Engine::commandPlay() {
  std::lock_guard<std::mutex> control(controlMutex_);
  if (!decoderAvailable_.load()) return errorEnvelope("noTrack", "No track is open");

  const TransportState current = state_.load();
  if (current == TransportState::Playing) return resultEnvelope(json{{"state", "playing"}});

  std::string outputError;
  if (!ensureOutputAvailable(&outputError)) {
    return errorEnvelope("outputUnavailable", "No audio output device is available: " + outputError);
  }

  if (current == TransportState::Paused) {
    playing_.store(true);
    state_.store(TransportState::Playing);
    emitStateChangedLocked();
    ringCv_.notify_all();
    return resultEnvelope(json{{"state", "playing"}});
  }

  // Stopped: if we are at the end of the stream (or a previous attempt failed)
  // restart from the beginning.
  if (atEof_ || decodeFailed_.load() || eofDecoded_.load()) {
    DecodeError decodeError;
    bool sought = false;
    {
      std::lock_guard<std::mutex> decodeLock(decoderMutex_);
      if (decoder_) {
        sought = decoder_->seekToMs(0, &decodeError);
        if (sought) ++generation_;
      }
    }
    if (!sought) {
      return errorEnvelope("seekFailed",
                           "Failed to restart playback: " +
                               (decodeError.message.empty() ? std::string("seek failed") : decodeError.message));
    }
    {
      std::lock_guard<std::mutex> ringLock(ringMutex_);
      ringClearLocked();
      basePositionMs_ = 0;
      playedFrames_ = 0;
      eofDecoded_.store(false);
    }
    atEof_ = false;
    decodeFailed_.store(false);
  }

  playing_.store(true);
  state_.store(TransportState::Playing);
  emitStateChangedLocked();
  ringCv_.notify_all();
  return resultEnvelope(json{{"state", "playing"}});
}

json Engine::commandPause() {
  std::lock_guard<std::mutex> control(controlMutex_);
  if (state_.load() == TransportState::Playing) {
    playing_.store(false);
    state_.store(TransportState::Paused);
    emitStateChangedLocked();
    ringCv_.notify_all();
  }
  return resultEnvelope(json{{"state", transportStateName(state_.load())}});
}

json Engine::commandStop() {
  std::lock_guard<std::mutex> control(controlMutex_);
  const TransportState previous = state_.load();
  if (previous == TransportState::Idle) return resultEnvelope(json{{"state", "idle"}});

  playing_.store(false);
  bool sought = !decoderAvailable_.load();
  if (decoderAvailable_.load()) {
    DecodeError decodeError;
    std::lock_guard<std::mutex> decodeLock(decoderMutex_);
    if (decoder_) {
      sought = decoder_->seekToMs(0, &decodeError);
      if (sought) ++generation_;
    }
  }
  {
    std::lock_guard<std::mutex> ringLock(ringMutex_);
    ringClearLocked();
    basePositionMs_ = 0;
    playedFrames_ = 0;
    eofDecoded_.store(false);
  }
  if (!sought) decodeFailed_.store(true);
  atEof_ = false;
  state_.store(TransportState::Stopped);
  ringCv_.notify_all();
  if (previous != TransportState::Stopped) emitStateChangedLocked();
  return resultEnvelope(json{{"state", "stopped"}, {"positionMs", 0}});
}

json Engine::commandSeek(const json& params) {
  if (!params.contains("ms") || !params["ms"].is_number()) {
    return errorEnvelope("invalidParams", "Parameter 'ms' must be a number");
  }
  const double requested = params["ms"].get<double>();
  if (!std::isfinite(requested)) {
    return errorEnvelope("invalidParams", "Parameter 'ms' must be a finite number");
  }

  std::lock_guard<std::mutex> control(controlMutex_);
  if (!decoderAvailable_.load()) return errorEnvelope("noTrack", "No track is open");

  const int64_t duration = trackDurationMs_.load();
  double clamped = std::max(0.0, requested);
  if (duration > 0) clamped = std::min(clamped, static_cast<double>(duration));
  const int64_t target = static_cast<int64_t>(std::llround(clamped));

  DecodeError decodeError;
  bool sought = false;
  {
    std::lock_guard<std::mutex> decodeLock(decoderMutex_);
    if (decoder_) {
      sought = decoder_->seekToMs(target, &decodeError);
      if (sought) ++generation_;
    }
  }
  if (!sought) {
    return errorEnvelope("seekFailed", decodeError.message.empty() ? "Failed to seek" : decodeError.message,
                         json{{"positionMs", target}});
  }
  {
    std::lock_guard<std::mutex> ringLock(ringMutex_);
    ringClearLocked();
    basePositionMs_ = target;
    playedFrames_ = 0;
    eofDecoded_.store(false);
  }
  decodeFailed_.store(false);
  atEof_ = false;
  ringCv_.notify_all();
  emitPositionEventLocked(target);
  return resultEnvelope(json{{"positionMs", target}, {"durationMs", duration}});
}

json Engine::commandSetVolume(const json& params) {
  if (!params.contains("volume") || !params["volume"].is_number()) {
    return errorEnvelope("invalidParams", "Parameter 'volume' must be a number in [0, 1]");
  }
  const double requested = params["volume"].get<double>();
  if (!std::isfinite(requested)) {
    return errorEnvelope("invalidParams", "Parameter 'volume' must be a finite number in [0, 1]");
  }
  const double volume = std::clamp(requested, 0.0, 1.0);
  volume_.store(volume);
  return resultEnvelope(json{{"volume", volume}});
}

json Engine::commandSetMute(const json& params) {
  if (!params.contains("muted") || !params["muted"].is_boolean()) {
    return errorEnvelope("invalidParams", "Parameter 'muted' must be a boolean");
  }
  const bool muted = params["muted"].get<bool>();
  muted_.store(muted);
  return resultEnvelope(json{{"muted", muted}});
}

json Engine::commandEnumerateDevices() {
  std::lock_guard<std::mutex> lock(outputMutex_);
  json devices = json::array();
  if (output_) {
    for (const auto& device : output_->enumerateDevices()) {
      devices.push_back(json{{"id", device.id}, {"name", device.name}, {"isDefault", device.isDefault}});
    }
  }
  json result;
  result["backend"] = output_ ? output_->backendName() : "none";
  result["selectedDeviceId"] = stringOrNull(requestedDeviceId_);
  result["currentDeviceId"] = stringOrNull(outputOpen_ ? currentDeviceId_ : std::string());
  result["devices"] = std::move(devices);
  return resultEnvelope(result);
}

json Engine::commandSelectDevice(const json& params) {
  if (!params.contains("id") || !params["id"].is_string()) {
    return errorEnvelope("invalidParams", "Parameter 'id' must be a string");
  }
  const std::string id = params["id"].get<std::string>();

  std::lock_guard<std::mutex> lock(outputMutex_);
  bool exists = false;
  if (output_) {
    for (const auto& device : output_->enumerateDevices()) {
      if (device.id == id) {
        exists = true;
        break;
      }
    }
  }
  if (!exists) {
    return errorEnvelope("deviceNotFound", "No audio output device with id '" + id + "'", json{{"deviceId", id}});
  }
  if (outputOpen_ && id == currentDeviceId_) {
    return resultEnvelope(json{{"deviceId", currentDeviceId_},
                               {"deviceName", currentDeviceName_},
                               {"fallback", false},
                               {"previousDeviceId", stringOrNull(currentDeviceId_)}});
  }

  const std::string previousId = currentDeviceId_;
  const std::string previousName = currentDeviceName_;
  const bool wasOpen = outputOpen_;
  std::string error;
  bool fellBack = false;
  if (!openOutputLocked(id, true, &fellBack, &error)) {
    // Try to restore the previous output so a bad selection does not silence
    // current playback.
    if (wasOpen && !previousId.empty()) {
      std::string restoreError;
      bool ignored = false;
      if (openOutputLocked(previousId, false, &ignored, &restoreError)) {
        log::warn("failed to select output device '" + id + "': " + error);
      } else {
        reportOutputOutageLocked(restoreError);
      }
    } else {
      reportOutputOutageLocked(error);
    }
    return errorEnvelope("outputOpenFailed", "Failed to open output device: " + error, json{{"deviceId", id}});
  }
  outputOutageReported_ = false;
  emitDeviceChangedLocked(fellBack ? "fallback" : "selected", previousId);
  maybeEmitOutputFormatLocked();
  if (!fellBack) log::info("selected output device: " + currentDeviceName_);
  json result;
  result["deviceId"] = currentDeviceId_;
  result["deviceName"] = currentDeviceName_;
  result["fallback"] = fellBack;
  result["previousDeviceId"] = stringOrNull(previousId);
  if (!fellBack && previousName.empty()) result["previousDeviceName"] = nullptr;
  return resultEnvelope(result);
}

json Engine::commandGetState() {
  std::lock_guard<std::mutex> control(controlMutex_);
  return resultEnvelope(stateJsonLocked());
}

}  // namespace biu
