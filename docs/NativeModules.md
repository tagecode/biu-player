# 博音音乐播放器 BiuPlayer · 原生模块清单

> 文档版本：v0.3 ｜ 日期：2026-12-20 ｜ 依据：`docs/FeatureList.md`、`docs/Idea.md`
> 说明：本文中的“原生模块”指 **Node-API 原生扩展（.node）** 或 **独立原生侧车进程（sidecar）**；渲染进程不直接加载原生代码。
> 状态：解码、输出、音频引擎形态、引擎实现语言与构建系统四项核心决策已确认，见第 8 节 ADR。

## 1. 结论与边界

BiuPlayer 采用 Electron + React + Vite + TypeScript 技术栈，绝大多数业务功能可用 TypeScript 完成；原生代码集中在三类场景：

1. **音频质量相关**：解码、输出、重采样、DSP、位完美、DSD、独占输出。
2. **平台系统能力**：系统媒体控制、CD 读取等 Electron 未提供跨平台内置 API 的能力。
3. **历史兼容**：32 位 Winamp2 音效插件宿主。

已确认的原生模块边界如下：

- 渲染进程（React）只负责界面与状态展示，通过 `preload` 暴露的白名单 IPC 调用主进程。
- 主进程负责业务编排，启动并监控独立音频引擎进程 `biu-audio-engine`，通过 JSON-RPC 控制播放；平台集成与批处理任务另行拆分。
- 音频解码与输出不得走 Chromium 的 `<audio>` / WebAudio 管线，否则无法保证独占输出、位完美与 DSD。
- 音频引擎以独立 sidecar 进程运行，崩溃不影响主进程与渲染进程；平台/工具类原生模块优先使用 N-API 或独立进程隔离。

## 2. 必须原生实现的功能

### 2.1 音频引擎（最高优先级）

已确认采用独立侧车进程 `biu-audio-engine`，内部集成 FFmpeg/libav 解码与双路径输出。渲染进程只通过主进程 IPC 下发控制命令并接收状态事件；主进程负责启动、监控与崩溃重启引擎。

| 功能编号           | 功能                   | 原生原因                                                                            |
| ------------------ | ---------------------- | ----------------------------------------------------------------------------------- |
| F-AUD-01           | 核心解码引擎           | 已确认采用 FFmpeg/libav 最小化 LGPL 构建作为解复用 + 解码层，覆盖无损格式与稳定解码 |
| F-AUD-02           | 格式探测与容错         | 优先用 libavformat 按文件头识别；扩展名判断不足以覆盖损坏/截断文件                  |
| F-AUD-03           | CUE 分轨               | CUE 文本解析可用 TS，但分轨 seek 和按曲目播放依赖解码器支持                         |
| F-AUD-04           | 音频输出设备           | 对接 WASAPI、CoreAudio、ALSA、PulseAudio、PipeWire 与热插拔                         |
| F-AUD-05           | 独占 / 共享模式        | 独占模式需要平台音频 API，并处理被占用时的回退                                      |
| F-AUD-06           | 位完美输出             | 必须绕过 Chromium 媒体管线，禁止重采样与软件音量                                    |
| F-AUD-07           | DSD 输出               | DoP 与 native DSD 需要原生解码与输出支持                                            |
| F-AUD-08           | 采样率自动切换         | 需要直接控制音频设备采样率                                                          |
| F-AUD-09           | 无缝播放（Gapless）    | 需要原生解码器与输出流保持连续，不能依赖 `<audio>` 换曲                             |
| F-AUD-10           | 交叉淡化               | 需要在音频混音或 DSP 层实现                                                         |
| F-AUD-12、F-AUD-13 | 变速不变调、变调不变速 | 需要时间伸缩/变调库（如 SoundTouch、rubberband，或 WASM 方案）                      |
| F-AUD-14           | 淡入淡出               | 建议在原生音频管线实现，避免爆音与 UI 线程抖动                                      |
| F-AUD-15           | ReplayGain             | 音量分析可由 FFmpeg/ebur128 完成，增益应用需在原生输出链路                          |
| F-AUD-18           | 声道处理               | 左右平衡、单声道下混、声道映射属于音频 DSP                                          |
| F-AUD-21           | 网络流播放             | 网络读取可用 Node/Electron，但解码仍走原生音频管线                                  |
| F-AUD-22           | 扩展格式解码           | 由 FFmpeg/libav 最小构建覆盖；确有缺口时再补专用解码库                              |

