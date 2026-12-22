#include "decoder.h"

#include "audio_output.h"
#include "log.h"

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/avutil.h>
#include <libavutil/channel_layout.h>
#include <libavutil/error.h>
#include <libavutil/mathematics.h>
#include <libavutil/samplefmt.h>
#include <libavutil/opt.h>
#include <libswresample/swresample.h>
}

#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#endif

namespace biu {

namespace {

constexpr int kProbeBytes = 1024 * 1024;

void setError(DecodeError* error, const char* code, std::string message, int ffmpegError = 0) {
  if (!error) return;
  error->code = code;
  error->message = std::move(message);
  error->ffmpegError = ffmpegError;
}

std::string avErrString(int err) {
  char buf[AV_ERROR_MAX_STRING_SIZE] = {0};
  av_strerror(err, buf, sizeof(buf));
  return std::string(buf);
}

bool defaultStereoLayout(AVChannelLayout* layout) {
  av_channel_layout_default(layout, kOutputChannels);
  return layout->nb_channels == kOutputChannels;
}

bool frameLayoutIsStereo(const AVChannelLayout& layout) {
  if (layout.nb_channels != kOutputChannels) return false;
  AVChannelLayout stereo;
  if (!defaultStereoLayout(&stereo)) {
    av_channel_layout_uninit(&stereo);
    return false;
  }
  const bool same = av_channel_layout_compare(&layout, &stereo) == 0;
  av_channel_layout_uninit(&stereo);
  return same;
}

// True when the decoded frame can be forwarded to the fixed S16/48k/stereo
// output without involving swresample at all.
bool isBypassable(const AVFrame* frame) {
  return frame->format == AV_SAMPLE_FMT_S16 && frame->sample_rate == kOutputSampleRate &&
         frame->extended_data != nullptr && frameLayoutIsStereo(frame->ch_layout) &&
         frame->nb_samples > 0;
}

std::string codecName(enum AVCodecID id) {
  const AVCodecDescriptor* desc = avcodec_descriptor_get(id);
  if (desc && desc->name) return desc->name;
  const AVCodec* c = avcodec_find_decoder(id);
  return (c && c->name) ? c->name : "unknown";
}

// The engine receives paths as UTF-8 JSON strings. On Windows the CRT's
// fopen() interprets narrow paths in the process ANSI code page, so a UTF-8
// path containing non-ASCII characters (e.g. Chinese file names) would fail
// with ENOENT. Convert to UTF-16 and use the wide-character variant there.
std::FILE* openFileForRead(const std::string& path) {
#ifdef _WIN32
  const int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path.data(),
                                         static_cast<int>(path.size()), nullptr, 0);
  if (length <= 0) {
    errno = EINVAL;
    return nullptr;
  }
  std::wstring wide(static_cast<size_t>(length), L'\0');
  MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path.data(), static_cast<int>(path.size()),
                      wide.data(), length);
  return _wfopen(wide.c_str(), L"rb");
#else
  return std::fopen(path.c_str(), "rb");
#endif
}

}  // namespace

Decoder::~Decoder() { closeResources(); }

void Decoder::closeResources() {
  pending_.clear();
  pendingOffset_ = 0;
  if (swr_) swr_free(&swr_);
  if (frame_) av_frame_free(&frame_);
  if (packet_) av_packet_free(&packet_);
  if (codec_) avcodec_free_context(&codec_);
  if (format_) avformat_close_input(&format_);
  streamIndex_ = -1;
}

