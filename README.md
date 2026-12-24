# 博音音乐播放器 · BiuPlayer

<p align="center"><img src="resources/icon.png" alt="BiuPlayer 图标" width="128" height="128"></p>

一款本地优先、离线可用的宋式美学无损音乐播放器，目标是在现代桌面系统上延续千千静听的使用体验。

- 技术栈：Electron + React + Vite + TypeScript + Tailwind CSS + 基于 Radix 的组件
- 音频链路：独立 C++/CMake 引擎 `biu-audio-engine` + FFmpeg（最小 LGPL 构建）+ miniaudio 共享输出
- 数据：主进程 SQLite（better-sqlite3，WAL）+ JSON 配置文件
- 平台：Windows / macOS / Linux
- 隐私：无账号、无遥测、无后台出站；在线能力不在 0.1.0 中

## 0.1.0 功能

- 本地曲库扫描与浏览（全部音乐、专辑、艺术家、专辑艺术家、流派、年份、文件夹），支持中文拼音/首字母搜索
- 十万曲库虚拟滚动、播放/暂停/上一首/下一首/进度/音量、播放模式与队列（下一首播放、插播、加入队列、重排/清空）
- 歌单管理与编辑（新建、重命名、复制、删除、排序、搜索、拖拽、多选删除、撤销）
- 同目录 `.lrc` 歌词（UTF-8/UTF-16/GBK/Big5 等编码，多时间标签、偏移、同步高亮、点击跳转）
- 宋韵浅色/深色主题，简体中文/繁體中文/English 运行时切换
- 设置中心、托盘/单实例、拖放与外部文件打开、便携数据目录、诊断导出与崩溃恢复
- Electron 安全基线、依赖与网络审计、覆盖率和性能/长稳自动化

完整范围见 [MVP 开发计划](docs/Mvp.md)、[产品需求文档](docs/Prd.md) 与 [功能清单](docs/FeatureList.md)。**0.1.0 不包含第三方插件、用户皮肤包、Winamp2 DSP、EQ、CUE、Gapless、独占输出、DSD 或在线服务**；边界与后续计划见 [Roadmap.md](docs/Roadmap.md)。

## 文档

- [用户手册](docs/UserGuide.md)：安装、曲库、播放、队列、歌单、歌词、设置、数据与隐私
- [构建指南](docs/BuildGuide.md)：macOS / Windows / Linux 从零构建、引擎与 FFmpeg、打包、测试矩阵
- [主题设计规范](docs/ThemeDesign.md)：宋韵主题、令牌、字体、布局、动效、可访问性与扩展边界
- [故障排查](docs/Troubleshooting.md)：启动、无声音、扫描、歌词、歌单、打包、测试与诊断
- [路线图与扩展边界](docs/Roadmap.md)：0.1.0 / 1.0 / 1.x 范围，插件与皮肤的现状和计划
- [性能基准](docs/Performance.md)：打包产物基准、原始数据、指标对照与未测平台
- [测试计划](docs/TestPlan.md)：自动化分层、场景夹具、CI 与失败产物
- [安全审计](docs/SecurityAudit.md)：Electron 安全、IPC 校验、依赖/网络/许可证审计
- [许可与合规](docs/Licenses.md)、[第三方声明](THIRD_PARTY_NOTICES.md)
- [发布流程](docs/ReleaseProcess.md)、[0.1.0 发布说明](docs/ReleaseNotes-0.1.0.md)、[变更日志](CHANGELOG.md)
- 架构与设计记录：[原生模块](docs/NativeModules.md)、[产品想法](docs/Idea.md)
- 阶段计划与历史：[Mvp.md](docs/Mvp.md)、[FeatureList.md](docs/FeatureList.md)、[Prd.md](docs/Prd.md)

## 快速开始

环境要求：Node.js `24.21.0`（`.nvmrc`）、pnpm `11.28.5`（`package.json#packageManager`）、CMake ≥ 3.20、C++20 编译器、`pkg-config` 与 FFmpeg 7.x 开发库。完整平台依赖见 [BuildGuide.md](docs/BuildGuide.md)。

```bash
corepack enable
corepack prepare pnpm@11.28.5 --activate
pnpm install
pnpm build:engine     # 生成 engine/build/biu-audio-engine；首次运行 dev 前需要
pnpm dev              # Electron 开发启动
```

发布打包需要先用 `engine/scripts/build-ffmpeg.sh` 构建静态 FFmpeg，再构建 `engine/build-static`；具体命令和各平台注意事项见 [BuildGuide.md](docs/BuildGuide.md)。

## 常用命令

```bash
pnpm run format:check
pnpm run lint
pnpm run check:i18n
pnpm run audit:network
pnpm run audit:deps
pnpm run audit:licenses
pnpm run typecheck
pnpm run test:unit
pnpm run test:coverage
pnpm run test:engine
pnpm run test:e2e
pnpm run build
pnpm run build:engine
pnpm run build:mac
pnpm run build:win
pnpm run build:linux
pnpm run benchmark
pnpm run soak
```

`pnpm run test:e2e` 会先构建再通过 Playwright 启动 Electron；Linux 无显示器环境使用 `xvfb-run -a`。`pnpm run benchmark` 采集启动、搜索、滚动、播放 CPU/内存和一万文件扫描基线，结果写入 `docs/benchmarks/`；`pnpm run soak` 默认执行 8 小时长稳测试（`BIU_SOAK_SECONDS` 可缩短冒烟测试）。

## 测试与覆盖率

`pnpm run test:coverage` 以 V8 统计核心逻辑层（`src/main/services`、`src/main/security`、`src/main/ipc/validation.ts` 与 `src/shared`）的覆盖率；整体语句/分支/函数/行阈值 60，关键模块（LRC 歌词、路径、排序、迁移、配置、播放模式、IPC 校验等）行阈值 80。HTML 与 LCOV 报告输出到 `coverage/`，CI 会将其作为 artifact 上传。当前自动化基线、场景夹具与失败产物说明见 [TestPlan.md](docs/TestPlan.md)；性能基线与限制见 [Performance.md](docs/Performance.md)。

## 引擎与许可

音频引擎位于 `engine/`，构建与协议说明见 [engine/README.md](engine/README.md)。发布构建使用仓库脚本从 FFmpeg 7.1.1 源码构建的最小 LGPL 静态库；开发构建使用系统 FFmpeg。项目自身代码采用 [MIT License](LICENSE)；第三方许可、FFmpeg 源码获取与 LGPL 发布注意事项见 [Licenses.md](docs/Licenses.md) 和 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 发布与分发

`0.1.0` 配置的产物：Windows 绿色版 zip + NSIS 安装包、macOS x64/arm64 dmg、Linux AppImage/deb/rpm。当前构建未签名/未公证；macOS 首次打开、Windows SmartScreen、Linux AppImage 的 FUSE 提示见 [UserGuide.md](docs/UserGuide.md) 与 [Troubleshooting.md](docs/Troubleshooting.md)。

发布由 `v*` 标签驱动 [`.github/workflows/release.yml`](.github/workflows/release.yml)：四个平台作业生成产物，汇总作业生成 `SHA256SUMS`、`release-manifest.json` 与 Artifact Attestation，并创建 **草稿 Release**。发布负责人校验后手动公开。完整步骤、校验命令与撤回策略见 [ReleaseProcess.md](docs/ReleaseProcess.md)，本版本说明见 [ReleaseNotes-0.1.0.md](docs/ReleaseNotes-0.1.0.md)。
