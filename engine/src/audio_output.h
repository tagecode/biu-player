// BiuPlayer audio engine - output abstraction.
//
// MVP scope: shared-mode output only.  The engine always feeds the backend a
// fixed S16 / 48 kHz / stereo stream; per-track conversion happens in the
// decoder so the output device never has to be torn down on track changes.
#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace biu {

inline constexpr int kOutputSampleRate = 48000;
inline constexpr int kOutputChannels = 2;
inline constexpr const char* kOutputSampleFormat = "s16";

struct AudioDeviceInfo {
  std::string id;       // opaque, stable for the lifetime of the device entry
  std::string name;     // human readable
  bool isDefault = false;
};

struct OutputFormat {
  int sampleRate = kOutputSampleRate;
  int channels = kOutputChannels;
};

// Pull callback invoked on the backend's audio thread (or the null backend's
// pacing thread).  It must fill `frames` interleaved S16 frames into `out` and
// return how many frames it actually produced; the backend outputs silence for
// the remainder.  The callback must not block for long.
using AudioPullCallback = std::function<size_t(int16_t* out, size_t frames)>;

// Shared-mode output abstraction.  Implementations:
//   * MiniaudioOutput - real devices (CoreAudio / WASAPI / ALSA / Pulse / ...)
//   * NullAudioOutput  - pacing-only backend for tests and CI (BIU_AUDIO_NULL=1)
class AudioOutput {
 public:
  virtual ~AudioOutput() = default;

  // Backend identifier reported in the protocol: "miniaudio" or "null".
  virtual const char* backendName() const = 0;

  // Enumerate playback devices.  Must be safe to call while the device is open.
  virtual std::vector<AudioDeviceInfo> enumerateDevices() = 0;

  // Open (or reopen) the shared-mode playback device.
  // `deviceId` empty means "system default".  On success the backend invokes
  // `callback` from its audio thread until close().  On failure returns false and
  // fills *error, and the backend must be left closed.
  virtual bool open(const std::string& deviceId, const OutputFormat& format,
                    AudioPullCallback callback, std::string* error) = 0;

  // Stop and release the current device.  Safe to call when already closed.
  virtual void close() = 0;

  virtual bool isOpen() const = 0;
  virtual std::string currentDeviceId() const = 0;
  virtual std::string currentDeviceName() const = 0;

  // Optional early signal that the active device stopped (e.g. unplugged).
  // The callback must NOT call open()/close() from inside; it should only wake
  // a control thread which then re-checks device availability.
  virtual void setDeviceLostCallback(std::function<void()> callback) = 0;
};

std::unique_ptr<AudioOutput> createMiniaudioOutput();
std::unique_ptr<AudioOutput> createNullOutput();

// Version string of the vendored miniaudio (also available in the null build).
const char* miniaudioVersion();

}  // namespace biu
