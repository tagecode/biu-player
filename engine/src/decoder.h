// BiuPlayer audio engine - FFmpeg backed decoder.
//
// Opens input strictly by content (probe buffer), never by file extension,
// decodes to interleaved S16 stereo at kOutputSampleRate.  swresample is only
// allocated when the source is not already S16/stereo/48 kHz.
#pragma once

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "audio_output.h"

struct AVFormatContext;
struct AVCodecContext;
struct AVFrame;
struct AVPacket;
struct SwrContext;

namespace biu {

struct DecodeError {
  std::string code;     // fileNotFound, emptyFile, unsupportedFormat, corruptFile,
                        // noAudioStream, unsupportedAudio, decodeError, readError, seekFailed
  std::string message;  // human readable
  int ffmpegError = 0;  // AVERROR_* value when applicable
};

struct AudioInfo {
  std::string path;
  std::string container;    // demuxer name, e.g. "flac", "mp3", "mov,mp4,m4a,3gp,3g2,mj2"
  std::string codec;        // decoder name, e.g. "flac", "mp3", "aac", "alac", "vorbis"
  std::string probeFormat;  // demuxer chosen by content probe (same as container today)
  int sampleRate = 0;       // source sample rate
  int channels = 0;         // source channel count
  int64_t durationMs = 0;   // 0 when the container does not provide a duration
  int64_t bitRate = 0;
};

class Decoder {
 public:
  // Probe and open `path`.  Returns nullptr and fills *error on failure.
  static std::unique_ptr<Decoder> open(const std::string& path, DecodeError* error);

  ~Decoder();
  Decoder(const Decoder&) = delete;
  Decoder& operator=(const Decoder&) = delete;

  const AudioInfo& info() const { return info_; }

  // Produce up to `maxFrames` stereo S16 frames at kOutputSampleRate into
  // `out` (the vector is cleared first).  Returns the number of frames written
  // (0 is valid when *eof is set), or -1 on error.  *eof is set once the input
  // and all resampler delay have been fully drained.
  int decode(int maxFrames, std::vector<int16_t>& out, bool* eof, DecodeError* error);

  // Seek to `ms` (clamped by the caller).  Flushes decoder/resampler state.
  bool seekToMs(int64_t ms, DecodeError* error);

 private:
  Decoder() = default;
  void closeResources();

  bool receiveFrame(bool* gotFrame, DecodeError* error);
  bool convertFrame(const AVFrame* frame, DecodeError* error);
  bool flushResampler(DecodeError* error);
  bool setupResampler(const AVFrame* frame, DecodeError* error);
  void resetResampler();

  static constexpr int kTargetSampleRate = kOutputSampleRate;
  static constexpr int kTargetChannels = kOutputChannels;

  AudioInfo info_;
  AVFormatContext* format_ = nullptr;
  AVCodecContext* codec_ = nullptr;
  AVFrame* frame_ = nullptr;
  AVPacket* packet_ = nullptr;
  SwrContext* swr_ = nullptr;
  int streamIndex_ = -1;

  // Stream time base (kept as plain ints so this header stays FFmpeg-free).
  int timeBaseNum_ = 0;
  int timeBaseDen_ = 1;

  // Demux/decode state.
  bool demuxEof_ = false;       // av_read_frame returned EOF
  bool flushSent_ = false;      // a null packet was submitted to the decoder
  bool streamEnded_ = false;    // decoder reported EOF and resampler was flushed

  // After a seek, whole frames before the target and the leading part of the
  // frame that straddles the target are dropped so playback resumes at ~target.
  bool seekPending_ = false;
  double seekTargetMs_ = 0.0;
  int64_t skipOutFrames_ = 0;

  // Converted samples not yet handed to the caller (interleaved S16 stereo).
  std::vector<int16_t> pending_;
  size_t pendingOffset_ = 0;
};

}  // namespace biu