说明：

- **F-AUD-11 基础播放控制**：交互逻辑在 TS，但真正的 play/pause/stop/seek/volume/mute 必须桥接到原生音频引擎。
- **F-AUD-16 播放模式、F-AUD-17 断点续播、F-AUD-19 文件信息、F-AUD-20 错误跳过**：控制与状态逻辑可在 TS；其中 F-AUD-19 的输出格式信息需从原生音频层获取。

### 2.2 音效与 DSP

逐帧音频处理放在 JS 层延迟和性能不可接受，应在原生音频链路中实现，或使用 WASM 作为备选：

| 功能编号 | 功能              | 说明                                         |
| -------- | ----------------- | -------------------------------------------- |
| F-DSP-01 | 10 段均衡器       | 实时滤波与增益处理                           |
| F-DSP-02 | EQ 预设           | 预设配置可 TS，应用需原生 DSP                |
| F-DSP-03 | 环绕 / 立体声扩展 | 原生立体声处理                               |
| F-DSP-04 | 重低音增强        | 原生滤波/混音                                |
| F-DSP-05 | 限幅 / 防削波     | 原生输出保护                                 |
| F-DSP-06 | Crossfeed         | 原生 DSP                                     |
| F-DSP-07 | DSP 链            | 链配置与排序可 TS，实际处理节点需原生或 WASM |
| F-DSP-08 | 电平表            | 峰值/RMS 在原生侧计算，TS 只展示             |
| F-DSP-09 | 重采样质量        | libsoxr、libsamplerate、FFmpeg swresample 等 |

**F-DSP-10 音效持久化** 仅为配置读写，纯 TS 实现。

### 2.3 平台系统集成

| 功能编号 | 功能         | 原生原因                                                                                                |
| -------- | ------------ | ------------------------------------------------------------------------------------------------------- |
| F-SYS-04 | 系统媒体控制 | Windows SMTC、macOS Now Playing、Linux MPRIS，Electron 无跨平台内置能力，需要原生模块或平台 helper 进程 |
| F-SYS-05 | 媒体键       | 可先用 Electron `globalShortcut`；若平台兼容性不足，再补原生实现                                        |
| F-SYS-01 | 文件关联     | 安装版可交给 electron-builder 处理；运行时“设为默认程序”在 Windows 上通常需注册表/系统 API；绿色版可选  |

其余系统集成项不需要原生模块：

- F-SYS-02 单实例：`app.requestSingleInstanceLock`
- F-SYS-03 命令行参数：Node/TS
- F-SYS-06 睡眠定时：Node/TS + 系统命令
- F-SYS-07 系统通知：Electron `Notification`
- F-SYS-08 防休眠：Electron `powerSaveBlocker`
- F-SYS-09 开机自启：Electron `setLoginItemSettings` 或 `.desktop` 文件
- F-SYS-10 便携模式：路径判断
- F-SYS-11 任务栏/Dock：Electron `setProgressBar`、`setThumbarButtons`、Dock API

### 2.4 插件与兼容能力

