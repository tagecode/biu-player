# BiuPlayer 构建指南

本文覆盖 Windows、macOS、Linux 的从零环境准备、开发运行、打包与发布前检查。版本基线：Node.js 24.21.0（`.nvmrc`）、pnpm 11.28.5（`packageManager`）、Electron 44.13.3、CMake 3.20+、C++20、FFmpeg 7.1.1。

> 当前本地已验证路径为 macOS x86_64。Windows 与 Linux 的构建配置已写入仓库，但原生运行验证由发布流水线完成；遇到平台问题时先看 [Troubleshooting.md](Troubleshooting.md)。发布矩阵见 [Mvp.md](Mvp.md) T3-07。

## 1. 通用准备

```bash
git clone <repo-url> biu-player
cd biu-player
corepack enable
corepack prepare pnpm@11.28.5 --activate
pnpm install
```

`pnpm install` 的 `postinstall` 会安装 Electron 二进制；`better-sqlite3` 使用 N-API 预编译二进制，安装阶段不再调用 `node-gyp`，避免被 `tar` 兼容性问题阻断。如果 Electron 下载被缓存或网络中断，可单独重试：

```bash
pnpm run install:electron
```

不要用 Node 22 或 pnpm 10 复用本仓库的 `node_modules`；仓库按 Node 24.21.0 / pnpm 11.28.5 锁定。`node_modules` 目录由 pnpm 的 hoisted 布局管理，`pnpm-workspace.yaml` 中记录了允许执行的构建脚本。

## 2. 引擎与 FFmpeg

音频引擎是独立进程 `biu-audio-engine`，位于 `engine/`。开发构建使用系统 FFmpeg 开发库；发布构建使用仓库提供的静态 FFmpeg 脚本。

### 2.1 开发构建（使用系统 FFmpeg）

需要一个可用的 `pkg-config` 和以下开发库：`libavformat`、`libavcodec`、`libavutil`、`libswresample`。

```bash
pnpm run build:engine        # 输出 engine/build/biu-audio-engine
pnpm run test:engine         # CTest：解码单元 + 协议/输出冒烟
pnpm run dev                 # Electron 开发启动
```

`pnpm run dev` 会调用 `engine/build/biu-audio-engine`。也可以通过环境变量 `BIU_ENGINE_PATH` 指向另一个引擎可执行文件。测试时设置 `BIU_AUDIO_NULL=1` 使用 null 输出，不需要真实声卡；日常运行默认使用 miniaudio 共享输出。

### 2.2 发布构建（最小 LGPL 静态 FFmpeg）

release 包必须把静态 FFmpeg 链接进引擎，不能依赖开发机的 Homebrew / 系统 FFmpeg：

```bash
engine/scripts/build-ffmpeg.sh
export PKG_CONFIG_PATH="$PWD/engine/third_party/ffmpeg/out/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
cmake -S engine -B engine/build-static -DCMAKE_BUILD_TYPE=Release
cmake --build engine/build-static -j
```

脚本会下载 FFmpeg 7.1.1 源码并校验 SHA-256（`733984395e0dbbe5c046abda2dc49a5544e7e0e1e2366bba849222ae9e3a03b1`），以 `--disable-gpl --disable-nonfree --disable-version3`、仅解码器/必要 demuxer 配置构建；没有 `nasm`/`yasm` 时会自动加上 `--disable-x86asm`。产物在 `engine/build-static/`，Electron 打包配置只会从这里取引擎。

FFmpeg 的 LGPL 义务、许可文本与源码获取说明见 [Licenses.md](Licenses.md) 和 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。`engine/build-static` 未入库，每个平台/架构需各自构建。

### 2.3 引擎协议与限制

协议、错误码、设备枚举、事件与退出语义见 [engine/README.md](../engine/README.md)。当前输出固定为共享模式、48kHz、立体声、S16；解码由 FFmpeg 完成，输出由 miniaudio 完成；null 后端仅用于测试/CI，提供两个假设备。真实声卡的独占、位完美、DSD、Gapless 不在 0.1.0 范围内。

## 3. macOS

### 3.1 环境

