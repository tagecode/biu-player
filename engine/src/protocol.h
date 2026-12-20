// Newline-delimited JSON-RPC protocol loop over stdio.
#pragma once

namespace biu {

class Engine;

// Serves JSON-RPC requests from stdin until the `shutdown` command, EOF, or a
// fatal read error.  Responses and events are written through Engine's writer
// thread (one compact JSON object per line on stdout).  Returns a process exit
// code (0 for clean shutdown/EOF).
int runStdioServer(Engine& engine);

}  // namespace biu
