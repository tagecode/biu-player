# 博音音乐播放器 · BiuPlayer

一款本地优先、离线优先的宋式美学无损音乐播放器，目标是在现代桌面系统上延续千千静听的使用体验。

- 技术栈：Electron + React + Vite + TypeScript + Tailwind CSS + shadcn/ui 风格组件
- 音频链路：独立 C++/CMake 引擎 `biu-audio-engine` + FFmpeg/libav 解码 + 共享输出
- 数据：主进程 SQLite（better-sqlite3，WAL）+ JSON 配置文件
- 平台：Windows / macOS / Linux
- 隐私：无账号、无遥测、无后台出站；在线能力不在 MVP 中

## MVP 范围

当前迭代目标是 `0.1.0`：本地曲库、播放控制、播放列表与队列、LRC 歌词、宋韵浅/深主题、设置中心、托盘与单实例、便携模式、安全基线、测试与三平台打包。完整范围与验收见：

- [MVP 开发计划](docs/Mvp.md)
- [产品需求文档](docs/Prd.md)
- [功能清单](docs/FeatureList.md)
- [原生模块与架构决策](docs/NativeModules.md)
- [产品想法](docs/Idea.md)
- [测试计划](docs/TestPlan.md)
- [安全审计](docs/SecurityAudit.md)

## 环境

- Node.js `24.21.0`（见 `.nvmrc`）
- pnpm `11.28.5`（见 `package.json#packageManager`）
- 引擎构建：CMake ≥ 3.20、C++20 编译器、FFmpeg 7.x 开发库（`pkg-config`）
- 测试：Vitest + Playwright（Electron）

```bash
pnpm install
pnpm dev
```

常用命令：

```bash
pnpm lint
pnpm check:i18n
pnpm audit:network
pnpm audit:deps
pnpm audit:licenses
pnpm typecheck
pnpm test:unit
pnpm test:coverage
pnpm test:e2e
pnpm build
pnpm build:engine
pnpm test:engine
```

## 测试与覆盖率

`pnpm test:coverage` 以 V8 统计核心逻辑层（`src/main/services`、`src/main/security`、`src/main/ipc/validation.ts` 与 `src/shared`）的覆盖率；整体行/语句/函数/分支阈值 60，关键模块（LRC 歌词、路径、排序、迁移、配置、播放模式、IPC 校验等）行阈值 80。HTML 与 LCOV 报告输出到 `coverage/`，CI 会将其作为 artifact 上传。

## 引擎与许可

音频引擎位于 `engine/`，构建与协议说明见 `engine/README.md`。FFmpeg 采用最小化 LGPL 构建并动态链接，随包附带许可声明与源码获取说明；项目自身代码采用 [MIT License](LICENSE)。

## 分发

`v0.1.0` 计划产出：Windows 绿色版 zip + NSIS 安装包、macOS x64/arm64 dmg、Linux AppImage/deb/rpm。发布流程、未签名安装说明与校验方式在发布文档中维护。
