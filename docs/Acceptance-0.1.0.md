# BiuPlayer 0.1.0 验收记录（T3-09）

> 状态：**进行中**（`v0.1.0` tag/draft 已按 Windows 收口修复与本地自动化重建；自动化验收、8 小时 soak 与本地测试已归档；等待其余平台人工 RC 与发布确认）。本文件在 T3-09 期间持续更新；未关闭项见 §5。最后一次更新：2026-12-24。
>
> 验收对象：BiuPlayer「博音音乐播放器」M1 MVP（`0.1.0`），对应 `docs/Mvp.md` §2.1 的 53 项 P0 与 §5.4/§5.5 的出口条件。

## 1. 基线与环境

- 主开发机：macOS x64（Intel，16 GB）；Node 24.21.0；pnpm 11.28.5；Electron 44.13.3。
- Windows RC 机：Windows 10 x64（10.0.19045）；同一 Node/pnpm 基线。
- 最终候选代码：`v0.1.0` tag（`4cb169c`），含 PR #21 Windows 收口修复、PR #22 本地自动化测试、PR #25 宋式图标与 PR #26 Release Notes 更新。
- `903739f` 是上一版候选（含 Windows 收口修复与本地自动化测试），已被 `4cb169c` 替换；最终 `v0.1.0` tag 新增宋式图标与发布说明。更早的 `81f3f6c` 为历史记录。
- 密钥/签名：无 Apple Developer ID、无 Windows EV 证书；macOS 未签名、未公证。安装指引见 `docs/UserGuide.md`。

## 2. 自动化与构建证据

| 项目               | 结果                                                                                                                                                    | 证据                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 单元测试           | macOS 基线 28 个文件、147 项通过；Windows CI 28 个文件（27 通过、1 跳过）、147 项（143 通过、4 跳过）                                                   | `pnpm test:unit` / `pnpm test:coverage`；CI `quality`；Windows 本机与 `windows-unit`                                  |
| 覆盖率             | 语句 86.59%，行 88.08%；关键模块门槛 80%                                                                                                                | `coverage-report` artifact；2026-12-24 本机覆盖率                                                                     |
| E2E                | 33 项通过（22 个 spec，不含 `helpers.ts`）；Windows 开发构建与本机打包产物各 33 项通过                                                                  | `pnpm exec playwright test`；`tests/e2e`；打包复测设置 `BIU_E2E_EXECUTABLE`                                           |
| 本机独占自动化     | macOS x64 三项通过：真实 CoreAudio 设备切换/重启恢复、原生窗口置顶/透明度/尺寸、DMG 校验/挂载/启动                                                      | `tests/local/core-audio.spec.ts`、`window-state.spec.ts`、`macos-dmg.spec.ts`；`pnpm run test:local`/`test:local:dmg` |
| 引擎测试           | ctest 2/2 通过（decoder 72 检查 + 端到端）                                                                                                              | `pnpm run test:engine`                                                                                                |
| Windows 安装器验证 | 178 项检查通过                                                                                                                                          | `.github/workflows/windows-installer.yml`；final tag run `51610867788`（`4cb169c`）                                   |
| Release dry-run    | 四平台构建成功；artifact-isolation 修复后 mac 各 job 只发布本架构 DMG；非 tag 时 release job 跳过                                                       | `.github/workflows/release.yml`；main run `50690511952`；artifact-isolation run `50717796913`                         |
| macOS 产物校验     | dry-run 中各 mac artifact 仅含一个 DMG，x64/arm64 两个产物 `hdiutil verify` 均通过                                                                      | 下载 asset `biuplayer-macos-x64` / `biuplayer-macos-arm64` 后本机校验                                                 |
| Release tag        | **v0.1.0 已重建**（`4cb169c`）；9 个资产（7 个平台包 + `SHA256SUMS` + `release-manifest.json`）                                                         | `.github/workflows/release.yml`；release run `51610831355`；draft 未发布                                              |
| Release 校验       | release run 产出 7 个平台资产与 2 个元数据文件；7 个平台资产 SHA-256 与 attestation 本机校验通过；x64/arm64 DMG `hdiutil verify` 通过；Linux 包冒烟通过 | release run `51610831355`；`SHA256SUMS`、`gh attestation verify`、`hdiutil verify`；Linux smoke `51622230823`         |
| 性能基准           | macOS x64 打包基线通过；详见 `docs/Performance.md`                                                                                                      | `benchmark.spec.ts` / `soak.spec.ts`                                                                                  |
| 10 万文件扫描      | 100,000 文件入库、errors=0、33.19s；暂停/恢复 302ms；最大帧间隔 87.9ms（开发构建）                                                                      | `docs/benchmarks/scan-100000-darwin-x64.json`；`tests/benchmark/benchmark.spec.ts`                                    |
| 8 小时长稳         | **通过**：480 样本、28,800 秒，结束仍 `playing`；Electron 内存 435.6→331.0MB（峰值 455.8MB），引擎 RSS 6.87→4.35MB，内存增长断言通过                    | `docs/benchmarks/soak-darwin-x64.json`、`soak-darwin-x64.jsonl`                                                       |
| Linux 包冒烟       | 5 个作业通过：Ubuntu 20.04/22.04/24.04、Debian 11、Fedora 40、AppImage                                                                                  | `.github/workflows/linux-package-smoke.yml`；最终 release 产物 run `51622230823`（release `51610831355`）             |
| 分支保护           | `quality`、`windows-unit` 必需、strict、PR 必需、0 审批、对话解决、`enforce_admins=true`                                                                | GitHub repository settings                                                                                            |

