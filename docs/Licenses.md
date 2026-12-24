# BiuPlayer 许可与合规说明

本文是仓库内的许可信息索引，不构成法律意见；正式发布前应由发布方复核分发义务。

## 1. 项目许可

BiuPlayer 应用与引擎源码采用 **MIT License**，全文见仓库根目录 [LICENSE](../LICENSE)。第三方组件仍受各自许可证约束；MIT 不会吸收或覆盖第三方许可。

## 2. 运行时组件与许可

| 组件                                   | 用途                   | 许可                                                         | 仓库位置/说明                                                                    |
| -------------------------------------- | ---------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Electron / Chromium / Node.js          | 桌面运行时             | MIT / BSD-3-Clause / MIT                                     | Electron 分发包自带许可声明                                                      |
| React / Zustand                        | 渲染层与状态           | MIT                                                          | 随 `app.asar` 分发                                                               |
| Radix UI / Tailwind CSS / lucide-react | 无障碍组件、样式、图标 | MIT / MIT / ISC                                              | 随 `app.asar` 分发                                                               |
| better-sqlite3                         | 本地 SQLite 绑定       | MIT                                                          | 生产依赖，随 `app.asar` 分发                                                     |
| music-metadata                         | 标签与音频元数据       | MIT                                                          | 打包进主进程                                                                     |
| pinyin-pro                             | 中文拼音检索           | MIT                                                          | 打包进主进程                                                                     |
| electron-log                           | 本地日志               | MIT                                                          | 生产依赖                                                                         |
| chardet                                | LRC 编码检测           | MIT                                                          | `licenses/chardet.LICENSE`                                                       |
| fflate                                 | 在本机生成诊断 zip     | MIT                                                          | `licenses/fflate.LICENSE`                                                        |
| **FFmpeg 7.1.1**                       | 音频解码               | **LGPL-2.1-or-later**（最小构建，禁用 GPL/nonfree/version3） | 见下文，`licenses/ffmpeg/`                                                       |
| **miniaudio 0.11.26**                  | 输出后端               | Unlicense 或 MIT-0（二选一）                                 | `engine/third_party/miniaudio/LICENSE`、`engine/third_party/miniaudio/README.md` |
| **nlohmann/json 3.12.0**               | 引擎 JSON-RPC          | MIT                                                          | `engine/third_party/nlohmann/LICENSE.MIT`                                        |

更完整、随安装包分发的声明见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。对生产依赖做自动审计：

```bash
pnpm run audit:licenses
```

该脚本读取 `pnpm licenses list --prod --json`，检查许可允许列表以及 FFmpeg 法律文本与 `electron-builder.yml` 中的 `licenses/` 映射。新增/升级依赖后必须重新运行；如有依赖未命中允许列表，应先评估再更新脚本，而不是直接放宽列表。

## 3. FFmpeg 说明

0.1.0 发布构建不链接 Homebrew 或系统 FFmpeg，而是通过 [engine/scripts/build-ffmpeg.sh](../engine/scripts/build-ffmpeg.sh) 从 FFmpeg 7.1.1 源码构建最小静态库（libavformat、libavcodec、libavutil、libswresample），配置参数包含 `--disable-gpl --disable-nonfree --disable-version3`。构建脚本会记录并校验源码 SHA-256：

`733984395e0dbbe5c046abda2dc49a5544e7e0e1e2366bba849222ae9e3a03b1`

- 源码：<https://ffmpeg.org/releases/ffmpeg-7.1.1.tar.xz>
- 法律文本：`licenses/ffmpeg/LICENSE.md`、`licenses/ffmpeg/COPYING.LGPLv2.1`、`licenses/ffmpeg/COPYING.LGPLv3`（随安装包分发）
- `THIRD_PARTY_NOTICES.md` 说明了 FFmpeg 版本、使用的库与静态链接配置。

**发布注意**：静态链接 LGPL 组件时，发布方需要按 LGPL 要求提供可重新链接的构建材料/目标文件或等价机制，并随分发提供源码与许可文本。仓库已提供源码、构建脚本、版本与 SHA，但正式公开分发前应补充可重链接的产物或书面源码/重链接要约，并完成一次许可证复核。项目的自动 license audit 只能检查清单和文件存在，不能替代法律判断。

## 4. 应用内展示

- “设置 → 关于”展示版本、运行时版本、许可清单（Electron/Chromium/Node/React/Zustand/Radix/Tailwind/lucide-react/FFmpeg/miniaudio/nlohmann/chardet/better-sqlite3/music-metadata/pinyin-pro/electron-log/fflate/Noto Serif CJK SC）与项目说明。
- 安装包根目录包含 `LICENSE`、`THIRD_PARTY_NOTICES.md` 和 `licenses/`；`electron-builder.yml` 的 `extraResources` 负责把这些文件放入 `resources/`（Windows/Linux）或 `Contents/Resources/`（macOS）。
- 内置主题不包含第三方字体/图片，纹理由 CSS 生成；应用图标中的「音」字形轮廓来自 Noto Serif CJK SC Black（SIL OFL 1.1，已转为矢量路径），字体软件本身不随应用分发；其余图标资产为本项目设计。

## 5. 更新流程

新增或升级依赖时：

1. 更新 `package.json` / lockfile，记录版本与用途。
2. 运行 `pnpm run audit:licenses`；如新增特殊许可，添加许可证全文到 `licenses/` 并更新 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。
3. 如涉及原生/FFmpeg，重新执行静态构建与引擎测试，确认实际分发内容与声明一致。
4. 更新“设置 → 关于”的应用内许可清单（`src/renderer/src/components/SettingsDialog.tsx`）。
5. 运行 `pnpm run audit:deps`（高危漏洞门禁）和 `pnpm run audit:network`。

当前生产依赖审计无高危/严重漏洞；开发工具链的漏洞单独跟踪，详见 [SecurityAudit.md](SecurityAudit.md)。
