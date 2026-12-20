// Minimal stderr logger for the engine.  stdout is reserved for the JSON-RPC
// protocol, so diagnostics always go to stderr.
#pragma once

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <mutex>
#include <string>

namespace biu::log {

enum class Level { Debug = 0, Info = 1, Warn = 2, Error = 3 };

inline int configuredLevel() {
  static const int level = [] {
    const char* env = std::getenv("BIU_AUDIO_LOG");
    if (!env || !*env) return static_cast<int>(Level::Info);
    if (std::strcmp(env, "debug") == 0) return static_cast<int>(Level::Debug);
    if (std::strcmp(env, "warn") == 0) return static_cast<int>(Level::Warn);
    if (std::strcmp(env, "error") == 0) return static_cast<int>(Level::Error);
    if (std::strcmp(env, "silent") == 0) return 100;
    return static_cast<int>(Level::Info);
  }();
  return level;
}

inline void write(Level level, const char* tag, const std::string& message) {
  if (static_cast<int>(level) < configuredLevel()) return;
  static std::mutex mutex;
  std::lock_guard<std::mutex> lock(mutex);
  char stamp[32];
  const std::time_t now = std::time(nullptr);
  std::tm tm{};
#ifdef _WIN32
  localtime_s(&tm, &now);
#else
  localtime_r(&now, &tm);
#endif
  std::strftime(stamp, sizeof(stamp), "%Y-%m-%dT%H:%M:%S", &tm);
  std::fprintf(stderr, "[biu-audio-engine][%s] %s %s\n", tag, stamp, message.c_str());
  std::fflush(stderr);
}

inline void debug(const std::string& message) { write(Level::Debug, "debug", message); }
inline void info(const std::string& message) { write(Level::Info, "info", message); }
inline void warn(const std::string& message) { write(Level::Warn, "warn", message); }
inline void error(const std::string& message) { write(Level::Error, "error", message); }

}  // namespace biu::log