## 3. P0 逐项验收清单

状态说明：

- **通过**：实现与自动化/构建证据齐备。
- **待发布**：功能已实现，但需 `v0.1.0` tag 或正式发布验证。
- **待补**：缺少本项要求的直接验收证据。
- **待人工**：需要实体设备/多屏环境/人工 RC 清单。

| ID        | P0 项          | 状态   | 验收证据 / 缺口                                                                                                                                                                                |
| --------- | -------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-AUD-01  | 核心解码引擎   | 通过   | 引擎 ctest 覆盖 MP3/FLAC/WAV/AAC/ALAC/OGG/AIFF；E2E WAV 播放                                                                                                                                   |
| F-AUD-02  | 格式探测与容错 | 通过   | `playback-resilience.spec.ts`、`metadata.test.ts`（忽略扩展名、损坏/截断文件）                                                                                                                 |
| F-AUD-04  | 音频输出设备   | 待人工 | 枚举/切换有 `audio-devices.spec.ts`、`playback-service.test.ts`；`tests/local/core-audio.spec.ts` 覆盖真实 CoreAudio 非默认设备切换、播放状态与重启选择持久化；实体热插拔与三平台后端需人工 RC |
| F-AUD-11  | 基础播放控制   | 通过   | `library-playback.spec.ts`、`core-smoke.spec.ts`、PR #3 stop 按钮回归                                                                                                                          |
| F-AUD-16  | 播放模式       | 通过   | `playback-modes.spec.ts`、`playback-service.test.ts`                                                                                                                                           |
| F-AUD-20  | 错误与跳过     | 通过   | `playback-resilience.spec.ts`、`playback-service.test.ts`                                                                                                                                      |
| F-PL-01   | 多播放列表     | 通过   | `playlists.spec.ts`、`playlist-repository.test.ts`                                                                                                                                             |
| F-PL-02   | 添加方式       | 通过   | `open-files.spec.ts`、`file-drop.spec.ts`、`playlist-context.spec.ts`、库导入 E2E                                                                                                              |
| F-PL-03   | 列表编辑       | 通过   | `playlist-scale.spec.ts`（1 万条拖拽排序）、`playlists.spec.ts`（多选/批量/撤销）                                                                                                              |
| F-PL-05   | 排序           | 通过   | `playlists.spec.ts`、`playlist-repository.test.ts`                                                                                                                                             |
| F-PL-06   | 搜索过滤       | 通过   | `playlist-scale.spec.ts`、拼音搜索单测                                                                                                                                                         |
| F-PL-08   | 播放队列       | 通过   | `queue.spec.ts`、`playback-service.test.ts`                                                                                                                                                    |
| F-PL-11   | 大列表性能     | 通过   | `library-virtualization.spec.ts`（10 万）、`playlist-scale.spec.ts`（1 万）、`performance.spec.ts`                                                                                             |
| F-LIB-01  | 添加音乐文件夹 | 通过   | `library-scan.spec.ts`（排除目录/隐藏文件）、`scanner-paths.test.ts`（含 Windows 8.3 短路径与长路径视为同一排除目录）                                                                          |
| F-LIB-02  | 扫描与增量     | 通过   | 10 万文件扫描 33.19s、errors=0；`library-scan-controls.spec.ts` 覆盖暂停/取消；原始数据 `scan-100000-darwin-x64.json`                                                                          |
| F-LIB-04  | 库视图         | 通过   | `library-repository.test.ts` 覆盖专辑/艺术家/流派/年代/文件夹分组与排序；曲库 E2E                                                                                                              |
| F-LIB-06  | 搜索           | 通过   | 10 万曲库搜索 31.9–75.1ms（`Performance.md`）；`library-virtualization.spec.ts`                                                                                                                |
| F-LIB-11  | 数据库         | 通过   | `database.test.ts`（版本化迁移/备份/恢复）、WAL；Windows 损坏库会先关闭句柄再隔离为 `library.db.corrupt-*`                                                                                     |
| F-TAG-01  | 读取标签       | 通过   | `metadata.test.ts`（ID3/FLAC/OGG/MP4/WAV 等）、引擎测试                                                                                                                                        |
| F-LRC-01  | LRC 解析       | 通过   | `lyrics.test.ts`（增强格式/多时间标签/offset）                                                                                                                                                 |
| F-LRC-03  | 同名歌词       | 通过   | `lyrics.test.ts`（GBK/Big5/UTF-8、同名 `.lrc`）                                                                                                                                                |
| F-LRC-05  | 歌词同步       | 通过   | `lyrics.spec.ts`（高亮/点击跳转、<200ms 误差）                                                                                                                                                 |
| F-UI-01   | 主界面布局     | 通过   | `app.spec.ts`（侧栏/歌词面板持久化）、`settings.spec.ts`（宽度恢复）                                                                                                                           |
| F-UI-03   | 内置皮肤       | 通过   | `app.spec.ts`、`core-smoke.spec.ts`、`settings.spec.ts` 深浅主题；`ThemeDesign.md`                                                                                                             |
| F-UI-08   | 窗口能力       | 待人工 | `tests/local/window-state.spec.ts` 通过原生 BrowserWindow 验证置顶、透明度与重启后 bounds 恢复；**多屏、系统缩放、真实窗口拖拽**需人工 RC                                                      |
| F-UI-09   | 托盘           | 通过   | `tray.spec.ts`(tray menu/close-to-tray)；Windows 安装器验证覆盖自启                                                                                                                            |
| F-UI-12   | 拖放           | 通过   | `file-drop.spec.ts`（高亮出现/消失、drop 播放）                                                                                                                                                |
| F-UI-15   | 界面性能       | 通过   | `performance.spec.ts`、`Performance.md` 滚动/CPU/长任务采样                                                                                                                                    |
| F-UI-17   | 宋式美学主题   | 通过   | `docs/ThemeDesign.md`、默认令牌、`app.spec.ts` 浅色默认                                                                                                                                        |
| F-SYS-02  | 单实例         | 通过   | `open-files.spec.ts`（第二实例转发）；`index.ts` 单实例锁                                                                                                                                      |
| F-SYS-10  | 便携模式       | 通过   | Windows 安装器验证（zip 便携标记/数据目录）；`app-paths` 单测                                                                                                                                  |
| F-DATA-01 | 数据目录规范   | 通过   | `app-paths.test.ts`、`app-paths-init.test.ts`；NSIS 卸载不触碰音乐目录                                                                                                                         |
| F-DATA-02 | 配置存储       | 通过   | `config-store.test.ts`（原子写/坏 JSON 回退/备份）                                                                                                                                             |
| F-DATA-03 | 数据库迁移     | 通过   | `database.test.ts`（迁移排序/失败恢复）                                                                                                                                                        |
| F-SET-01  | 设置中心       | 通过   | `settings.spec.ts`（8 分类/导航/持久化）                                                                                                                                                       |
| F-SET-02  | 生效策略       | 通过   | `settings.spec.ts`、重启标记与即时生效项                                                                                                                                                       |
| F-SET-06  | 关于页         | 通过   | `settings.spec.ts`（版本/运行时/许可）                                                                                                                                                         |
| F-I18N-01 | 多语言         | 通过   | `locales.test.ts`、`i18n.spec.ts`、`check-i18n` 与 `i18n-scan.test.ts`                                                                                                                         |
| F-NET-04  | 隐私保证       | 通过   | `network-security.spec.ts`、`network-guard.test.ts`、`audit:network`                                                                                                                           |
| F-REL-01  | CI 构建矩阵    | 通过   | `.github/workflows/release.yml`；dry-run `50717796913` 与最终 release run `51610831355` 四平台构建成功                                                                                         |
| F-REL-02  | Windows 绿色版 | 通过   | Windows 安装器验证（portable zip、`portable.flag`、不写注册表）；最终 release zip **149,043,991 字节**，低于 150MB                                                                             |
| F-REL-03  | Windows 安装版 | 通过   | 178 项检查覆盖安装/升级/卸载、文件关联、开机启动与清理                                                                                                                                         |
| F-REL-04  | macOS 分发包   | 通过   | 最终 release 产出 Intel/Apple Silicon dmg；产物隔离后两份单架构 DMG 均 `hdiutil verify` 通过；`tests/local/macos-dmg.spec.ts` 覆盖校验/挂载/启动；`UserGuide.md` 含未签名与去隔离说明          |
| F-REL-05  | Linux 分发包   | 通过   | Linux 冒烟：Ubuntu 20.04/22.04/24.04、Debian 11、Fedora 40、AppImage 均通过（最终 release 产物 run `51622230823`）                                                                             |
| F-REL-06  | 产物命名       | 通过   | dry-run artifacts 含版本/平台/架构；draft release 命名脚本                                                                                                                                     |
| F-REL-07  | 校验与溯源     | 通过   | 最终 release run `51610831355` 产出 7 个平台资产、`SHA256SUMS` 与 `release-manifest.json`；7 个平台资产 SHA-256 与 attestation 本机校验通过；x64/arm64 DMG `hdiutil verify` 通过               |
| F-REL-08  | 发布流程       | 待发布 | 最终 tag/draft 已重建（release run `51610831355`）；人工确认、发布与撤回流程待执行                                                                                                             |
| F-REL-10  | CI 质量门      | 通过   | PR quality 通过；分支保护必需检查已启用                                                                                                                                                        |
| F-QA-01   | 日志           | 通过   | `diagnostics.test.ts`、`diagnostics.spec.ts`（分级/轮转/导出/脱敏）                                                                                                                            |
| F-QA-02   | 崩溃处理       | 通过   | `crash-tracker.test.ts`、启动提示与诊断导出                                                                                                                                                    |
| F-QA-03   | 单元测试       | 通过   | macOS 基线 147 项通过（28 文件）；Windows CI 143 项通过、4 项跳过（28 文件）；覆盖率门槛已配置并入 CI                                                                                          |
| F-QA-08   | 文档           | 通过   | README、BuildGuide、UserGuide、ThemeDesign、Roadmap、Licenses、Troubleshooting、TestPlan                                                                                                       |
| F-QA-10   | 桌面安全基线   | 通过   | `session-security.test.ts`、`external.test.ts`、`ipc-validation.test.ts`、CSP/网络审计                                                                                                         |

