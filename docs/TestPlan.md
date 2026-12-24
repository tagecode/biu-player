# BiuPlayer 测试计划（MVP）

本文档记录 `0.1.0` 测试分层、E2E 场景矩阵、固定夹具、失败产物与复现方式。任务卡见 [Mvp.md](Mvp.md) 的 T3-01、T3-02；完整需求见 [Prd.md](Prd.md)，安全审计结论见 [SecurityAudit.md](SecurityAudit.md)。

## 1. 测试分层与当前基线

| 层级                | 工具                  | 命令                                              | 当前覆盖重点                                                                                                                                              |
| ------------------- | --------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 引擎单元/冒烟       | CTest / Python e2e    | `pnpm test:engine`                                | 解码单元、协议、null 输出、列设备/切设备、损坏文件处理、退出与恢复                                                                                        |
| 主进程/共享逻辑单元 | Vitest                | `pnpm test:unit`                                  | 配置归一化、路径边界、目录解析、SQLite 迁移/隔离、曲库/播放列表/队列仓储、播放状态机、引擎客户端、LRC 解析、编码识别、IPC 校验、网络守卫、许可证/网络审计 |
| 覆盖率门槛          | Vitest + V8 coverage  | `pnpm test:coverage`                              | 核心逻辑整体阈值 60；关键模块行覆盖 80（`vitest.config.mts`）                                                                                             |
| 桌面 E2E            | Playwright + Electron | `pnpm test:e2e`                                   | 真实 Electron 窗口、IPC、SQLite、引擎子进程、无头音频（null 后端）、虚拟滚动与本地文件                                                                    |
| 性能基准            | Playwright + Electron | `pnpm run benchmark`                              | 打包产物启动、空闲/播放内存、搜索、十万曲库滚动、播放 CPU、一万文件扫描；可选十万文件扫描（`BIU_SCAN_FILES`）；原始 JSON 写入 `docs/benchmarks/`          |
| 长稳测试            | Playwright + Electron | `pnpm run soak`                                   | 20,000 曲库 + 30 秒 WAV、单曲循环；默认 8 小时、60 秒采样；输出 `docs/benchmarks/soak-<platform>-<arch>.jsonl`（采样）与结束后 `.json`（汇总）            |
| 本机独占自动化      | Playwright + Electron | `pnpm run test:local` / `pnpm run test:local:dmg` | 真实 CoreAudio 非默认设备切换与重启恢复、原生窗口置顶/透明度/尺寸恢复、macOS DMG 校验/挂载/启动；不进入 CI                                                |

最近一次本地基线（macOS，2026-12-24）：

- Vitest：28 个文件、147 项通过；核心逻辑整体 86.59% statements / 88.08% lines。
- 引擎：`engine/build` 下 CTest 2/2 通过。
- E2E：33 项通过，含核心路径、安全、文件拖放和 1 万条播放列表回归。
- 本机独占自动化：真实 CoreAudio 非默认输出设备切换与重启恢复、原生窗口置顶/透明度/尺寸状态、DMG 校验/挂载/启动各 1 项通过（`pnpm run test:local` / `pnpm run test:local:dmg`，macOS x64）。

Windows 10 x64 基线（2026-12-24，含本轮收口修复；本地手工基线，图标资产测试由 windows-unit CI 覆盖）：

- Vitest（`windows-unit` CI）：28 个文件（27 通过、1 跳过）、147 项（143 通过、4 跳过）。
- 引擎：`engine/build` 下 CTest 2/2 通过。
- 开发构建 E2E：33 项通过。
- 打包产物 E2E：`BIU_E2E_EXECUTABLE=dist/win-unpacked/biu-player.exe` 下 33 项通过；静态引擎为 FFmpeg 7.1.1，无额外 FFmpeg DLL。
- 打包冒烟：损坏 `library.db` 会隔离为 `library.db.corrupt-*` 并以新库启动；中文路径 `夜曲.wav` 可扫描并进入 `playing`。
- Windows 安装器验证：GitHub Actions `windows-installer` 对 NSIS 安装/升级/卸载、文件关联、开机启动、portable zip 与 `--hidden` 启动执行 178 项检查，run `51513134462` 通过（最终 tag 代码 `903739f`）。
- 性能基准：macOS x64 打包产物基线通过，数值见 [Performance.md](Performance.md)；8 小时长稳已通过（480 样本、28,800 秒、结束仍 `playing`、内存无增长，见 Performance.md §5）；三平台复测与真实声卡人工 RC 见 T3-04/T3-07 记录。
- 十万文件扫描（F-LIB-02）：开发构建下 100,000 文件全部入库、耗时 33.19s、errors=0，暂停 302ms，最大 rAF 间隔 87.9ms；原始数据见 [scan-100000-darwin-x64.json](benchmarks/scan-100000-darwin-x64.json)、说明见 [Performance.md](Performance.md)。
- 证据边界：当前性能与 8 小时长稳仅有 macOS x64（null 音频后端）数据；M0 出口要求的“三平台各播放一首无损”、Mvp §6.3 的 NFR-01 三平台 10 次中位数、Windows/Linux/Apple Silicon 指标与真实声卡路径均未归档，仍需 T3-09 人工 RC 补齐。仓库中没有独立 M0 出口报告。

