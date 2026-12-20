// Unit tests for the FFmpeg backed decoder.
//
// These tests synthesize their own WAV inputs (PCM16, float32, various sample
// rates/channel counts) so they do not depend on the ffmpeg CLI or on fixtures.
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

extern "C" {
#include <libavutil/log.h>
}

#include "decoder.h"

namespace fs = std::filesystem;

namespace {

fs::path gTmp;
int gChecks = 0;

void check(bool condition, const std::string& what) {
  ++gChecks;
  if (!condition) throw std::runtime_error("check failed: " + what);
}

void appendLE(std::vector<uint8_t>& out, uint64_t value, int bytes) {
  for (int i = 0; i < bytes; ++i) out.push_back(static_cast<uint8_t>((value >> (8 * i)) & 0xFF));
}

struct WavSpec {
  int sampleRate = 48000;
  int channels = 2;
  int bits = 16;           // 16 or 32
  bool floatFormat = false;  // 32-bit IEEE float when true
};

void writeWav(const fs::path& path, const WavSpec& spec, int64_t frames,
              const std::function<int16_t(int64_t frame, int channel)>& sample) {
  std::vector<uint8_t> data;
  data.reserve(static_cast<size_t>(frames) * static_cast<size_t>(spec.channels) * (spec.bits / 8));
  for (int64_t frame = 0; frame < frames; ++frame) {
    for (int channel = 0; channel < spec.channels; ++channel) {
      const int16_t value = sample(frame, channel);
      if (spec.floatFormat) {
        const float f = static_cast<float>(value) / 32768.0f;
        uint32_t raw = 0;
        std::memcpy(&raw, &f, sizeof(raw));
        appendLE(data, raw, 4);
      } else if (spec.bits == 16) {
        appendLE(data, static_cast<uint16_t>(value), 2);
      } else {
        throw std::runtime_error("unsupported test WAV format");
      }
    }
  }

  const uint16_t formatTag = spec.floatFormat ? 3 : 1;
  const uint32_t byteRate = static_cast<uint32_t>(spec.sampleRate) * spec.channels * (spec.bits / 8);
  const uint16_t blockAlign = static_cast<uint16_t>(spec.channels * (spec.bits / 8));
  std::vector<uint8_t> header;
  header.insert(header.end(), {'R', 'I', 'F', 'F'});
  appendLE(header, 36 + data.size(), 4);
  header.insert(header.end(), {'W', 'A', 'V', 'E'});
  header.insert(header.end(), {'f', 'm', 't', ' '});
  appendLE(header, 16, 4);
  appendLE(header, formatTag, 2);
  appendLE(header, static_cast<uint16_t>(spec.channels), 2);
  appendLE(header, static_cast<uint32_t>(spec.sampleRate), 4);
  appendLE(header, byteRate, 4);
  appendLE(header, blockAlign, 2);
  appendLE(header, static_cast<uint16_t>(spec.bits), 2);
  header.insert(header.end(), {'d', 'a', 't', 'a'});
  appendLE(header, data.size(), 4);

  std::ofstream file(path, std::ios::binary);
  if (!file) throw std::runtime_error("cannot create " + path.string());
  file.write(reinterpret_cast<const char*>(header.data()), static_cast<std::streamsize>(header.size()));
  file.write(reinterpret_cast<const char*>(data.data()), static_cast<std::streamsize>(data.size()));
  file.close();
  if (!file) throw std::runtime_error("cannot write " + path.string());
}

std::unique_ptr<biu::Decoder> openOrFail(const fs::path& path, biu::DecodeError* error) {
  auto decoder = biu::Decoder::open(path.string(), error);
  if (!decoder) {
    throw std::runtime_error("failed to open " + path.string() + ": [" + error->code + "] " + error->message);
  }
  return decoder;
}

struct Decoded {
  std::vector<int16_t> samples;  // interleaved S16 stereo at 48 kHz
  bool sawEof = false;
  bool sawError = false;
  biu::DecodeError error;
};

Decoded decodeAll(biu::Decoder& decoder) {
  Decoded result;
  std::vector<int16_t> chunk;
  bool eof = false;
  int iterations = 0;
  while (!eof) {
    biu::DecodeError error;
    const int frames = decoder.decode(4096, chunk, &eof, &error);
    if (frames < 0) {
      result.sawError = true;
      result.error = error;
      return result;
    }
    result.samples.insert(result.samples.end(), chunk.begin(), chunk.end());
    if (++iterations > 10000) throw std::runtime_error("decode did not terminate");
  }
  result.sawEof = true;
  return result;
}

int16_t peakAbs(const std::vector<int16_t>& samples) {
  int peak = 0;
  for (const int16_t s : samples) peak = std::max(peak, std::abs(static_cast<int>(s)));
  return static_cast<int16_t>(peak);
}

// ---------------------------------------------------------------------------
void testPcm16Stereo48k() {
  const fs::path path = gTmp / "pcm16_48k_stereo.wav";
  constexpr int64_t kFrames = 48000;
  writeWav(path, WavSpec{48000, 2, 16, false}, kFrames, [](int64_t, int) { return static_cast<int16_t>(12345); });

  biu::DecodeError error;
  auto decoder = openOrFail(path, &error);
  const biu::AudioInfo& info = decoder->info();
  check(info.codec == "pcm_s16le", "codec is pcm_s16le, got " + info.codec);
  check(info.container == "wav", "container is wav, got " + info.container);
  check(info.probeFormat == "wav", "probeFormat is wav, got " + info.probeFormat);
  check(info.sampleRate == 48000, "source sample rate 48000");
  check(info.channels == 2, "source channels 2");
  check(std::llabs(info.durationMs - 1000) <= 30, "duration ~1000ms, got " + std::to_string(info.durationMs));

  const Decoded decoded = decodeAll(*decoder);
  check(decoded.sawEof, "decode reaches EOF");
  check(decoded.samples.size() % 2 == 0, "interleaved stereo sample count is even");
  const int64_t frames = static_cast<int64_t>(decoded.samples.size() / 2);
  check(std::llabs(frames - kFrames) <= 2, "decoded frame count ~48000, got " + std::to_string(frames));
  // S16/stereo/48k bypasses swresample, so samples must be bit-exact.
  check(decoded.samples.front() == 12345 && decoded.samples.back() == 12345, "bypass preserves samples");

  std::vector<int16_t> chunk;
  bool eof = false;
  error = {};
  const int again = decoder->decode(4096, chunk, &eof, &error);
  check(again == 0 && eof, "decode after EOF returns 0 frames with eof set");
}

void testResampleMono44100() {
  const fs::path path = gTmp / "pcm16_44k1_mono.wav";
  constexpr int64_t kFrames = 44100;
  writeWav(path, WavSpec{44100, 1, 16, false}, kFrames, [](int64_t frame, int) {
    return static_cast<int16_t>(16000.0 * std::sin(2.0 * 3.14159265358979323846 * 440.0 * static_cast<double>(frame) / 44100.0));
  });

  biu::DecodeError error;
  auto decoder = openOrFail(path, &error);
  const biu::AudioInfo& info = decoder->info();
  check(info.codec == "pcm_s16le", "44.1k codec is pcm_s16le");
  check(info.sampleRate == 44100, "source sample rate 44100");
  check(info.channels == 1, "source channels 1");
  check(std::llabs(info.durationMs - 1000) <= 30, "44.1k duration ~1000ms");

  const Decoded decoded = decodeAll(*decoder);
  check(decoded.sawEof, "44.1k decode reaches EOF");
  const int64_t frames = static_cast<int64_t>(decoded.samples.size() / 2);
  check(std::llabs(frames - 48000) <= 240, "resampled frame count ~48000, got " + std::to_string(frames));
  bool leftEqualsRight = true;
  for (size_t i = 0; i + 1 < decoded.samples.size(); i += 2) {
    if (decoded.samples[i] != decoded.samples[i + 1]) {
      leftEqualsRight = false;
      break;
    }
  }
  check(leftEqualsRight, "mono is duplicated to both stereo channels");
  // swresample upmixes mono -> stereo with its equal-power default matrix
  // (-3 dB per channel), so a 16000 peak becomes ~11313 per channel.
  const int peak = peakAbs(decoded.samples);
  check(peak >= 10500 && peak <= 18000, "resampled signal peak ~11300..16000, got " + std::to_string(peak));
}

void testFloat32Stereo48k() {
  const fs::path path = gTmp / "float32_48k_stereo.wav";
  constexpr int64_t kFrames = 24000;
  writeWav(path, WavSpec{48000, 2, 32, true}, kFrames, [](int64_t, int channel) {
    return static_cast<int16_t>(channel == 0 ? 10000 : -10000);
  });

  biu::DecodeError error;
  auto decoder = openOrFail(path, &error);
  const biu::AudioInfo& info = decoder->info();
  check(info.codec == "pcm_f32le", "float codec is pcm_f32le, got " + info.codec);
  check(info.sampleRate == 48000 && info.channels == 2, "float format parameters");

  const Decoded decoded = decodeAll(*decoder);
  check(decoded.sawEof, "float decode reaches EOF");
  const int64_t frames = static_cast<int64_t>(decoded.samples.size() / 2);
  check(std::llabs(frames - kFrames) <= 2, "float decoded frame count ~24000, got " + std::to_string(frames));
  check(!decoded.samples.empty(), "float decoded samples not empty");
  check(std::abs(static_cast<int>(decoded.samples[0]) - 10000) <= 2, "float left channel ~10000");
  check(std::abs(static_cast<int>(decoded.samples[1]) + 10000) <= 2, "float right channel ~-10000");
}

void testSeekAccuracy() {
  const fs::path path = gTmp / "ramp_2s.wav";
  constexpr int64_t kFrames = 96000;
  // Strictly increasing ramp: sample(i) = floor(i * 0.3), so a decoded sample
  // value identifies its position in the stream.
  writeWav(path, WavSpec{48000, 2, 16, false}, kFrames, [](int64_t frame, int) {
    return static_cast<int16_t>((frame * 3) / 10);
  });

  biu::DecodeError error;
  auto decoder = openOrFail(path, &error);
  check(decoder->seekToMs(1000, &error), "seek to 1000ms succeeds: " + error.message);
  std::vector<int16_t> chunk;
  bool eof = false;
  int first = decoder->decode(4096, chunk, &eof, &error);
  check(first > 0 && !eof, "decode after seek returns audio");
  const int expected1000 = static_cast<int>((48000 * 3) / 10);
  check(std::abs(static_cast<int>(chunk[0]) - expected1000) <= 10,
        "first sample after seek(1000ms) ~" + std::to_string(expected1000) + ", got " +
            std::to_string(chunk[0]));

  // Remaining audio from 1000ms to 2000ms is ~48000 frames.
  size_t totalFrames = chunk.size() / 2;
  int iterations = 0;
  while (!eof) {
    const int frames = decoder->decode(4096, chunk, &eof, &error);
    check(frames >= 0, "decode after seek does not error: " + error.message);
    totalFrames += chunk.size() / 2;
    if (++iterations > 10000) throw std::runtime_error("seek decode did not terminate");
  }
  check(std::llabs(static_cast<long long>(totalFrames) - 48000) <= 64,
        "frames remaining after seek(1000ms) ~48000, got " + std::to_string(totalFrames));

  check(decoder->seekToMs(500, &error), "seek to 500ms succeeds");
  const int first500 = decoder->decode(2048, chunk, &eof, &error);
  check(first500 > 0, "decode after seek(500ms) returns audio");
  const int expected500 = static_cast<int>((24000 * 3) / 10);
  check(std::abs(static_cast<int>(chunk[0]) - expected500) <= 10,
        "first sample after seek(500ms) ~" + std::to_string(expected500) + ", got " +
            std::to_string(chunk[0]));

  check(decoder->seekToMs(1500, &error), "seek to 1500ms succeeds");
  size_t tailFrames = 0;
  eof = false;
  iterations = 0;
  while (!eof) {
    const int frames = decoder->decode(4096, chunk, &eof, &error);
    check(frames >= 0, "decode after seek(1500ms) does not error: " + error.message);
    tailFrames += chunk.size() / 2;
    if (++iterations > 10000) throw std::runtime_error("seek decode did not terminate");
  }
  check(std::llabs(static_cast<long long>(tailFrames) - 24000) <= 64,
        "frames remaining after seek(1500ms) ~24000, got " + std::to_string(tailFrames));

  // Seeking past the end clamps to the duration and yields an immediate EOF.
  check(decoder->seekToMs(1000000, &error), "seek past end clamps and succeeds");
  eof = false;
  const int afterEnd = decoder->decode(4096, chunk, &eof, &error);
  check(afterEnd >= 0, "decode at end does not error: " + error.message);
  check(!eof || chunk.empty(), "decode at end is empty or already EOF");
}

void testProbeIgnoresExtension() {
  const fs::path wav = gTmp / "probe_source.wav";
  writeWav(wav, WavSpec{48000, 2, 16, false}, 4800, [](int64_t, int) { return static_cast<int16_t>(1000); });
  const fs::path disguised = gTmp / "actually_wav.mp3";
  fs::copy_file(wav, disguised, fs::copy_options::overwrite_existing);

  biu::DecodeError error;
  auto decoder = openOrFail(disguised, &error);
  const biu::AudioInfo& info = decoder->info();
  check(info.container == "wav", "content probe picks wav for a .mp3 name, got " + info.container);
  check(info.codec == "pcm_s16le", "content probe picks pcm_s16le for a .mp3 name, got " + info.codec);
  const Decoded decoded = decodeAll(*decoder);
  check(decoded.sawEof && decoded.samples.size() == 4800 * 2, "disguised WAV decodes fully");
}

void testOpenErrors() {
  biu::DecodeError error;

  // Missing file.
  {
    auto decoder = biu::Decoder::open((gTmp / "missing.wav").string(), &error);
    check(!decoder, "missing file fails to open");
    check(error.code == "fileNotFound", "missing file code is fileNotFound, got " + error.code);
    check(!error.message.empty(), "missing file has a message");
    check(error.ffmpegError != 0, "missing file carries an ffmpeg error code");
  }

  // Empty file.
  {
    const fs::path empty = gTmp / "empty.wav";
    { std::ofstream file(empty, std::ios::binary); }
    auto decoder = biu::Decoder::open(empty.string(), &error);
    check(!decoder, "empty file fails to open");
    check(error.code == "emptyFile", "empty file code is emptyFile, got " + error.code);
    check(!error.message.empty(), "empty file has a message");
  }

  // Random bytes with a known audio extension: must be rejected.
  {
    const fs::path junk = gTmp / "junk.wav";
    std::vector<uint8_t> bytes(8192);
    for (size_t i = 0; i < bytes.size(); ++i) bytes[i] = static_cast<uint8_t>((i * 37 + 11) & 0xFF);
    {
      std::ofstream file(junk, std::ios::binary);
      file.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
    }
    auto decoder = biu::Decoder::open(junk.string(), &error);
    check(!decoder, "junk content fails to open");
    check(error.code == "unsupportedFormat" || error.code == "corruptFile",
          "junk content code is unsupportedFormat/corruptFile, got " + error.code);
    check(!error.message.empty(), "junk content has a message");
  }

  // A PDF-like text file is not audio.
  {
    const fs::path text = gTmp / "notes.mp3";
    {
      std::ofstream file(text);
      file << "%PDF-1.4\nnot audio at all\n";
    }
    auto decoder = biu::Decoder::open(text.string(), &error);
    check(!decoder, "text file with .mp3 extension fails to open");
    check(!error.code.empty(), "text file error is structured");
  }
}

void testTruncatedWavDoesNotCrash() {
  const fs::path full = gTmp / "truncate_full.wav";
  writeWav(full, WavSpec{48000, 2, 16, false}, 48000, [](int64_t frame, int) {
    return static_cast<int16_t>(std::sin(static_cast<double>(frame) / 20.0) * 8000.0);
  });
  const fs::path truncated = gTmp / "truncated.wav";
  fs::copy_file(full, truncated, fs::copy_options::overwrite_existing);
  // Keep a valid RIFF header but cut the data chunk roughly in thirds.
  fs::resize_file(truncated, 128000);

  biu::DecodeError error;
  auto decoder = biu::Decoder::open(truncated.string(), &error);
  bool eof = false;
  bool sawError = false;
  size_t frames = 0;
  if (decoder) {
    std::vector<int16_t> chunk;
    int iterations = 0;
    while (!eof) {
      const int produced = decoder->decode(4096, chunk, &eof, &error);
      if (produced < 0) {
        check(!error.code.empty(), "truncated WAV decode error has a code");
        check(!error.message.empty(), "truncated WAV decode error has a message");
        sawError = true;
        break;
      }
      frames += chunk.size() / 2;
      if (++iterations > 1000) throw std::runtime_error("truncated WAV decode did not terminate");
    }
  } else {
    check(!error.code.empty(), "truncated WAV open error has a code");
    sawError = true;
  }
  check(sawError || eof, "truncated WAV decode ends with EOF or a structured error");
  // Whatever happened, it must be a bounded amount of audio, not a full track.
  check(frames <= 48000, "truncated WAV did not produce phantom audio");
  std::cout << "    (truncated WAV: " << frames << " frames, "
            << (sawError ? "structured error [" + error.code + "]" : std::string("clean EOF")) << ")\n";
}

}  // namespace