## 4. 用户故事（US-01～US-10）

| US    | 结果   | 证据 / 说明                                                                                                     |
| ----- | ------ | --------------------------------------------------------------------------------------------------------------- |
| US-01 | 通过   | 多目录/递归/排除目录、隐藏文件、进度、暂停/取消、损坏跳过；10 万文件规模已实测（`scan-100000-darwin-x64.json`） |
| US-02 | 通过   | 基础播放、切歌、seek、音量、模式；`library-playback`/`playback-modes`                                           |
| US-03 | 通过   | 队列与“下一首播放”、清空回列表、队列持久化；`queue.spec.ts`                                                     |
| US-04 | 待人工 | 设备枚举/切换/记忆已测，本机 CoreAudio 切换到 BlackHole 后可保持播放；真实设备拔出回退需实体硬件验证            |
| US-05 | 通过   | 10 万曲库搜索 <100ms、虚拟滚动 60fps；`Performance.md`、`library-virtualization.spec.ts`                        |
| US-06 | 通过   | 同名歌词、逐行同步、点击跳转、编码；`lyrics.spec.ts`                                                            |
| US-07 | 通过   | 宋韵浅/深主题、首次启动宋式美学、主题令牌；`ThemeDesign.md`                                                     |
| US-08 | 通过   | 便携数据目录、便携标记、单实例；Windows 安装器验证与 `open-files.spec.ts`                                       |
| US-09 | 待发布 | 最终 `v0.1.0` tag/draft 已重建并验证 checksums/attestation；仍待人工确认发布                                    |
| US-10 | 通过   | 零后台请求与安全基线测试、依赖审计                                                                              |