| 功能编号           | 功能                   | 原生原因                                                                                                                                  |
| ------------------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| F-PLG-10           | Winamp2 音效插件兼容   | 必须编写独立 32 位宿主进程 `biu-winamp-host.exe`（i686），通过共享内存或命名管道与 Electron 主进程通信；仅 Windows x64 支持，ARM64 实验性 |
| F-PLG-02、F-PLG-03 | 插件类型、运行时与隔离 | 解码、输出、DSP 类插件若允许原生扩展，需要原生插件 SDK 与桥接；若仅支持 JS/WASM，则可用沙箱引擎，不强制自写原生                           |
| F-PLG-08           | 插件安全               | 沙箱、权限检查主要在 JS/进程隔离层；原生插件需要额外的权限边界                                                                            |

### 2.5 音频工具

| 功能编号  | 功能     | 原生原因                                                                                           |
| --------- | -------- | -------------------------------------------------------------------------------------------------- |
| F-TOOL-01 | 格式转换 | 转码、码率/采样率调整需 FFmpeg 或原生编码库                                                        |
| F-TOOL-02 | CD 抓轨  | 需要平台 CD 访问能力（Windows IMAPI/WMI、macOS DiskArbitration、Linux libcdio/cdparanoia）及抓轨库 |
| F-TOOL-03 | 音量扫描 | 依赖原生解码与响度分析（FFmpeg ebur128 等）                                                        |
| F-TOOL-05 | 文件校验 | 依赖完整解码与格式探测                                                                             |

**F-TOOL-04 文件整理** 为纯 TS；其预览、冲突策略与执行逻辑不依赖原生模块。

## 3. 可使用现成原生依赖、无需自写的功能

| 功能编号           | 功能           | 建议方案                                                     | 备注                                            |
| ------------------ | -------------- | ------------------------------------------------------------ | ----------------------------------------------- |
| F-LIB-11           | SQLite 数据库  | `better-sqlite3`                                             | 原生预编译模块，主进程使用，WAL 模式            |
| F-TAG-01、F-TAG-02 | 标签读取与写入 | 读取用 `music-metadata`；写入用 taglib 原生绑定或 FFmpeg     | 写入需临时文件 + 原子替换，保证断电不损坏原文件 |
| F-LIB-05           | 专辑封面缩略图 | Electron `nativeImage` 通常够用；大批量缩略图可用 `sharp`    | 非必需自写原生                                  |
| F-UI-11            | 可视化频谱     | 原生音频层输出频谱，或 JS/WASM 自算 FFT                      | 非必需自写原生，取决于性能目标                  |
| F-AUD-19           | 音频信息面板   | 文件标签信息用 TS 读取；输出格式/位深/采样率从原生音频层获取 | 相关逻辑分别在 TS 与原生侧                      |

## 4. 不需要原生模块的功能

以下功能可完全用 TypeScript + Electron 内置 API 完成：

- **播放列表**：F-PL-01 ~ F-PL-14 全部
- **歌词**：F-LRC-01 ~ F-LRC-12 全部（LRC 解析为纯 TS）
- **媒体库**：扫描、分类视图、搜索、去重、统计、缺失文件处理、库重建、数据库迁移逻辑；仅数据库引擎使用现成原生依赖
- **元数据**：编码检测、文件名与标签互转、批量编辑流程、封面管理流程、在线补全
- **界面与皮肤**：布局、皮肤引擎、宋式美学主题、迷你模式、托盘、全局快捷键、拖放、高 DPI、主题跟随、键盘焦点
- **设置、数据、国际化、网络增强**：全部纯 TS
- **系统集成**：除 F-SYS-01/04/05 外的其余项
- **质量与工程**：日志、崩溃捕获、测试、性能基准等；Electron `crashReporter` 提供本地转储
- **构建与分发**：CI、electron-builder 打包、NSIS/dmg/AppImage/deb/rpm、winget/Chocolatey/Scoop 清单，不需要运行时原生模块

## 5. 已确认的原生模块拆分

### 5.1 `biu-audio-engine`（独立音频引擎进程）

