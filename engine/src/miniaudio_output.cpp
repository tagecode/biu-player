// Real shared-mode output backend backed by the vendored miniaudio.
//
// Only shared mode is used for the MVP (see docs/NativeModules.md ADR-002).
// miniaudio is compiled into this translation unit; the rest of the engine only
// sees biu::AudioOutput.
#define MINIAUDIO_IMPLEMENTATION
#define MA_NO_ENCODING
#define MA_NO_DECODING
#define MA_NO_GENERATION
#define MA_NO_RESOURCE_MANAGER
#define MA_NO_NODE_GRAPH
#define MA_NO_ENGINE
#include "miniaudio.h"

#include "audio_output.h"
#include "log.h"

#include <algorithm>
#include <atomic>
#include <cstring>
#include <mutex>
#include <string>
#include <vector>

namespace biu {
namespace {

std::string deviceIdToString(const ma_device_id& id) {
  static const char kHex[] = "0123456789abcdef";
  const auto* bytes = reinterpret_cast<const unsigned char*>(&id);
  std::string out;
  out.reserve(sizeof(ma_device_id) * 2);
  for (size_t i = 0; i < sizeof(ma_device_id); ++i) {
    out.push_back(kHex[bytes[i] >> 4]);
    out.push_back(kHex[bytes[i] & 0x0F]);
  }
  return out;
}

bool deviceIdFromString(const std::string& text, ma_device_id* id) {
  if (text.size() != sizeof(ma_device_id) * 2) return false;
  std::memset(id, 0, sizeof(*id));
  auto* bytes = reinterpret_cast<unsigned char*>(id);
  auto nibble = [](char c) -> int {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  };
  for (size_t i = 0; i < sizeof(ma_device_id); ++i) {
    const int hi = nibble(text[i * 2]);
    const int lo = nibble(text[i * 2 + 1]);
    if (hi < 0 || lo < 0) return false;
    bytes[i] = static_cast<unsigned char>((hi << 4) | lo);
  }
  return true;
}

class MiniaudioOutput final : public AudioOutput {
 public:
  MiniaudioOutput() {
    ma_result result = ma_context_init(nullptr, 0, nullptr, &context_);
    if (result == MA_SUCCESS) {
      contextReady_ = true;
    } else {
      log::warn(std::string("miniaudio context init failed: ") + ma_result_description(result));
    }
  }

  ~MiniaudioOutput() override {
    close();
    if (contextReady_) {
      ma_context_uninit(&context_);
      contextReady_ = false;
    }
  }

  const char* backendName() const override { return "miniaudio"; }

  std::vector<AudioDeviceInfo> enumerateDevices() override {
    std::vector<AudioDeviceInfo> devices;
    if (!contextReady_) return devices;
    ma_device_info* playback = nullptr;
    ma_uint32 playbackCount = 0;
    ma_device_info* capture = nullptr;
    ma_uint32 captureCount = 0;
    const ma_result result =
        ma_context_get_devices(&context_, &playback, &playbackCount, &capture, &captureCount);
    if (result != MA_SUCCESS) return devices;
    for (ma_uint32 i = 0; i < playbackCount; ++i) {
      AudioDeviceInfo info;
      info.id = deviceIdToString(playback[i].id);
      info.name = playback[i].name;
      info.isDefault = playback[i].isDefault != 0;
      devices.push_back(std::move(info));
    }
    return devices;
  }