## 5. 未关闭项

1. **F-REL-08（发布确认）**：当前 `v0.1.0` tag/draft（`4cb169c`，release run `51610831355`）的 7 个平台资产 SHA-256、attestation、x64/arm64 DMG `hdiutil verify` 与 Linux 包冒烟均通过；人工确认、发布与撤回流程未执行。
2. **F-AUD-04（真实设备热插拔）**：枚举/切换/回退逻辑与单测/安装器验证已具备，`tests/local/core-audio.spec.ts` 覆盖真实 CoreAudio 非默认设备切换与重启保留；实体 USB DAC/蓝牙/系统切换的 RC 清单未执行。
3. **F-UI-08（多屏/缩放/拖拽/置顶/透明度）**：`tests/local/window-state.spec.ts` 覆盖原生置顶、透明度和重启后尺寸位置；多屏、系统缩放、真实窗口拖拽需人工 RC。
4. **人工 RC 清单**：Windows 10 本机已完成开发构建/打包 E2E、损坏库恢复、中文路径播放和包体核对；真实声卡热插拔、NSIS 图形安装/卸载、macOS Apple Silicon 实机、Linux 桌面环境仍需按 `docs/ReleaseProcess.md` 填写。Windows 收口修复与本地自动化测试已随 `v0.1.0`（`4cb169c`）纳入最终 Draft。
5. **M0 出口与性能证据边界**：仓库内没有独立的 M0 出口报告；Mvp T0-10/M0 要求的“三平台各播放一首无损”没有归档证据。`docs/Performance.md` 的启动/内存/CPU/搜索/列表/扫描/8h soak 数据目前仅覆盖 macOS x64 + null 音频后端；NFR-01 的三平台 10 次中位数、Windows/Linux/Apple Silicon 指标与真实声卡（CoreAudio/WASAPI/ALSA）路径尚未采集，仍需人工 RC 补齐。该缺口不等同于新增 P0，但在补齐前不能视为严格满足 M0/T3-04 的三平台证据。