int main() {
  av_log_set_level(AV_LOG_ERROR);
  gTmp = fs::temp_directory_path() /
         ("biu_engine_test_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
  std::error_code ec;
  fs::create_directories(gTmp, ec);
  if (ec) {
    std::cerr << "cannot create temp dir " << gTmp << ": " << ec.message() << "\n";
    return 1;
  }

  struct Test {
    const char* name;
    void (*fn)();
  };
  const Test tests[] = {
      {"pcm16_stereo_48k", testPcm16Stereo48k},
      {"resample_mono_44k1", testResampleMono44100},
      {"float32_stereo_48k", testFloat32Stereo48k},
      {"seek_accuracy", testSeekAccuracy},
      {"probe_ignores_extension", testProbeIgnoresExtension},
      {"open_errors", testOpenErrors},
      {"truncated_wav", testTruncatedWavDoesNotCrash},
  };

  int failures = 0;
  for (const auto& test : tests) {
    try {
      test.fn();
      std::cout << "[PASS] " << test.name << "\n";
    } catch (const std::exception& e) {
      ++failures;
      std::cout << "[FAIL] " << test.name << ": " << e.what() << "\n";
    }
  }

  fs::remove_all(gTmp, ec);
  std::cout << (failures == 0 ? "All decoder tests passed" : "Decoder tests FAILED") << " (" << gChecks
            << " checks, " << failures << " failures)\n";
  return failures == 0 ? 0 : 1;
}