> 数字随测试补充会变化；以 CI 和本地命令输出为准。

## 2. 环境与固定夹具

E2E 启动方式见 [helpers.ts](../tests/e2e/helpers.ts)：

- 每个场景创建独立临时 `BIU_USER_DATA_DIR`，不读写开发机上的真实曲库。
- 每个场景使用独立临时音乐目录，退出后删除；不依赖网络或仓库中的二进制音频文件。
- 音频夹具由 `writeSineWav()` 生成确定性的 440Hz 正弦 WAV；错误文件由固定字节生成（如无效 M4A 文件头）。
- LRC 夹具在测试内写出 UTF-8 文本；十万曲库夹具由 `seedLibrary()` 直接向测试库写入 100,000 行，保证规模测试可重复。
- 默认设置 `BIU_AUDIO_NULL=1`，走引擎 null 输出，使播放、暂停、seek、切歌、队列和歌词测试不依赖真实声卡。
- CI/Linux 下通过 `BIU_E2E_NO_SANDBOX=1` 启动无头 Electron，并由 `xvfb-run -a` 提供显示。

### 本机独占自动化

`tests/local/` 使用独立的 `playwright.local.config.ts`，不进入 CI；它们需要真实桌面会话，部分场景还依赖本机声卡或当前架构的 DMG。

