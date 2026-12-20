#include "protocol.h"

#include <iostream>
#include <string>

#include "engine.h"
#include "log.h"

namespace biu {

namespace {

constexpr size_t kMaxLineBytes = 1024 * 1024;  // 1 MiB; longer lines are rejected

enum class LineResult { Ok, Eof, TooLong };

// Reads one line (without the terminating '\n'; CR from CRLF is dropped).
// Lines longer than `maxBytes` are consumed and discarded, never buffered.
LineResult readLine(std::istream& in, std::string& line, size_t maxBytes) {
  line.clear();
  bool overflow = false;
  for (;;) {
    const int c = in.get();
    if (c == EOF) {
      if (overflow) return LineResult::TooLong;
      if (line.empty()) return LineResult::Eof;
      return LineResult::Ok;
    }
    if (c == '\n') return overflow ? LineResult::TooLong : LineResult::Ok;
    if (c == '\r') continue;
    if (overflow) continue;
    if (line.size() >= maxBytes) {
      overflow = true;
      line.clear();
      line.shrink_to_fit();
      continue;
    }
    line.push_back(static_cast<char>(c));
  }
}

bool isBlank(const std::string& line) {
  for (const char c : line) {
    if (c != ' ' && c != '\t') return false;
  }
  return true;
}

json errorResponse(const json& id, const std::string& code, const std::string& message) {
  return json{{"jsonrpc", "2.0"}, {"id", id}, {"error", json{{"code", code}, {"message", message}}}};
}

}  // namespace

int runStdioServer(Engine& engine) {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);

  for (;;) {
    if (engine.exitRequested()) break;

    std::string line;
    const LineResult result = readLine(std::cin, line, kMaxLineBytes);
    if (result == LineResult::Eof) break;
    if (result == LineResult::TooLong) {
      engine.sendMessage(
          errorResponse(nullptr, "messageTooLarge", "Request line exceeds the 1 MiB limit and was rejected"));
      continue;
    }
    if (isBlank(line)) continue;

    json request;
    try {
      request = json::parse(line);
    } catch (const std::exception& e) {
      engine.sendMessage(errorResponse(nullptr, "parseError", std::string("Invalid JSON: ") + e.what()));
      continue;
    }

    if (!request.is_object()) {
      engine.sendMessage(errorResponse(nullptr, "invalidRequest", "Request must be a JSON object"));
      continue;
    }

    const bool hasId = request.contains("id");
    json id = hasId ? request["id"] : json(nullptr);
    if (hasId && !(id.is_string() || id.is_number_integer() || id.is_number_unsigned() || id.is_null())) {
      engine.sendMessage(errorResponse(nullptr, "invalidRequest", "Request id must be a string, integer or null"));
      continue;
    }
    if (!request.contains("method") || !request["method"].is_string()) {
      engine.sendMessage(
          errorResponse(hasId ? id : json(nullptr), "invalidRequest", "Request must include a string 'method'"));
      continue;
    }

    const json params = request.contains("params") ? request["params"] : json::object();
    json response = engine.handleCommand(request["method"].get<std::string>(), params, hasId ? id : json(nullptr));
    if (hasId) engine.sendMessage(response);
    if (engine.exitRequested()) break;
  }
  return 0;
}

}  // namespace biu