  bool open(const std::string& deviceId, const OutputFormat& format, AudioPullCallback callback,
            std::string* error) override {
    close();
    if (!contextReady_) {
      if (error) *error = "Audio context is not available";
      return false;
    }
    if (format.sampleRate != kOutputSampleRate || format.channels != kOutputChannels) {
      if (error) *error = "The miniaudio backend only supports 48000 Hz stereo S16";
      return false;
    }

    ma_device_id wantedId{};
    const ma_device_id* requested = nullptr;
    if (!deviceId.empty()) {
      if (!deviceIdFromString(deviceId, &wantedId)) {
        if (error) *error = "Invalid output device id: " + deviceId;
        return false;
      }
      requested = &wantedId;
    }

    {
      std::lock_guard<std::mutex> lock(mutex_);
      callback_ = std::move(callback);
    }

    ma_device_config config = ma_device_config_init(ma_device_type_playback);
    config.playback.format = ma_format_s16;
    config.playback.channels = kOutputChannels;
    config.sampleRate = kOutputSampleRate;
    config.playback.pDeviceID = requested;
    config.playback.shareMode = ma_share_mode_shared;
    config.dataCallback = &MiniaudioOutput::dataCallback;
    config.notificationCallback = &MiniaudioOutput::notificationCallback;
    config.pUserData = this;

    ma_result result = ma_device_init(&context_, &config, &device_);
    if (result != MA_SUCCESS) {
      {
        std::lock_guard<std::mutex> lock(mutex_);
        callback_ = nullptr;
      }
      if (error) {
        *error = std::string("Failed to open output device: ") + ma_result_description(result);
      }
      return false;
    }
    deviceInited_ = true;

    ma_device_info info{};
    if (ma_device_get_info(&device_, ma_device_type_playback, &info) == MA_SUCCESS) {
      currentId_ = deviceIdToString(info.id);
      currentName_ = info.name;
    } else if (requested) {
      currentId_ = deviceId;
    }

    result = ma_device_start(&device_);
    if (result != MA_SUCCESS) {
      ma_device_uninit(&device_);
      deviceInited_ = false;
      std::lock_guard<std::mutex> lock(mutex_);
      callback_ = nullptr;
      currentId_.clear();
      currentName_.clear();
      if (error) {
        *error = std::string("Failed to start output device: ") + ma_result_description(result);
      }
      return false;
    }
    open_.store(true);
    log::info("miniaudio device opened: " + (currentName_.empty() ? std::string("<unknown>") : currentName_) +
              " (" + currentId_ + ")");
    return true;
  }

  void close() override {
    open_.store(false);
    if (deviceInited_) {
      // Must not hold mutex_ here: ma_device_uninit waits for the data callback,
      // which takes mutex_ briefly.
      ma_device_uninit(&device_);
      deviceInited_ = false;
    }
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
  static void dataCallback(ma_device* device, void* output, const void* input, ma_uint32 frameCount) {
    (void)input;
    if (!device || !output) return;
    auto* self = static_cast<MiniaudioOutput*>(device->pUserData);
    int16_t* out = static_cast<int16_t*>(output);
    AudioPullCallback callback;
    {
      std::lock_guard<std::mutex> lock(self->mutex_);
      callback = self->callback_;
    }
    size_t produced = 0;
    if (callback) {
      produced = std::min<size_t>(callback(out, static_cast<size_t>(frameCount)), frameCount);
    }
    if (produced < frameCount) {
      std::memset(out + produced * kOutputChannels, 0,
                  (static_cast<size_t>(frameCount) - produced) * kOutputChannels * sizeof(int16_t));
    }
  }

  static void notificationCallback(const ma_device_notification* notification) {
    if (!notification || !notification->pDevice) return;
    if (notification->type != ma_device_notification_type_stopped) return;
    auto* self = static_cast<MiniaudioOutput*>(notification->pDevice->pUserData);
    std::function<void()> callback;
    {
      std::lock_guard<std::mutex> lock(self->mutex_);
      callback = self->deviceLostCallback_;
    }
    if (callback) callback();
  }

  ma_context context_{};
  bool contextReady_ = false;
  ma_device device_{};
  bool deviceInited_ = false;
  std::atomic<bool> open_{false};

  mutable std::mutex mutex_;
  std::string currentId_;
  std::string currentName_;
  AudioPullCallback callback_;
  std::function<void()> deviceLostCallback_;
};

}  // namespace

std::unique_ptr<AudioOutput> createMiniaudioOutput() { return std::make_unique<MiniaudioOutput>(); }

const char* miniaudioVersion() { return ma_version_string(); }

}  // namespace biu