std::unique_ptr<Decoder> Decoder::open(const std::string& path, DecodeError* error) {
  if (error) *error = DecodeError{};
  if (path.empty()) {
    setError(error, "invalidParams", "File path is empty");
    return nullptr;
  }

  // Probe the first bytes of the file content.  The extension is never used to
  // decide how a file is decoded.
  std::vector<unsigned char> probeBuffer(static_cast<size_t>(kProbeBytes) + AVPROBE_PADDING_SIZE, 0);
  size_t probeBytes = 0;
  {
    std::FILE* file = openFileForRead(path);
    if (!file) {
      const int e = errno;
      setError(error, e == ENOENT || e == ENOTDIR ? "fileNotFound" : "readError",
               e == ENOENT || e == ENOTDIR ? "File not found: " + path
                                            : "Cannot read file: " + path + " (" + std::strerror(e) + ")",
               e == ENOENT || e == ENOTDIR ? AVERROR(ENOENT) : AVERROR(e));
      return nullptr;
    }
    probeBytes = std::fread(probeBuffer.data(), 1, static_cast<size_t>(kProbeBytes), file);
    const bool readFailed = std::ferror(file) != 0;
    std::fclose(file);
    if (readFailed) {
      setError(error, "readError", "Failed while reading file: " + path, AVERROR(EIO));
      return nullptr;
    }
    if (probeBytes == 0) {
      setError(error, "emptyFile", "File is empty: " + path);
      return nullptr;
    }
  }

  AVProbeData probe{};
  probe.filename = path.c_str();
  probe.buf = probeBuffer.data();
  probe.buf_size = static_cast<int>(probeBytes);
  probe.mime_type = nullptr;
  int probeScore = 0;
  const AVInputFormat* detectedFormat = av_probe_input_format3(&probe, 1, &probeScore);
  if (!detectedFormat || probeScore <= 0) {
    // Fall back to FFmpeg's own content probe once before giving up; this
    // still never consults the file extension.
    detectedFormat = nullptr;
  }

  AVFormatContext* format = nullptr;
  int r = avformat_open_input(&format, path.c_str(), detectedFormat, nullptr);
  if (r < 0) {
    if (format) avformat_close_input(&format);
    const bool notFound = r == AVERROR(ENOENT);
    setError(error, notFound ? "fileNotFound" : "unsupportedFormat",
             notFound ? "File not found: " + path
                      : "Could not open input as a supported audio file: " + avErrString(r),
             r);
    return nullptr;
  }

  r = avformat_find_stream_info(format, nullptr);
  if (r < 0) {
    avformat_close_input(&format);
    setError(error, "corruptFile", "Failed to read stream information: " + avErrString(r), r);
    return nullptr;
  }

  const int streamIndex = av_find_best_stream(format, AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);
  if (streamIndex < 0) {
    avformat_close_input(&format);
    setError(error, "noAudioStream", "The file contains no decodable audio stream",
             streamIndex < 0 ? streamIndex : 0);
    return nullptr;
  }

  AVStream* stream = format->streams[streamIndex];
  const AVCodecParameters* par = stream->codecpar;
  const AVCodec* codec = avcodec_find_decoder(par->codec_id);
  if (!codec) {
    const std::string name = codecName(par->codec_id);
    avformat_close_input(&format);
    setError(error, "unsupportedAudio", "Unsupported audio codec: " + name);
    return nullptr;
  }

  AVCodecContext* codecCtx = avcodec_alloc_context3(codec);
  if (!codecCtx) {
    avformat_close_input(&format);
    setError(error, "decodeError", "Failed to allocate decoder context");
    return nullptr;
  }
  r = avcodec_parameters_to_context(codecCtx, par);
  if (r >= 0) {
    codecCtx->pkt_timebase = stream->time_base;
    r = avcodec_open2(codecCtx, codec, nullptr);
  }
  if (r < 0) {
    avcodec_free_context(&codecCtx);
    avformat_close_input(&format);
    setError(error, "unsupportedAudio",
             "Failed to open decoder for " + codecName(par->codec_id) + ": " + avErrString(r), r);
    return nullptr;
  }

  auto decoder = std::unique_ptr<Decoder>(new Decoder());
  decoder->format_ = format;
  decoder->codec_ = codecCtx;
  decoder->streamIndex_ = streamIndex;
  decoder->frame_ = av_frame_alloc();
  decoder->packet_ = av_packet_alloc();
  if (!decoder->frame_ || !decoder->packet_) {
    setError(error, "decodeError", "Failed to allocate decoder buffers");
    return nullptr;
  }

  AudioInfo info;
  info.path = path;
  info.container = format->iformat && format->iformat->name ? format->iformat->name : "";
  info.probeFormat = info.container;
  info.codec = codecName(par->codec_id);
  info.sampleRate = codecCtx->sample_rate > 0 ? codecCtx->sample_rate : par->sample_rate;
  info.channels = codecCtx->ch_layout.nb_channels > 0 ? codecCtx->ch_layout.nb_channels
                                                      : par->ch_layout.nb_channels;
  int64_t durationMs = 0;
  if (stream->duration != AV_NOPTS_VALUE && stream->duration > 0) {
    durationMs = static_cast<int64_t>(std::llround(stream->duration * av_q2d(stream->time_base) * 1000.0));
  } else if (format->duration != AV_NOPTS_VALUE && format->duration > 0) {
    durationMs = static_cast<int64_t>(std::llround(static_cast<double>(format->duration) * 1000.0 / AV_TIME_BASE));
  }
  info.durationMs = durationMs > 0 ? durationMs : 0;
  if (par->bit_rate > 0) {
    info.bitRate = par->bit_rate;
  } else if (format->bit_rate > 0) {
    info.bitRate = format->bit_rate;
  }
  if (info.sampleRate <= 0 || info.channels <= 0) {
    setError(error, "unsupportedAudio", "Audio stream has invalid sample rate or channel count");
    return nullptr;
  }
  decoder->info_ = info;
  decoder->timeBaseNum_ = stream->time_base.num;
  decoder->timeBaseDen_ = stream->time_base.den;

  log::info("opened '" + path + "' container=" + info.container + " codec=" + info.codec +
            " sampleRate=" + std::to_string(info.sampleRate) + " channels=" + std::to_string(info.channels) +
            " durationMs=" + std::to_string(info.durationMs));
  return decoder;
}

