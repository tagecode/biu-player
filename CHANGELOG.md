# Changelog

本文件记录 BiuPlayer 面向用户的显著变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本遵循语义化版本；尚未发布的改动放在 `Unreleased` 下。

## [Unreleased]

### Changed

- 应用图标更新为宋韵「音」印：纸本圆角方砖、墨绿圆盘、朱砂「音」与青瓷/金色声纹；补齐 macOS `icns`、Windows `ico`、Linux `png` 与菜单栏模板资产，替换 Electron 默认图标。

## [0.1.0] - 2026-12-24

首个可用版本，对应 MVP 范围（53 项 P0）。

### Added

- 本地曲库：文件夹与文件导入、递归增量扫描、后台扫描进度、遗漏文件处理、全部音乐/专辑/艺术家/专辑艺术家/流派/年份/文件夹视图、中文拼音与首字母搜索。
- 音频播放：独立 C++/CMake 引擎 `biu-audio-engine` 与 FFmpeg 解码，支持 FLAC、MP3、WAV、M4A/AAC、M4A/ALAC、OGG Vorbis、AIFF；公共模式 44.1/48kHz 立体声输出、暂停/继续/停止/跳转/音量/静音、失败曲目自动跳过、引擎异常恢复。
- 播放队列与模式：从当前视图播放、下一首播放/插播/加入队列、播放列表顺序与随机排序、队列重排/移除/清空、顺序/列表循环/单曲循环/随机、队列和模式持久化。
- 播放列表：新建、重命名、复制、删除、加歌、搜索、排序、手动拖拽、多选删除、撤销删除、播放。
- 歌词：同目录 `.lrc` 自动发现、UTF-8/UTF-16/GBK/Big5 等编码探测、`[mm:ss.xx]` 多时间标签、增强标签、offset、元数据、同步高亮、自动滚动、点击歌词跳转。
- 界面与偏好：宋韵浅色/深色主题、简体中文/繁體中文/English 运行时切换、设置中心（常规、播放、音频输出、歌词、界面、曲库、数据、关于）、输出设备选择与丢失回退、恢复默认设置。
- 桌面集成：自绘标题栏、窗口置顶/透明度/位置记忆、关闭到托盘与托盘操作、单实例、文件关联/系统文件打开、拖放导入、命令行打开文件。
- 数据与运维：可移植数据目录、JSON 原子配置、SQLite WAL 曲库、崩溃标记与下次启动提示、日志、脱敏诊断包导出、崩溃日志。
- 构建与质量：Electron 安全基线、上下文隔离/沙箱、最小 IPC 契约与运行时参数校验、CSP、离线网络守卫、依赖/许可证审计、国际化扫描与覆盖率门禁、性能与长稳自动化、三平台发布流水线草稿。

### Fixed

- 恢复已保存的输出设备后，界面状态会重新读取引擎当前输出，不再错误回退为默认设备。
- 关闭窗口时不再对已销毁的 WebContents 解绑，避免主进程记录未处理的 `Object has been destroyed` 异常。
- 启动时可识别不含版本号的数据库：结构匹配时自动补记版本，不兼容的旧版 `library.db` 会重命名为 `library.db.legacy-*` 后以新库启动，避免 `table tracks already exists` 启动失败。
- 修复 `pnpm dev` 下界面空白：开发 CSP 放行 Vite/React Fast Refresh 的内联 preamble 与本机 HMR 连接；生产 CSP 保持严格。
- 把 SQLite 关闭推迟到所有渲染窗口关闭后的 `will-quit`，避免退出过程中仍在进行的曲库 IPC 调用报 `The database connection is not open`。
- Windows 上损坏的 `library.db` 会在隔离前关闭 SQLite 句柄，避免文件仍被占用时无法重命名，启动失败。
- Windows 排除目录会把 8.3 短路径和长路径视为同一位置，扫描不再把已排除文件夹里的曲目重新入库。
- Windows 音频引擎可打开含非 ASCII 字符的路径。

### Changed

- Windows 便携包只保留当前平台的 `better-sqlite3` 原生二进制，去掉其余预编译文件和仅编译期源码，本地重建的 zip 为 148,755,670 字节。
- CI 增加 `windows-unit`，在 `windows-latest` 上运行单元测试。

### Security

- 仅暴露白名单 IPC API；渲染进程禁用 Node 集成、启用沙箱；禁止任意权限、外部导航、弹窗和 `<webview>`。
- 生产环境禁止网络出站；开发期仅允许本机 Vite HMR；不包含账号、遥测或自动更新。
- 依赖审计使用 `pnpm audit --audit-level high`；`tar` 通过 pnpm overrides 固定到已修复版本。

### Known limitations

- 本版本未做代码签名或公证。macOS 首次打开需按系统提示处理；Windows SmartScreen 可能提示未知发布者。
- 暂不包含独占/位完美输出、Gapless、DSD、ASIO、EQ、CUE、标签写入、内嵌歌词编辑、插件、用户皮肤包、Winamp2 DSP、在线歌词、在线封面、自动更新与包管理器分发。
- 当前发布候选的自动化与性能验证以 macOS x64 为本地基线；Windows/Linux 由发布流水线构建，需在对应平台完成发布前冒烟。

[0.1.0]: https://github.com/tagecode/biu-player/releases/tag/v0.1.0
