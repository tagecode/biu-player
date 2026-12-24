# BiuPlayer 0.1.0 发布说明

发布时间：2026-12-24

这是博音音乐播放器（BiuPlayer）的首个版本，聚焦本地优先、离线可用的桌面无损音乐播放体验。0.1.0 对应 MVP 范围，共实现 53 项 P0 功能。

## 下载文件

本版本的发布资源由 `v0.1.0` 标签触发的发布流水线生成：

| 平台                    | 文件                                 |
| ----------------------- | ------------------------------------ |
| Windows x64 安装版      | `BiuPlayer_0.1.0_win64_setup.exe`    |
| Windows x64 便携版      | `BiuPlayer_0.1.0_win64_portable.zip` |
| macOS Intel             | `BiuPlayer_0.1.0_mac_x64.dmg`        |
| macOS Apple Silicon     | `BiuPlayer_0.1.0_mac_arm64.dmg`      |
| Linux x64 AppImage      | `BiuPlayer_0.1.0_linux_x64.AppImage` |
| Linux x64 Debian/Ubuntu | `BiuPlayer_0.1.0_linux_x64.deb`      |
| Linux x64 Fedora/RHEL   | `BiuPlayer_0.1.0_linux_x64.rpm`      |

每个文件都有 SHA-256 校验值，列于 `SHA256SUMS`；`release-manifest.json` 汇总了版本、提交、文件大小与哈希。构建来源由 GitHub Artifact Attestation 记录，可用 GitHub CLI 验证：

```bash
gh attestation verify BiuPlayer_0.1.0_mac_x64.dmg --repo tagecode/biu-player
```

## 本版本包含

- 本地曲库：文件夹/文件导入、增量扫描、七种库视图、拼音与首字母搜索、10 万曲目虚拟滚动。
- 解码与播放：独立 C++ 音频引擎，支持 FLAC、MP3、WAV、M4A/AAC、M4A/ALAC、OGG Vorbis、AIFF；播放/暂停/上一首/下一首/跳转/音量/静音/失败跳过。
- 队列与播放列表：下一首播放、插播、加入队列、队列重排/清空、随机与循环模式、队列持久化；歌单的新建/重命名/复制/删除/加歌/排序/拖拽/多选删除/撤销。
- 歌词：同目录 `.lrc` 自动发现，UTF-8/UTF-16/GBK/Big5 编码探测，同步高亮、自动滚动、点击跳转。
- 宋韵浅色/深色主题与简体中文、繁體中文、English 运行时切换。
- 宋韵「音」印应用图标：纸本圆角方砖、墨绿圆盘、朱砂「音」与青瓷/金色声纹；同时提供 macOS `icns`、Windows `ico`、Linux `png` 与菜单栏模板资产，替换 Electron 默认图标。
- 设置中心、输出设备选择与丢失回退、托盘、关闭到托盘、单实例、文件拖放/外部打开、便携数据目录；Windows 安装器可选注册文件关联与开机启动。
- 无账号、无遥测、无后台出站；日志、崩溃恢复提示与脱敏诊断包导出。

## 修复

- 修复选择非默认输出设备后，播放过程中界面状态可能回落到启动时默认设备的问题。
- 修复关闭窗口时可能出现的 `Object has been destroyed` 未处理异常。
- 启动时自动识别不含版本号的旧版 `library.db`；结构兼容时原地接管，不兼容时备份为 `library.db.legacy-*` 并以新库启动，避免 `table tracks already exists` 导致无法启动。
- 修复 `pnpm dev` 下界面空白：开发环境 CSP 允许 Vite/React Fast Refresh 的内联 preamble 与本机 HMR 连接；生产环境 CSP 保持不变。
- 调整 SQLite 关闭时机：等所有渲染窗口关闭后再关闭数据库，避免退出过程中在途曲库请求报 `The database connection is not open`。
- Windows 上损坏的曲库会先关闭数据库再隔离，避免文件占用导致无法恢复启动。
- Windows 排除目录同时识别 8.3 短路径和长路径，已排除文件夹不会被重新扫描进曲库。
- Windows 可播放路径中含有中文等非 ASCII 字符的音频文件。

## 安装提示

- **未签名构建**：本项目没有 Apple Developer ID / Windows EV 证书。macOS 首次打开可能被 Gatekeeper 拦截，Windows 可能显示 SmartScreen 警告。请先核对 `SHA256SUMS`，再按 [UserGuide.md](UserGuide.md) 的步骤操作。
- **macOS**：Intel 机器使用 x64 文件，Apple Silicon 使用 arm64 文件。
- **Windows**：安装版允许选择目录并创建快捷方式，并可选择注册音频文件关联与开机启动（卸载时清理）；便携 zip 内置 `portable.flag`，解压后运行即可在 `data/` 子目录保存配置和曲库。
- **Linux**：AppImage 在部分发行版需要 FUSE 2；`.deb`/`.rpm` 由系统包管理器处理依赖。

## 已知限制

- 当前只支持共享模式输出；暂不提供独占/位完美输出、Gapless、DSD/ASIO、EQ、CUE 和标签写入。
- 暂不包含插件、用户皮肤包、Winamp2 DSP、内嵌歌词编辑/偏移编辑、在线歌词/封面、自动更新和包管理器分发。
- 不支持 Windows 7 等旧系统；支持范围以系统依赖和 Electron 版本为准。
- 自动化音频回归使用 null 输出后端；真实声卡（CoreAudio/WASAPI/ALSA）行为需要按 [ReleaseProcess.md](ReleaseProcess.md) 在发布前于对应平台复测。

完整边界与后续计划见 [Roadmap.md](Roadmap.md)，变更明细见 [CHANGELOG.md](../CHANGELOG.md)。