- 形态：独立原生 sidecar 可执行进程，由 Electron 主进程 `spawn` 并监控；不作为 N-API addon 加载进主进程或渲染进程。
- 实现：C++ + CMake，跨平台构建；FFmpeg/libav 通过 C API 链接，输出后端按平台直接调用系统音频 API 或可选封装库。
- 职责：解码（FFmpeg/libav）、重采样、DSP、ReplayGain、设备枚举、输出、实时传输状态；独占“解码 → DSP → 输出”全链路。
- 对外协议：通过 stdio 上的 JSON-RPC 或本地 socket（Windows Named Pipe / Unix Domain Socket）通信。
  - 命令：`open(path | stream)`、`play()`、`pause()`、`stop()`、`seek(ms)`、`setVolume()`、`setMute()`、`enumerateDevices()`、`selectDevice(id)`、`setOutputMode()`、`setDspChain(params)`、`setPlaybackRate(rate)`、`setPitch(semitones)`、`setGapless(bool)`
  - 事件：`stateChanged`、`position`、`ended`、`error`、`deviceChanged`、`outputFormatChanged`
  - 引擎不通过 IPC 传输整段 PCM；可视化由引擎侧计算 FFT 摘要后上报。
- 状态归属：主进程拥有数据库、播放列表、配置、窗口状态；引擎拥有实时传输状态；主进程提前把接下来 N 首推给引擎，用于 Gapless 预解码。
- 崩溃恢复：引擎退出或崩溃时主进程记录日志、重启引擎并从快照恢复位置，必要时禁用问题插件/解码路径。
- 批量任务：媒体库扫描、格式转换、音量分析、文件校验不放入实时播放引擎，使用独立 worker/utility 进程。

### 5.2 音频输出双路径

- 统一 `AudioOutput` 抽象接口：`enumerateDevices()`、`selectDevice()`、`open(format, sampleRate, channels, exclusive)`、`write(frames)`、`pause()`、`resume()`、`flush()`、`close()`、`onHotplug`、`onError`。
- **MVP 共享模式**：优先评估 miniaudio 落地设备枚举与基本输出；若其独占/热插拔能力不满足要求，直接实现平台后端，不把架构绑定到 miniaudio。
- **P1 位完美/独占路径**：
  - Windows：WASAPI 独占模式（事件驱动），16/24/32 bit PCM；DSD 优先 DoP，native DSD 作为设备相关实验能力，ASIO 列为 P2 可选。
  - macOS：CoreAudio + Hog Mode（`kAudioDevicePropertyHogMode`），匹配设备采样率；DSD 优先 DoP。
  - Linux：位完美路径走 ALSA 硬件设备（`hw:`，绕过 dmix）；系统默认路径走 PipeWire/PulseAudio。
- 位完美链路规则：解码保持源格式 → 关闭重采样 → 关闭 DSP → 关闭软件音量 → 独占输出；开启 EQ、Crossfeed、变速变调、重采样或软件音量后不得宣称位完美。
- 设置页显示实际输出链路，例如：`24bit/96kHz FLAC → 24bit/96kHz WASAPI Exclusive`。

### 5.3 `biu-platform-native` 或平台 helper

- Windows：SMTC、注册表/文件关联、必要时的媒体键。
- macOS：Now Playing、文件关联、必要时的媒体键。
- Linux：MPRIS（D-Bus）、必要时的桌面集成。
- 可采用 Node-API 模块，或各平台独立 helper 进程，按平台成熟度选择。

### 5.4 `biu-winamp-host.exe`

- 形态：独立 32 位（i686）可执行进程。
- 职责：加载用户提供的 Winamp2 DSP DLL，按用户顺序链式处理音频，支持逐个插件配置与旁路。
- 通信：共享内存或命名管道与音频引擎/主进程通信；宿主崩溃不影响播放，问题插件被禁用。
- 范围：仅 Windows x64，ARM64 实验性。

### 5.5 FFmpeg / libav（已确认）