- Xcode Command Line Tools：`xcode-select --install`
- Homebrew 安装 `cmake pkg-config ffmpeg`（发布静态构建可选装 `nasm`，没有也能以 `--disable-x86asm` 构建）
- Python 3（引擎 smoke 测试使用，macOS 自带或通过 Homebrew 安装）

```bash
brew install cmake pkg-config ffmpeg
pnpm install
pnpm run build:engine
pnpm run test:engine
pnpm run dev
```

### 3.2 打包

```bash
# 先完成 2.2 的静态 FFmpeg 与 engine/build-static
pnpm run build:mac
```

默认会产出 x64 与 arm64 的 dmg（见 `electron-builder.yml` 的 `mac.target`），文件名格式为 `BiuPlayer_<version>_mac_<arch>.dmg`。在 Apple Silicon 上构建 x64 或反之，需要为引擎传入对应架构（例如 `-DCMAKE_OSX_ARCHITECTURES=arm64`），并在目标架构上重新跑引擎测试。

产物未签名/未公证；本机分发前请按 [Troubleshooting.md](Troubleshooting.md) 处理 Gatekeeper 提示。0.1.0 不提供 Apple Developer ID / Windows EV 签名，按 [UserGuide.md](UserGuide.md) 的未签名安装指引操作。

## 4. Windows

Windows 上推荐使用 **MSYS2 UCRT64** 提供 bash、pkg-config、GCC 和 FFmpeg 开发库；应用侧仍用 Windows 的 Node.js 24.21.0 与 pnpm 11.28.5。若使用 MinGW 链接引擎，包内可能需要 MinGW runtime DLL；发布流水线应确认引擎是自包含的，或改用 MSVC + vcpkg。当前仓库的 Windows 打包配置已写入，但本地未验证。

### 4.1 环境

