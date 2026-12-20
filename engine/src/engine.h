// BiuPlayer audio engine core.
//
// Owns transport state, a streaming decoder thread feeding a bounded ring
// buffer, a fixed-format (S16 / 48 kHz / stereo) shared-mode output and the
// JSON-RPC command/event surface.  No track is ever loaded fully into memory.
#pragma once

#include <atomic>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include <nlohmann/json.hpp>

#include "audio_output.h"
#include "decoder.h"

namespace biu {

using json = nlohmann::json;

inline constexpr int kProtocolVersion = 1;

enum class TransportState { Idle, Stopped, Playing, Paused };
const char* transportStateName(TransportState state);

class EventSink;

struct EngineConfig {
  bool nullOutput = false;
  // Ring buffer capacity in stereo frames.  Default: 2 seconds at 48 kHz.
  size_t ringBufferFrames = static_cast<size_t>(kOutputSampleRate) * 2;
};

class Engine {
 public:
  explicit Engine(EngineConfig config);
  ~Engine();
  Engine(const Engine&) = delete;
  Engine& operator=(const Engine&) = delete;

  // Starts the event writer, opens the default output (best effort), emits the
  // `ready` event and launches the decoder/timer/monitor threads.
  void start();

  // Stops threads, closes output and drains the event writer.  Idempotent.
  void shutdown();

  // True once the `shutdown` command has been received (the protocol loop
  // should stop reading after the response is queued).
  bool exitRequested() const { return exitRequested_.load(); }

  // Handles one JSON-RPC command and returns the complete response object
  // (including "id").  Events emitted as a side effect are queued separately.
  json handleCommand(const std::string& method, const json& params, const json& id);

  // Queue an arbitrary protocol message (used for protocol-level errors).
  void sendMessage(const json& message);

 private:
  // ---- command handlers (they take controlMutex_ themselves) ----
  json dispatch(const std::string& method, const json& params);
  json commandOpen(const json& params);
  json commandPlay();
  json commandPause();
  json commandStop();
  json commandSeek(const json& params);
  json commandSetVolume(const json& params);
  json commandSetMute(const json& params);
  json commandEnumerateDevices();
  json commandSelectDevice(const json& params);
  json commandGetState();

  // ---- events ----
  void emitEvent(const std::string& name, const json& data);
  void emitErrorEvent(const std::string& code, const std::string& message, const std::string& source,
                      bool recoverable, const json& details, bool fatal);
  void emitStateChangedLocked();  // controlMutex_ held, ringMutex_ NOT held
  void emitPositionEventLocked(int64_t positionMs);

  // ---- state snapshots ----
  json trackJsonLocked() const;   // controlMutex_ held
  json outputJsonLocked() const;  // outputMutex_ held
  json outputJson() const;        // locks outputMutex_
  json stateJsonLocked();         // controlMutex_ held

  // ---- position / ring buffer ----
  int64_t positionMsLocked() const;  // ringMutex_ held
  int64_t currentPositionMs() const; // locks ringMutex_
  size_t ringFreeFramesLocked() const;
  void ringClearLocked();
  void ringPushLocked(const int16_t* data, size_t frames);
  size_t ringPull(int16_t* out, size_t frames);

  // ---- threads ----
  void decoderLoop();
  void timerLoop();
  void monitorLoop();
  void handleEndOfStream();
  void handleDecodeError(uint64_t generation, const DecodeError& error);

  // ---- output / device management (all *Locked helpers need outputMutex_) ----
  bool openOutputLocked(const std::string& wantedId, bool fallbackToDefault, bool* usedFallback,
                        std::string* error);
  bool ensureOutputAvailable(std::string* error);  // called with controlMutex_ held
  void emitDeviceChangedLocked(const std::string& reason, const std::string& previousDeviceId);
  void maybeEmitOutputFormatLocked();
  void reportOutputOutageLocked(const std::string& message);
  void checkDevices();

  // Declaration order matters for destruction: sink_ first, output_ after.
  std::unique_ptr<EventSink> sink_;
  EngineConfig config_;
  std::unique_ptr<AudioOutput> output_;

  // Transport / control state.
  mutable std::mutex controlMutex_;
  std::atomic<TransportState> state_{TransportState::Idle};
  std::atomic<bool> playing_{false};
  std::atomic<bool> quit_{false};
  std::atomic<bool> exitRequested_{false};
  std::atomic<bool> shutdownDone_{false};
  std::atomic<double> volume_{1.0};
  std::atomic<bool> muted_{false};
  std::atomic<int64_t> trackDurationMs_{0};
  std::atomic<bool> decoderAvailable_{false};
  std::atomic<uint64_t> generation_{0};
  std::atomic<bool> decodeFailed_{false};
  std::atomic<bool> eofDecoded_{false};
  std::string trackPath_;
  AudioInfo trackInfo_;
  bool atEof_ = false;
  bool threadsStarted_ = false;

  // Decoder thread.
  mutable std::mutex decoderMutex_;
  std::unique_ptr<Decoder> decoder_;
  std::thread decoderThread_;

  // Ring buffer (interleaved S16 stereo) and transport position bookkeeping.
  mutable std::mutex ringMutex_;
  std::condition_variable ringCv_;
  std::vector<int16_t> ring_;
  size_t ringRead_ = 0;
  size_t ringCount_ = 0;  // frames currently queued
  int64_t basePositionMs_ = 0;
  uint64_t playedFrames_ = 0;

  // Position timer.
  std::mutex timerMutex_;
  std::condition_variable timerCv_;
  std::thread timerThread_;

  // Output & device monitoring.
  mutable std::mutex outputMutex_;
  std::string requestedDeviceId_;  // empty = follow system default
  std::string currentDeviceId_;
  std::string currentDeviceName_;
  bool outputOpen_ = false;
  bool formatAnnounced_ = false;
  bool outputOutageReported_ = false;
  std::atomic<bool> deviceLostFlag_{false};
  std::mutex monitorMutex_;
  std::condition_variable monitorCv_;
  std::thread monitorThread_;
};

}  // namespace biu