- 用途：解复用、解码（含扩展格式）；同一最小构建可复用于格式转换、音量扫描、文件校验等批处理 worker。
- 构建：最小化 LGPL 构建，仅启用所需 demuxer/decoder/parser/protocol；不启用 `--enable-gpl`、`--enable-nonfree` 与无关组件。
- 集成：编入 `biu-audio-engine`（或共享库随引擎分发）；动态链接 LGPL 构建产物。
- 合规：随包附第三方许可声明与源码获取方式；在关于页列明许可证。

## 6. 技术约束与验收要求

| 约束         | 要求                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------- |
| 进程隔离     | 渲染进程不加载原生模块；音频引擎独立进程；仅 preload 白名单 IPC；引擎与主进程通过 JSON-RPC 通信 |
| 引擎生命周期 | 主进程负责 spawn、健康检测、退出清理与崩溃重启；重启后可恢复播放状态                            |
| ABI 兼容     | 引擎 sidecar 不依赖 Electron ABI；平台/工具类 N-API 模块使用稳定 N-API + prebuild 矩阵          |
| 崩溃隔离     | 引擎或插件宿主崩溃时主进程可感知并恢复/禁用，不丢失播放统计                                     |
| 性能         | 实时音频不阻塞 UI 线程；播放时 CPU 占用满足 NFR；跨进程不搬运整段 PCM                           |
| 位完美       | 输出链路可旁路重采样、DSP 与软件音量；DSD 不可用时回退 PCM 并明确提示                           |
| 安全         | 原生模块输入做边界检查；文件路径处理防穿越；引擎/侧车最小权限；依赖审计                         |
| 许可合规     | FFmpeg（LGPL 动态链接）、TagLib、SQLite 等第三方许可证在关于页与文档列明                        |
| 构建         | CI 覆盖 Windows x64、macOS x64/arm64、Linux x64 的引擎与原生依赖编译、打包                      |

## 7. 优先级建议

### P0（MVP 前必须打通）

- `biu-audio-engine`：C++/CMake 工程骨架 + FFmpeg/libav 最小构建，完成 F-AUD-01 解码、F-AUD-04 音频输出（MVP 共享模式）、F-AUD-11 播放控制桥接、F-AUD-02 格式探测、F-AUD-20 错误处理。
- 引擎 sidecar 的启动、JSON-RPC、状态事件、崩溃重启与三平台打包（对应里程碑 M0）。
- `better-sqlite3`：F-LIB-11 数据库。
- Electron 安全基线：F-QA-10。

### P1（1.0）

- 独占/位完美输出、DSD、采样率自动切换、Gapless、音频输出平台后端：F-AUD-05 ~ F-AUD-09。
- 均衡器与 DSP：F-DSP-01 ~ F-DSP-10。
- 系统媒体控制：F-SYS-04 / F-SYS-05。
- 标签写入（TagLib/FFmpeg）：F-TAG-02。
- Winamp2 宿主：F-PLG-10。
- 格式转换、CD 抓轨、音量扫描、文件校验：F-TOOL-01/02/03/05。

### P2（增强）

- 变速变调、Crossfeed、高级重采样、可视化加速、ASIO、native DSD、插件原生 SDK 扩展能力。

## 8. 已确认的技术决策（ADR）

### ADR-001 解码方案：FFmpeg/libav

- 状态：已采纳（2026-12-20）
- 决策：使用 FFmpeg/libav 最小化 LGPL 构建作为统一解复用 + 解码层，封装在 `Decoder` 抽象之后；动态链接并随包附许可声明与源码获取方式；不启用 GPL/nonfree 组件。
- 备选：miniaudio、dr_libs 仅适合轻量/有限格式，不作为主解码层；Symphonia、libmpv、libvlc、BASS 不作为默认方案。
- 影响：
  - 解码格式覆盖与维护风险最低，满足 F-AUD-01/02/22。
  - 需要建立最小化构建、第三方许可清单与升级流程。
  - CUE 解析、标签读写、数据库不与解码器耦合：CUE 用 TS，标签写入用 TagLib/FFmpeg，数据库用 better-sqlite3。
  - Gapless 按 FFmpeg 的 `skip_samples` 等 side data 处理编码器延迟/尾部填充，切歌时保持输出设备与解码管线连续。