1. 安装 Node.js 24.21.0、pnpm 11.28.5、Git for Windows。
2. 安装 [MSYS2](https://www.msys2.org/)，打开 **MSYS2 UCRT64** 终端：

```bash
pacman -Syu
pacman -S --needed git make tar xz curl \
  mingw-w64-ucrt-x86_64-gcc mingw-w64-ucrt-x86_64-cmake \
  mingw-w64-ucrt-x86_64-pkgconf mingw-w64-ucrt-x86_64-ffmpeg \
  mingw-w64-ucrt-x86_64-python
```

如安装 Visual Studio 2022 Build Tools（含“使用 C++ 的桌面开发”），`better-sqlite3` 等原生依赖在缺少预编译包时有回退编译路径。

### 4.2 构建

在 MSYS2 UCRT64 中，于仓库根目录执行开发/发布引擎构建：

```bash
pnpm install
pnpm run build:engine
pnpm run test:engine
```

发布静态 FFmpeg 可按第 2.2 节在同一个 MSYS2 shell 执行。CMake 如未自动选择生成器，可加 `-G "MSYS Makefiles"`。产物为 `engine/build-static/biu-audio-engine.exe`。

再在 Windows 的 PowerShell / cmd 中构建应用和安装包：

```powershell
pnpm install
pnpm run build:win
```

`electron-builder.yml` 配置了 Windows x64 的 NSIS 安装包与绿色 zip（`BiuPlayer_<version>_win64_setup.exe`、`BiuPlayer_<version>_win64_portable.zip`）。安装器允许选择安装目录、创建桌面/开始菜单快捷方式，并可选择注册音频文件关联和开机启动（卸载时清理）；安装后的目录不含 `portable.flag`，使用系统用户数据目录。绿色 zip 内置 `portable.flag`，解压后数据写入可执行文件旁的 `data/`。

> Windows 引擎的 MinGW runtime 打包尚未在本机验证；若发布流水线发现缺少 `libgcc_s_*.dll` / `libstdc++-6.dll` / `libwinpthread-1.dll`，需在引擎链接参数中加入静态 runtime 参数，或改用 MSVC 工具链，并在打包产物上重新跑 `pnpm run test:engine` 与启动冒烟。

Windows 安装器逻辑位于 `build/installer.nsh`（由 `nsis.include` 引入）。静默安装可使用 `/ASSOCIATE`、`/NOASSOCIATE`、`/AUTOSTART`、`/NOAUTOSTART` 控制文件关联与开机启动项；开机启动项以 `--hidden` 启动到托盘。

## 5. Linux

以 Debian/Ubuntu 为例：

```bash
sudo apt-get update
sudo apt-get install -y build-essential cmake pkg-config python3 \
  libavformat-dev libavcodec-dev libavutil-dev libswresample-dev ffmpeg \
  libasound2 libpulse0 xvfb
# 构建 deb/rpm 时还需要
sudo apt-get install -y dpkg fakeroot rpm libarchive-tools
```

运行时音频由 miniaudio 通过系统库提供，至少需要 ALSA 或 PulseAudio/PipeWire 兼容层之一。开发与测试命令同第 2 节：

```bash
pnpm install
pnpm run build:engine
pnpm run test:engine
pnpm run dev
# 无显示环境跑 E2E
xvfb-run -a pnpm run test:e2e
```

Electron 沙箱在 CI/root 容器内无法启用时，测试命令可附加 `BIU_E2E_NO_SANDBOX=1`；不要把它作为日常分发或普通用户的启动参数。

完成第 2.2 节静态引擎后打包：

```bash
pnpm run build:linux
```

配置的目标为 x64 的 AppImage、deb、rpm，产物名为 `BiuPlayer_<version>_linux_x64.<ext>`。AppImage 在某些发行版需要安装 FUSE 2（如 `libfuse2`；较新 Ubuntu 上为 `libfuse2t64`）；deb/rpm 由发行版包管理器处理依赖。Linux 的 deb/rpm 依赖表与真实桌面会话启动在 T3-07/T3-09 复测。

## 6. 应用构建与打包速查

```bash
pnpm run typecheck           # node / web / test 三套 tsc
pnpm run build               # 类型检查 + electron-vite 生产构建
pnpm run build:unpack        # electron-builder --dir（不生成安装器）
pnpm run build:win           # NSIS + zip（需要 Windows）
pnpm run build:mac           # x64 + arm64 dmg（需要 macOS）
pnpm run build:linux         # AppImage + deb + rpm（需要 Linux）
```

**打包前必须确认** `engine/build-static/biu-audio-engine`（Windows 为 `.exe`）存在；`electron-builder.yml` 的 `extraResources` 只从该目录取引擎。引擎测试和 E2E 默认的 `engine/build/` 不会被安装包收录。`electron-builder.yml` 还会写入 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`licenses/` 和 `app.asar.unpacked/out/main/`（扫描 worker 需要解包）。

## 7. 验证矩阵

```bash
pnpm run check:i18n
pnpm run audit:network
pnpm run audit:deps
pnpm run audit:licenses
pnpm run test:unit
pnpm run test:coverage
pnpm run test:engine
pnpm run test:e2e
```

- `test:e2e` 会启动真实 Electron 窗口；Linux 无显示环境使用 `xvfb-run -a`，容器/root 环境需要 `BIU_E2E_NO_SANDBOX=1`。
- 覆盖率报告输出到 `coverage/`；E2E 失败产物输出到 `test-results/`（trace、截图、error-context）。文件名和场景见 [TestPlan.md](TestPlan.md)。
- 当前 CI 的 `quality` job 会在 Linux 执行上述质量门，并上传覆盖率报告；性能/长稳基准不放进 PR 质量门，按 [Performance.md](Performance.md) 单独运行：

```bash
pnpm run benchmark
pnpm run soak
```

`pnpm run soak` 默认运行 8 小时（可用 `BIU_SOAK_SECONDS` 缩短冒烟）；使用打包后的应用时设置 `BIU_E2E_EXECUTABLE` 指向可执行文件。发布/三平台构建矩阵由 T3-07 的流水线维护。

## 8. 从零环境的最低验收

```bash
git clone <repo-url> biu-player
cd biu-player
corepack prepare pnpm@11.28.5 --activate
pnpm install
pnpm run build:engine
pnpm run test:engine
pnpm run typecheck
pnpm run test:unit
pnpm run build
BIU_AUDIO_NULL=1 pnpm run test:e2e
```

首次 `pnpm dev` 前，确认 `engine/build/biu-audio-engine` 存在；打包前确认已经完成 `engine/scripts/build-ffmpeg.sh` + `engine/build-static`。如某一步出现环境/工具链问题，按 [Troubleshooting.md](Troubleshooting.md) 和 `engine/README.md` 排查。