bool Decoder::setupResampler(const AVFrame* frame, DecodeError* error) {
  if (swr_) swr_free(&swr_);

  AVChannelLayout outputLayout;
  if (!defaultStereoLayout(&outputLayout)) {
    setError(error, "decodeError", "Failed to build stereo output layout");
    return false;
  }

  AVChannelLayout inputLayout{};
  if (frame->ch_layout.nb_channels > 0 && frame->ch_layout.order != AV_CHANNEL_ORDER_UNSPEC) {
    int rc = av_channel_layout_copy(&inputLayout, &frame->ch_layout);
    if (rc < 0) {
      av_channel_layout_uninit(&outputLayout);
      setError(error, "decodeError", "Failed to copy input channel layout", rc);
      return false;
    }
  } else {
    const int channels = frame->ch_layout.nb_channels > 0 ? frame->ch_layout.nb_channels
                                                           : codec_->ch_layout.nb_channels;
    if (channels <= 0) {
      av_channel_layout_uninit(&outputLayout);
      setError(error, "unsupportedAudio", "Decoder did not provide a channel layout");
      return false;
    }
    av_channel_layout_default(&inputLayout, channels);
  }

  const int inputRate = frame->sample_rate > 0 ? frame->sample_rate : codec_->sample_rate;
  const AVSampleFormat inputFormat = static_cast<AVSampleFormat>(frame->format);
  int rc = swr_alloc_set_opts2(&swr_, &outputLayout, AV_SAMPLE_FMT_S16, kTargetSampleRate, &inputLayout,
                               inputFormat, inputRate, 0, nullptr);
  av_channel_layout_uninit(&inputLayout);
  av_channel_layout_uninit(&outputLayout);
  if (rc < 0 || !swr_) {
    setError(error, "decodeError", "Failed to configure resampler: " + avErrString(rc), rc);
    swr_free(&swr_);
    return false;
  }
  rc = swr_init(swr_);
  if (rc < 0) {
    swr_free(&swr_);
    setError(error, "decodeError", "Failed to initialize resampler: " + avErrString(rc), rc);
    return false;
  }
  return true;
}

void Decoder::resetResampler() {
  if (swr_) swr_free(&swr_);
}

bool Decoder::flushResampler(DecodeError* error) {
  if (!swr_) return true;
  for (;;) {
    int outCapacity = swr_get_out_samples(swr_, 0);
    if (outCapacity < 0) {
      setError(error, "decodeError", "Resampler flush failed: " + avErrString(outCapacity), outCapacity);
      return false;
    }
    if (outCapacity == 0) outCapacity = 64;
    const size_t oldSize = pending_.size();
    pending_.resize(oldSize + static_cast<size_t>(outCapacity) * kTargetChannels);
    uint8_t* outPtr = reinterpret_cast<uint8_t*>(pending_.data() + oldSize);
    const int converted = swr_convert(swr_, &outPtr, outCapacity, nullptr, 0);
    if (converted < 0) {
      pending_.resize(oldSize);
      setError(error, "decodeError", "Resampler flush failed: " + avErrString(converted), converted);
      return false;
    }
    pending_.resize(oldSize + static_cast<size_t>(converted) * kTargetChannels);
    if (converted == 0) break;
  }
  return true;
}