### ADR-002 音频输出：统一抽象 + 双路径

- 状态：已采纳（2026-12-20）
- 决策：引擎内部定义 `AudioOutput` 抽象；MVP 共享模式优先评估 miniaudio；P1 位完美/独占输出按平台实现 WASAPI 独占、CoreAudio Hog Mode、ALSA 硬件直通；系统默认输出保留 PipeWire/PulseAudio。
- 约束：
  - 不使用 Chromium `<audio>`/WebAudio 或 FFmpeg `libavdevice` 作为实时输出。
  - 位完美模式必须旁路重采样、DSP 与软件音量，并在 UI 显示实际链路。
  - DSD 优先 DoP，native DSD 为设备相关实验能力；采样率切换在曲目边界处理。
  - miniaudio 若不满足独占或热插拔要求，直接替换为平台后端，接口不变。
- 影响：MVP 可快速落地基本播放，P1 不返工引擎协议；平台后端工作量集中在 P1。

### ADR-003 音频引擎形态：独立 sidecar 进程

- 状态：已采纳（2026-12-20）
- 决策：音频引擎作为独立可执行进程 `biu-audio-engine`，独占“解码 → DSP → 输出”全链路；主进程通过 JSON-RPC（stdio 或本地 socket）控制并监听事件。
- 约束：
  - 引擎不在主进程或渲染进程中加载；若后续需要 N-API 模块，只允许放入 Electron `utilityProcess`。
  - 渲染进程不接收整段 PCM；可视化只传 FFT 摘要等轻量数据。
  - 主进程拥有数据库、队列、配置；引擎拥有实时传输状态；主进程预先推送后续曲目用于 Gapless。
  - 引擎崩溃由主进程重启并恢复；批处理任务使用独立 worker，不挤占实时链路。
- 影响：
  - 不受 Electron/Node ABI 约束；采用 C++ + CMake 后可直接链接 FFmpeg C API，独立构建与测试。
  - 需要处理 sidecar 的启动、健康检查、退出清理、日志与打包。
  - 未签名分发下，Windows/macOS 对外部可执行文件的校验与杀软误报需纳入发布验证。

### ADR-004 引擎实现语言与构建系统：C++ + CMake

- 状态：已采纳（2026-12-20）
- 决策：`biu-audio-engine` 使用 C++ 实现，CMake 作为跨平台构建系统；FFmpeg/libav 通过 C API 链接，各平台输出后端由 CMake 选择编译；主进程通过 JSON-RPC 与引擎通信，不受 C++ 实现细节影响。
- 约束：
  - 引擎代码与 Electron/Node ABI 解耦，独立构建、测试与打包。
  - CMake 统一管理 Windows/macOS/Linux 的编译选项、FFmpeg 依赖与可执行文件产出。
  - PCM/DSP/重采样接口留在引擎内部，不向渲染进程暴露原生类型。
  - 具体 C++ 标准（建议 C++20）与 CMake 最低版本在 M0 构建验证后锁定，不影响已确认的架构。
- 影响：与 FFmpeg C API 集成直接，音频实时控制方便；需自行管理跨平台构建与内存安全，工程上启用编译器警告、sanitizer 与单元测试。Rust/Cargo 不再作为默认路线。

## 9. 后续待确认事项

1. 插件运行时：是否允许第三方原生插件，还是仅 JS/WASM？（M2 前确定）
2. 平台系统集成实现方式：原生模块还是平台 helper 进程？（M2 前确定）