## 6. T3-09 结论

- **T3-09 尚未关闭**：53 项 P0 中已具备实现与自动/构建证据的有 50 项；F-REL-08、F-AUD-04、F-UI-08 三项 P0 及人工 RC 仍为 T3-09 的关闭项。
- 8 小时长稳已通过（480 样本、28,800 秒、结束仍 `playing`、内存无增长）；未发现阻断级/严重级代码缺陷。
- 本机独占自动化已补齐 CoreAudio 非默认设备切换与重启保持、原生窗口置顶/透明度/尺寸、DMG 校验/挂载/启动；实体热插拔、多屏缩放与跨平台人工项仍按 §5 保留。
- **M0 出口与三平台性能证据仍未闭环**：没有独立 M0 报告，性能/长稳仅有 macOS x64 + null 后端数据；Windows/Linux/Apple Silicon 指标、真实声卡路径与三平台 10 次中位数仍需人工 RC 补齐。这一点不改变 50/53 的 P0 计数，但阻断严格意义上的 MVP 出口判定。
- T3-10（缓冲区与发布）进行中：`v0.1.0` 最终 tag/draft 已重建并通过发布流水线与 Linux 包冒烟；人工 RC、发布与撤回验证待执行。

## 7. RC 修复记录

- **旧版/无版本号数据库恢复**：启动时识别不含版本号的数据库；结构匹配时原地补记 v1，不兼容时备份为 `library.db.legacy-*` 并创建新库，修复 `SqliteError: table tracks already exists` 导致的启动失败；新增 `tests/unit/database.test.ts` 覆盖。
- **开发 CSP 放行 Vite preamble**：仅开发会话 CSP 允许 `script-src 'self' 'unsafe-inline'`，生产 CSP 保持不变；修复 `pnpm dev` 空白页；新增 `tests/unit/session-security.test.ts` 断言。
- **SQLite 关闭时机**：把数据库关闭从 `before-quit` 推迟到 `will-quit`，避免退出阶段曲库 IPC 报 `The database connection is not open`。
- **恢复已保存输出设备后的状态**：`PlaybackService.ensureEngine()` 在处理启动偏好后改为读取引擎当前 `getState()` 输出，避免播放/查询设备时把界面状态退回启动时的默认设备；回归测试：`tests/e2e/audio-devices.spec.ts`。
- **关闭窗口解绑异常**：`OpenRequestController` 在窗口/WebContents 已销毁时跳过解绑，修复窗口关闭时 `Unhandled TypeError: Object has been destroyed`；新增 `tests/unit/open-requests.test.ts`。
- **发布产物隔离**：`release.yml` 原先每个平台 job 上传全部平台 glob，两个 macOS artifact 都包含 x64/arm64 两个 DMG，下载合并时重复文件名覆盖，导致哈希/attestation 通过但 DMG 损坏（`hdiutil verify` 错误 3840）。已改为各平台/架构独立上传，macOS 仅上传 `matrix.arch` 对应 DMG；dry-run `50717796913` 验证两个 artifact 各仅含一个 DMG 且均可挂载。
- 旧 tag/draft 已撤回（run `50696049984` 修复前版本、run `50713756085` 产物损坏版本）；`536d15b` 重建（run `50727977741`）通过了产物隔离修复后的校验，但不包含三个后续修复。
- 最终 tag `v0.1.0` 于 2026-12-24 重建于 `4cb169c`；release run `51610831355` 成功，9 个资产（7 个平台包 + `SHA256SUMS` + `release-manifest.json`）；7 个平台资产 SHA-256 与 attestation 本机校验通过；x64/arm64 DMG `hdiutil verify` 通过；Linux 冒烟 run `51622230823` 通过；draft 未发布。
- **Windows 损坏库恢复**：隔离前关闭 SQLite 句柄，修复 Windows 上 `EPERM` 导致无法启动；`windows-unit` 已写入 CI 工作流，分支保护仍只要求 `quality`。
- **Windows 短路径排除**：扫描比较改用 native realpath，避免 `ADMINI~1` 与 `Administrator` 被当成不同目录；回归见 `scanner-paths.test.ts` 与 `library-scan.spec.ts`。
- **Windows 包体**：打包后只保留当前平台 `better-sqlite3` 预编译文件。本机 zip 148,755,670 字节、NSIS 117,321,197 字节；最终 release zip 149,043,991 字节，低于 150MB。
- **Windows 本机 RC（2026-12-24）**：开发构建与打包产物 E2E 各 33 项通过；打包启动、损坏库隔离、中文路径播放通过。Windows 收口修复与本地自动化测试已随 `v0.1.0`（`4cb169c`）重建并纳入最终 Draft。
- **本机自动化测试（2026-12-24）**：新增 `tests/local/core-audio.spec.ts`、`window-state.spec.ts`、`macos-dmg.spec.ts`；真实 CoreAudio 非默认设备切换与重启保持、原生窗口属性/尺寸恢复、DMG 校验/挂载/启动各 1 项通过（macOS x64）。

更新约定：关闭每一项后同步更新 §3 的 P0 表、§4 的 US 表、`docs/TestPlan.md` 与 `docs/Performance.md`，并在 PR 中附上对应 CI/运行链接。