bool Decoder::receiveFrame(bool* gotFrame, DecodeError* error) {
  *gotFrame = false;
  const int r = avcodec_receive_frame(codec_, frame_);
  if (r == 0) {
    *gotFrame = true;
    return true;
  }
  if (r == AVERROR(EAGAIN) || r == AVERROR_EOF) return true;
  setError(error, "decodeError", "Failed to decode audio: " + avErrString(r), r);
  return false;
}

bool Decoder::convertFrame(const AVFrame* frame, DecodeError* error) {
  if (frame->nb_samples <= 0) return true;

  // Seek accuracy: drop frames that end before the requested position and the
  // leading output of the frame that straddles it.
  if (seekPending_) {
    const AVRational timeBase{timeBaseNum_, timeBaseDen_};
    int64_t pts = frame->best_effort_timestamp;
    if (pts == AV_NOPTS_VALUE) pts = frame->pts;
    if (pts == AV_NOPTS_VALUE || timeBase.den <= 0) {
      seekPending_ = false;
    } else {
      const int frameRate = frame->sample_rate > 0 ? frame->sample_rate : codec_->sample_rate;
      const double startMs = static_cast<double>(pts) * av_q2d(timeBase) * 1000.0;
      const double durationMs = frameRate > 0 ? static_cast<double>(frame->nb_samples) * 1000.0 / frameRate : 0.0;
      const double targetMs = seekTargetMs_;
      if (startMs + durationMs <= targetMs - 0.5) {
        // Entire frame lies before the target: decode it (to keep codec state
        // valid) but do not emit anything.
        return true;
      }
      if (startMs < targetMs - 0.5) {
        const double skip = (targetMs - startMs) * static_cast<double>(kTargetSampleRate) / 1000.0;
        skipOutFrames_ = static_cast<int64_t>(std::llround(skip));
      }
      seekPending_ = false;
    }
  }

  const size_t oldSize = pending_.size();
  if (isBypassable(frame)) {
    const int16_t* samples = reinterpret_cast<const int16_t*>(frame->extended_data[0]);
    const size_t count = static_cast<size_t>(frame->nb_samples) * kTargetChannels;
    pending_.insert(pending_.end(), samples, samples + count);
  } else {
    if (!swr_ && !setupResampler(frame, error)) return false;
    const int outCapacity = swr_get_out_samples(swr_, frame->nb_samples);
    if (outCapacity < 0) {
      setError(error, "decodeError", "Resampler failed: " + avErrString(outCapacity), outCapacity);
      return false;
    }
    pending_.resize(oldSize + static_cast<size_t>(outCapacity) * kTargetChannels);
    uint8_t* outPtr = reinterpret_cast<uint8_t*>(pending_.data() + oldSize);
    const int sourceChannels = frame->ch_layout.nb_channels > 0 ? frame->ch_layout.nb_channels
                                                                 : codec_->ch_layout.nb_channels;
    const int planes = av_sample_fmt_is_planar(static_cast<AVSampleFormat>(frame->format)) ? sourceChannels : 1;
    std::vector<const uint8_t*> inPtrs(static_cast<size_t>(std::max(planes, 1)), nullptr);
    for (int i = 0; i < planes; ++i) inPtrs[static_cast<size_t>(i)] = frame->extended_data[i];
    const int converted = swr_convert(swr_, &outPtr, outCapacity, inPtrs.data(), frame->nb_samples);
    if (converted < 0) {
      pending_.resize(oldSize);
      setError(error, "decodeError", "Resampler failed: " + avErrString(converted), converted);
      return false;
    }
    pending_.resize(oldSize + static_cast<size_t>(converted) * kTargetChannels);
  }

  if (skipOutFrames_ > 0) {
    const int64_t produced = static_cast<int64_t>((pending_.size() - oldSize) / kTargetChannels);
    const int64_t drop = std::min(skipOutFrames_, produced);
    if (drop > 0) {
      pending_.erase(pending_.begin() + static_cast<std::ptrdiff_t>(oldSize),
                     pending_.begin() + static_cast<std::ptrdiff_t>(oldSize + drop * kTargetChannels));
      skipOutFrames_ -= drop;
    }
    if (skipOutFrames_ == 0) skipOutFrames_ = 0;
  }
  return true;
}

