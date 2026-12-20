// Test / CI audio backend (BIU_AUDIO_NULL=1).
//
// There is no real device: a dedicated thread simulates the audio clock by
// calling the pull callback every 10 ms with 480 frames, exactly like a real
// shared-mode device would.  Two fake devices are exposed so that device
// selection and fallback logic can be exercised in tests.
#include "audio_output.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <mutex>
#include <thread>
#include <vector>

namespace biu {
namespace {

constexpr int kBlockFrames = 480;  // 10 ms at 48 kHz

struct NullDevice {
  const char* id;
  const char* name;
  bool isDefault;
};

constexpr NullDevice kNullDevices[] = {
    {"null-default", "Null Output (test default)", true},
    {"null-alt", "Null Output (test alternate)", false},
};

class NullAudioOutput final : public AudioOutput {
 public:
  const char* backendName() const override { return "null"; }

  std::vector<AudioDeviceInfo> enumerateDevices() override {
    std::vector<AudioDeviceInfo> devices;
    for (const auto& dev : kNullDevices) {
      devices.push_back(AudioDeviceInfo{dev.id, dev.name, dev.isDefault});
    }
    return devices;
  }

  bool open(const std::string& deviceId, const OutputFormat& format, AudioPullCallback callback,
            std::string* error) override {
    close();
    if (format.sampleRate != kOutputSampleRate || format.channels != kOutputChannels) {
      if (error) *error = "The null backend only supports 48000 Hz stereo S16";
      return false;
    }
    const NullDevice* chosen = &kNullDevices[0];
    if (!deviceId.empty()) {
      chosen = nullptr;
      for (const auto& dev : kNullDevices) {
        if (deviceId == dev.id) {
          chosen = &dev;
          break;
        }
      }
      if (!chosen) {
        if (error) *error = "Unknown null output device id: " + deviceId;
        return false;
      }
    }
    {
      std::lock_guard<std::mutex> lock(mutex_);
      callback_ = std::move(callback);
      currentId_ = chosen->id;
      currentName_ = chosen->name;
    }
    open_.store(true);
    stop_.store(false);
    thread_ = std::thread([this] { run(); });
    return true;
  }

  void close() override {
    stop_.store(true);
    {
      std::lock_guard<std::mutex> lock(mutex_);
      open_.store(false);
    }
    cv_.notify_all();
    if (thread_.joinable()) thread_.join();
    std::lock_guard<std::mutex> lock(mutex_);
    callback_ = nullptr;
    currentId_.clear();
    currentName_.clear();
  }

  bool isOpen() const override { return open_.load(); }

  std::string currentDeviceId() const override {
    std::lock_guard<std::mutex> lock(mutex_);
    return currentId_;
  }

  std::string currentDeviceName() const override {
    std::lock_guard<std::mutex> lock(mutex_);
    return currentName_;
  }

  void setDeviceLostCallback(std::function<void()> callback) override {
    std::lock_guard<std::mutex> lock(mutex_);
    deviceLostCallback_ = std::move(callback);
  }

 private:
  void run() {
    const auto block = std::chrono::microseconds(static_cast<int64_t>(kBlockFrames) * 1000000 /
                                                 kOutputSampleRate);
    auto next = std::chrono::steady_clock::now();
    std::vector<int16_t> buffer(static_cast<size_t>(kBlockFrames) * kOutputChannels, 0);

    for (;;) {
      AudioPullCallback callback;
      {
        std::lock_guard<std::mutex> lock(mutex_);
        if (stop_.load() || !open_.load()) break;
        callback = callback_;
      }
      size_t produced = 0;
      if (callback) {
        produced = std::min(callback(buffer.data(), kBlockFrames), static_cast<size_t>(kBlockFrames));
      }
      // Backends must output silence for frames the pull callback did not fill.
      std::fill(buffer.begin() + static_cast<std::ptrdiff_t>(produced * kOutputChannels), buffer.end(), 0);

      next += block;
      const auto now = std::chrono::steady_clock::now();
      if (next + block < now) next = now;  // do not spiral after a scheduler stall

      std::unique_lock<std::mutex> lock(mutex_);
      if (cv_.wait_until(lock, next, [this] { return stop_.load(); })) break;
    }
  }

  mutable std::mutex mutex_;
  std::condition_variable cv_;
  std::thread thread_;
  AudioPullCallback callback_;
  std::function<void()> deviceLostCallback_;
  std::atomic<bool> open_{false};
  std::atomic<bool> stop_{false};
  std::string currentId_;
  std::string currentName_;
};

}  // namespace

std::unique_ptr<AudioOutput> createNullOutput() { return std::make_unique<NullAudioOutput>(); }

}  // namespace biu