| 命令                      | 测试文件                                                 | 前置与覆盖                                                                                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm run test:local`     | `tests/local/core-audio.spec.ts`、`window-state.spec.ts` | 先构建引擎与 Electron；macOS 上关闭 null 后端，选一个非默认 CoreAudio 设备播放 WAV 并验证重启后仍选中；验证 `alwaysOnTop`、透明度、原生窗口 bounds 持久化。没有非默认输出设备时 CoreAudio 用例跳过；Linux 跳过透明度相关用例。 |
| `pnpm run test:local:dmg` | `tests/local/macos-dmg.spec.ts`                          | 先执行 `build:mac`；对 `dist/BiuPlayer_<version>_mac_<arch>.dmg` 做 `hdiutil verify`，挂载为只读卷、从卷内 `.app` 启动并确认 `app-shell` 和版本，最后卸载。可通过 `BIU_DMG_PATH` 指定已下载的 release DMG。                    |

真实声卡热插拔、多显示器/系统缩放、Gatekeeper 首次打开弹窗、Windows 与 Linux 实机测试仍属于人工 RC，不由本目录替代。

## 3. 核心 E2E 场景矩阵

| 场景                                                                  | 主要文件                                                           | 固定夹具/断言                                                                                                                                                      |
| --------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 核心路径：导入目录、扫描、损坏文件跳过、播放/暂停/seek/切歌、主题切换 | `core-smoke.spec.ts`                                               | 两个 3s WAV + 无效 M4A；验证 `tracksFound=2, errors=1`、曲目顺序、播放/暂停/seek 状态、`player-next` 切歌、`data-theme=dark`                                       |
| 目录导入、扫描、播放/暂停                                             | `library-playback.spec.ts`                                         | 1.5s WAV；验证空库提示、扫描结果、播放状态与播放/暂停按钮 aria-label                                                                                               |
| 增量扫描与缺失标记                                                    | `library-scan.spec.ts`                                             | 修改文件大小、新增文件、删除文件；验证增量计数、`missing` 标记                                                                                                     |
| 扫描暂停/恢复/取消                                                    | `library-scan-controls.spec.ts`                                    | 大量 WAV；验证 phase、active、进度与最终数量一致                                                                                                                   |
| 十万曲库虚拟滚动                                                      | `library-virtualization.spec.ts`                                   | `seedLibrary(100000)`；验证只渲染可见行、跳到底部、搜索与排序                                                                                                      |
| 歌词读取、逐行 seek、滚动、无歌词状态                                 | `lyrics.spec.ts`                                                   | LRC 文本、WAV；验证编码、行高亮、点击 seek、视口内滚动、错误态                                                                                                     |
| 队列/模式/持久化                                                      | `queue.spec.ts`、`playback-modes.spec.ts`                          | 多首 WAV + 下一首/插播操作；验证顺序、循环、单曲循环、随机、重启恢复                                                                                               |
| 播放失败自动跳过与恢复                                                | `playback-resilience.spec.ts`                                      | 扫描后再写坏文件；验证错误事件、自动跳到可播放曲目、引擎恢复                                                                                                       |
| 播放列表管理/排序/上下文加入                                          | `playlists.spec.ts`、`playlist-context.spec.ts`                    | 多首 WAV；验证创建/重命名/删除/持久化、排序后的播放顺序、拖拽排序、删除与撤销、右键加入                                                                            |
| 主题、语言、布局与重启保持                                            | `app.spec.ts`、`i18n.spec.ts`                                      | 固定 UI 操作；验证 DOM 属性、重启后的状态与界面文本                                                                                                                |
| 设置中心、重置、设备与诊断                                            | `settings.spec.ts`、`audio-devices.spec.ts`、`diagnostics.spec.ts` | 设置导航、主题/重置/默认值、空输出设备切换、诊断包导出与崩溃提示                                                                                                   |
| 单实例/外部文件打开                                                   | `open-files.spec.ts`                                               | 启动第二个 Electron 进程并转发 `--play` / `--enqueue`                                                                                                              |
| 托盘、关闭到托盘                                                      | `tray.spec.ts`                                                     | 通过 UI 切换 close-to-tray；验证窗口关闭后进程仍存活                                                                                                               |
| 网络离线与安全                                                        | `network-security.spec.ts`                                         | 渲染层 fetch 外网被拒绝；权限拒绝、CSP 拦截 inline script、危险 popup/导航被阻断                                                                                   |
| 性能预算                                                              | `performance.spec.ts`                                              | 100,000 曲库 + 播放中滚动采样；记录引擎/Electron CPU、内存、帧间隔与 long task（阈值见测试与 [Performance.md](Performance.md)）                                    |
| 性能与长稳基准（独立配置）                                            | `tests/benchmark/benchmark.spec.ts`、`soak.spec.ts`                | 打包产物启动/内存/CPU/搜索/滚动/扫描采样；`BIU_SCAN_FILES` 可选 10 万文件扫描；8 小时循环播放与内存增长检查；原始数据与复现命令见 [Performance.md](Performance.md) |
| 文件拖放、拖放高亮与落下播放                                          | `file-drop.spec.ts`                                                | 通过 CDP 发送真实文件路径；验证拖入高亮出现/消失，drop 后进入播放                                                                                                  |
| 1 万条播放列表虚拟化、搜索与手动拖拽                                  | `playlist-scale.spec.ts`                                           | `seedPlaylist(10000)`；验证只渲染可见行、滚动到底、搜索命中与手动排序拖拽                                                                                          |

### 失败产物与 trace

`playwright.config.ts` 固定：

- `trace: retain-on-failure`
- `screenshot: only-on-failure`
- `video: off`
- `workers: 1`；CI 开启 1 次重试。

失败时 Playwright 在 `test-results/` 中保存截图、trace 与 `error-context.md`；CI 的失败步骤会上传 `playwright-test-results` artifact。需要主动采集 trace 时运行：

```bash
pnpm exec playwright test tests/e2e/core-smoke.spec.ts --trace on
pnpm exec playwright show-trace test-results/<场景目录>/trace.zip
```

## 4. CI 与质量门

`.github/workflows/ci.yml` 的 `quality` job 在 Linux 上：

1. 安装依赖与 Xvfb/Playwright Chromium 运行库。
2. 使用系统 FFmpeg 构建 C++ 引擎并执行 `ctest`。
3. 运行 `engine/scripts/build-ffmpeg.sh` 构建最小静态 FFmpeg，再构建 `engine/build-static`，供打包使用。
4. 运行 Prettier 检查、ESLint、i18n 源扫描、网络审计、依赖审计、许可证审计、TypeScript 类型检查。
5. 运行 `pnpm test:coverage`，始终上传 `coverage-report`。
6. 运行 `pnpm build`、`electron-builder --dir --linux` 和 `xvfb-run -a pnpm exec playwright test`。
7. 构建失败或 E2E 失败时，Playwright 的 `test-results/` 作为 artifact 上传。

同一工作流的 `windows-unit` job 在 `windows-latest` 上运行 `pnpm run test:unit`，用来拦住 Linux 上看不到的 Windows 文件锁/路径问题（例如损坏库隔离时必须先关闭 SQLite 句柄）。

性能基准/长稳测试不加入 PR 质量门，以免耗时与硬件波动阻塞合并；由 T3-04 归档、发布前按 [Performance.md](Performance.md) 复测。

### 平台打包验证

- `.github/workflows/windows-installer.yml` 在 `windows-latest` 上打包 stub 引擎应用并运行 `scripts/validate-windows-installer.ps1`，覆盖静默安装/升级/卸载、文件关联、开机启动、便携模式不写注册表与 `--hidden` 启动；日志报告作为 artifact 上传。
- `.github/workflows/linux-package-smoke.yml` 为手动工作流：下载指定 `release.yml` dry-run 的 `biuplayer-linux-x64` artifact 后，在 Ubuntu 20.04/22.04/24.04、Debian 11 容器中安装并启动 deb，在 Fedora 40 中安装并启动 rpm，并在 Ubuntu 22.04 中运行 AppImage（解包模式）。Debian 11 已 EOL，脚本在 bullseye 容器中改用 `archive.debian.org` 归档源；AppImage 以 Electron 进程存活判断，避免解包包装器 PID 退出造成误判。
- `.github/workflows/release.yml` 的 `workflow_dispatch` 用于构建三平台 dry-run（release job 在非 tag 时跳过）；推送 `v*` tag 时额外生成校验和、attestation 与 draft Release。
- macOS 打包与启动、真实音频设备、显示与缩放、Windows 10 实机、三平台 RC 人工清单见 T3-09 与 `docs/Acceptance-0.1.0.md`；其余 CI 覆盖见 `docs/SecurityAudit.md`。

### 分支保护

`main` 已启用分支保护（2026-12-21 通过 GitHub API 核对）：

- 必需状态检查：`quality`（对应 `.github/workflows/ci.yml` 的 `quality` job）。`windows-unit` 已加入同一工作流；若要把它变成合并阻断项，需由仓库管理员把它加进必需检查。
- 合并前必需检查必须为绿色（strict）；只允许通过 Pull Request 合并，当前要求 0 个审批、review conversation 必须解决、新提交后驳回旧审批。
- 禁止直接 push、force push 与删除受保护分支；`enforce_admins=true`，管理员同样受必需检查约束。
- 仓库文件只能声明工作流，无法自动写入 GitHub 的分支保护设置；当前配置由管理员通过 GitHub API 设置。工作流名称或 job 名变化时必须同步更新必需检查。

本地等价检查可通过以下命令串行执行（不替代实际 PR/CI 运行）：

```bash
pnpm run format:check
pnpm run lint
pnpm run check:i18n
pnpm run audit:network
pnpm run audit:licenses
pnpm run audit:deps
pnpm run typecheck
pnpm test:coverage
pnpm run build
pnpm run test:engine
pnpm exec electron-builder --dir --linux
pnpm exec playwright test
```

## 维护计划

- 每次依赖升级后运行 `pnpm run audit:deps`、`pnpm run audit:licenses` 与 `pnpm run audit:network`，并把新增/变更声明同步到 [Licenses.md](Licenses.md) 与 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。
- 新增或变更组件/核心模块时同步补充单元测试；覆盖门槛见 `vitest.config.mts`，关键模块行覆盖率不得低于 80%，整体不得低于 60%。
- 每季度复跑 `benchmark` 与短时 soak；发布前按 [Performance.md](Performance.md) 复测并归档原始数据。
- 分支保护与 CI 必需检查属于 GitHub 仓库设置，仓库管理员在调整工作流名称时需同步更新。

## 5. 复现命令

```bash
pnpm install
pnpm build:engine
pnpm run test:engine
pnpm test:unit
pnpm test:coverage
pnpm run build
pnpm test:e2e
pnpm run test:local
pnpm run test:local:dmg
```

单场景复现：

```bash
pnpm exec playwright test tests/e2e/core-smoke.spec.ts
pnpm exec playwright test tests/e2e/core-smoke.spec.ts --repeat-each 3
```

## 6. 已知不在自动化范围

- 真实声卡的 CoreAudio / WASAPI / ALSA 输出、热插拔回退、独占模式、位完美与 DoP 属于 T1-04/T3-04 的硬件验收；macOS 非默认 CoreAudio 设备切换与重启恢复由 `pnpm run test:local` 在本机覆盖，但不进入 CI，物理声卡与热插拔仍需人工。
- Windows/Linux 的真实安装包、系统托盘和桌面集成在 T3-07/T3-09 手工验证。
- 8 小时稳定性测试由 `tests/benchmark/soak.spec.ts` 启动（默认 28,800 秒），三平台性能基准在 T3-04/T3-07 归档原始数据；当前本地已完成 macOS x64 的打包产物采样与 8 小时长稳，未测平台/真实声卡输出在 [Performance.md](Performance.md) 中明确标注。