int Decoder::decode(int maxFrames, std::vector<int16_t>& out, bool* eof, DecodeError* error) {
  if (error) *error = DecodeError{};
  out.clear();
  if (eof) *eof = false;
  if (!format_ || !codec_ || maxFrames <= 0) return 0;

  const size_t maxSamples = static_cast<size_t>(maxFrames) * kTargetChannels;
  while (pending_.size() - pendingOffset_ < maxSamples && !streamEnded_) {
    bool gotFrame = false;
    if (!receiveFrame(&gotFrame, error)) return -1;
    if (gotFrame) {
      if (!convertFrame(frame_, error)) {
        av_frame_unref(frame_);
        return -1;
      }
      av_frame_unref(frame_);
      continue;
    }

    if (!demuxEof_) {
      const int r = av_read_frame(format_, packet_);
      if (r == AVERROR_EOF) {
        demuxEof_ = true;
        continue;
      }
      if (r < 0) {
        setError(error, "readError", "Failed to read audio data: " + avErrString(r), r);
        return -1;
      }
      if (packet_->stream_index != streamIndex_) {
        av_packet_unref(packet_);
        continue;
      }
      const int sendResult = avcodec_send_packet(codec_, packet_);
      av_packet_unref(packet_);
      if (sendResult < 0 && sendResult != AVERROR(EAGAIN) && sendResult != AVERROR_EOF) {
        setError(error, "decodeError", "Failed to decode audio: " + avErrString(sendResult), sendResult);
        return -1;
      }
      continue;
    }

    if (!flushSent_) {
      const int sendResult = avcodec_send_packet(codec_, nullptr);
      if (sendResult < 0 && sendResult != AVERROR_EOF) {
        setError(error, "decodeError", "Failed to flush decoder: " + avErrString(sendResult), sendResult);
        return -1;
      }
      flushSent_ = true;
      continue;
    }

    if (!flushResampler(error)) return -1;
    streamEnded_ = true;
    break;
  }

  const size_t available = (pending_.size() - pendingOffset_) / kTargetChannels;
  const size_t frames = std::min(available, static_cast<size_t>(maxFrames));
  out.assign(pending_.begin() + static_cast<std::ptrdiff_t>(pendingOffset_),
             pending_.begin() + static_cast<std::ptrdiff_t>(pendingOffset_ + frames * kTargetChannels));
  pendingOffset_ += frames * kTargetChannels;
  if (pendingOffset_ >= pending_.size()) {
    pending_.clear();
    pendingOffset_ = 0;
  } else if (pendingOffset_ >= 65536) {
    pending_.erase(pending_.begin(), pending_.begin() + static_cast<std::ptrdiff_t>(pendingOffset_));
    pendingOffset_ = 0;
  }

  if (streamEnded_ && pendingOffset_ == pending_.size()) {
    if (eof) *eof = true;
  }
  return static_cast<int>(frames);
}

bool Decoder::seekToMs(int64_t ms, DecodeError* error) {
  if (error) *error = DecodeError{};
  if (!format_ || streamIndex_ < 0 || !codec_) {
    setError(error, "seekFailed", "No track is open");
    return false;
  }
  if (ms < 0) ms = 0;
  if (info_.durationMs > 0 && ms > info_.durationMs) ms = info_.durationMs;

  const AVRational timeBase{timeBaseNum_, timeBaseDen_};
  if (timeBase.den <= 0) {
    setError(error, "seekFailed", "Stream has an invalid time base");
    return false;
  }
  const int64_t targetTs = av_rescale_q(ms, AVRational{1, 1000}, timeBase);
  int r = av_seek_frame(format_, streamIndex_, targetTs, AVSEEK_FLAG_BACKWARD);
  if (r < 0) r = av_seek_frame(format_, streamIndex_, targetTs, 0);
  if (r < 0) {
    setError(error, "seekFailed", "Failed to seek in audio stream: " + avErrString(r), r);
    return false;
  }

  avcodec_flush_buffers(codec_);
  demuxEof_ = false;
  flushSent_ = false;
  streamEnded_ = false;
  pending_.clear();
  pendingOffset_ = 0;
  resetResampler();
  skipOutFrames_ = 0;
  seekTargetMs_ = static_cast<double>(ms);
  seekPending_ = true;
  return true;
}

}  // namespace biu
