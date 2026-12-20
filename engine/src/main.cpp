// biu-audio-engine entry point.
//
// Environment:
//   BIU_AUDIO_NULL=1   use the test/CI null output backend instead of devices
//   BIU_AUDIO_LOG=...  debug | info (default) | warn | error | silent
#include <csignal>
#include <cstdlib>
#include <cstring>
#include <exception>
#include <string>

extern "C" {
#include <libavutil/log.h>
}

#include "engine.h"
#include "log.h"
#include "protocol.h"

namespace {

bool envTruthy(const char* name) {
  const char* value = std::getenv(name);
  if (!value || !*value) return false;
  return std::strcmp(value, "1") == 0 || std::strcmp(value, "true") == 0 || std::strcmp(value, "TRUE") == 0 ||
         std::strcmp(value, "yes") == 0;
}

}  // namespace

int main() {
#ifndef _WIN32
  std::signal(SIGPIPE, SIG_IGN);
#endif
  // Keep stderr quiet about expected corrupt-file probes; structured errors
  // are reported through the protocol.
  av_log_set_level(AV_LOG_ERROR);

  biu::EngineConfig config;
  config.nullOutput = envTruthy("BIU_AUDIO_NULL");

  try {
    biu::Engine engine(config);
    engine.start();
    const int exitCode = biu::runStdioServer(engine);
    engine.shutdown();
    return exitCode;
  } catch (const std::exception& e) {
    biu::log::error(std::string("Fatal engine error: ") + e.what());
    return 1;
  } catch (...) {
    biu::log::error("Fatal engine error");
    return 1;
  }
}
