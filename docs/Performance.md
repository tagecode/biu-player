# 性能基准报告

> 本文件是 `0.1.0` 的 T3-04 最终基准记录，同时保留 T2-16 的阶段性采样。  
> 自动化入口：[tests/benchmark/benchmark.spec.ts](../tests/benchmark/benchmark.spec.ts)、[tests/benchmark/soak.spec.ts](../tests/benchmark/soak.spec.ts)。  
> 原始数据：[benchmark-darwin-x64-packaged.json](benchmarks/benchmark-darwin-x64-packaged.json)、[scan-100000-darwin-x64.json](benchmarks/scan-100000-darwin-x64.json)、[package-size-darwin-x64.json](benchmarks/package-size-darwin-x64.json)、[soak-darwin-x64.json](benchmarks/soak-darwin-x64.json) 与 [soak-darwin-x64.jsonl](benchmarks/soak-darwin-x64.jsonl)。

## 1. 结论

当前 macOS x64 打包产物的基线满足 0.1.0 的启动、内存、CPU、搜索、十万曲库滚动、扫描和包体目标；测量使用 **null 音频后端**，不代表真实 CoreAudio/WASAPI/ALSA 硬件路径。8 小时长稳已通过（480 样本、28,800 秒，结束仍 `playing`，内存无增长，详见 §5）；Windows/Linux 与真实声卡/三种音频后端尚未在本机测量，需按第 6 节在人工 RC 中补齐。`pnpm run benchmark` 会把本次原始数据写入 `docs/benchmarks/`，并保留开发构建与打包构建两份结果。

## 2. 环境

| 项目            | 值                                                                                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 日期            | 2026-12-21（UTC+08:00）                                                                                                                              |
| 平台            | macOS 26.5.1 / Darwin 25.5.0，x86_64                                                                                                                 |
| 机器            | Intel Core i7-9750H，12 逻辑核，16GB 内存                                                                                                            |
| 应用版本        | 0.1.0                                                                                                                                                |
| Electron / Node | Electron 44.13.3 / Node 24.21.0                                                                                                                      |
| 打包            | electron-builder 26.18.0；macOS `dmg`，未签名/未公证                                                                                                 |
| 测量对象        | `dist/mac/BiuPlayer.app/Contents/MacOS/BiuPlayer`（由 `BIU_E2E_EXECUTABLE` 指定）                                                                    |
| 音频后端        | `BIU_AUDIO_NULL=1`（null 输出，无物理声卡输出）                                                                                                      |
| 曲库夹具        | 100,000 条种子曲目 + 1 个 120 秒 44.1kHz/16-bit/立体声 WAV；扫描场景另生成 10,000 个 0.02 秒 8kHz 单声道 WAV；可选 10 万文件规模（`BIU_SCAN_FILES`） |

测量口径：

- **启动**：从发起 Electron 进程到 `app-shell` 可见（冷启动为首次空数据目录，热启动为同一空库再次启动）；100k 首次曲目为从启动到首行曲目可见。
- **内存**：macOS `footprint` 对 Electron 主进程树（main + renderer + GPU + utility + 引擎子进程）的 `phys_footprint` 求和；空闲内存在校验启动后等待 60 秒再读，避免启动期缓存抖动。Windows/其他平台自动回退为工作集口径。
- **CPU**：引擎进程使用 `ps` 采样；Electron 使用 `app.getAppMetrics()` 合计。二者分开列出，不相互包含。
- **搜索**：预热 1 次后采样 5 次取中位数；包含 `queryTracks` 的 count 与当前页查询。
- **滚动**：已加载页内连续 180 帧 `requestAnimationFrame`，用 `PerformanceObserver` 记录 >50ms 的 long task；采样前有预热。
- **扫描**：记录从 `startScan` 到完成事件的墙钟时间，并核对 filesScanned/tracksFound/errors。

## 3. NFR 对照

| 需求          | 目标                                                                | macOS x64 打包结果                                                                                                            | 结论                                    |
| ------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| NFR-01 启动   | 冷启动 <3s；10 万曲库 <3s（首屏）/<4s（可操作）；三平台 10 次中位数 | 空库冷启动 **1.17s**、热启动 **1.18s**；10 万库首屏 **1.37s**、首个曲目 **2.16s**                                             | 单次样本通过；10 次中位数待 CI/复测补齐 |
| NFR-02 内存   | 空闲 <300MB；播放 <450MB；10 万曲库 <700MB                          | 空闲 **295.8MB**；典型播放 **282.1MB**；10 万曲库加载 **390.1MB**、播放中 **478.5MB**                                         | 通过（见下方说明）                      |
| NFR-03 CPU    | 播放 44.1k/16-bit 时音频引擎 <3%                                    | 引擎 **0.6%**（典型播放）/ **0.5%**（10 万曲库播放）；Electron 播放合计 **0.58%**                                             | 通过                                    |
| NFR-04 流畅度 | 大列表滚动/动画 60fps，无持续掉帧                                   | 平均帧间隔 **16.66ms**（≈60fps），P95 **18.6ms**，最大 **19.2ms**，long task **0**                                            | 通过                                    |
| NFR-05 搜索   | 10 万曲库搜索 <100ms                                                | 分页列表 **31.9ms**、标题召回 **75.1ms**、艺术家召回 **70.9ms**；艺术家分组 **12.6ms**                                        | 通过（中位数）                          |
| NFR-06 扫描   | 10,000 文件扫描 <60s                                                | **4.80s**，filesScanned=10,000、tracksFound=10,000、errors=0                                                                  | 通过（本地合成夹具）                    |
| NFR-08 长稳   | 24h 稳定，无内存泄漏（M2 目标；T3-04 先执行 8h）                    | 8 小时长跑 **通过**：480 样本、28,800 秒，结束仍 `playing`；Electron 内存 435.6→331.0MB（峰值 455.8MB），引擎 RSS 6.87→4.35MB | 通过（8 小时；24 小时属 M2）            |
| NFR-11 包体   | Windows 安装包/zip、macOS dmg <150MB                                | macOS dmg **138,326,901 字节（约 131.9MiB）**；Windows 本机 zip **148,755,670 字节（148.76MB）**、NSIS **117,321,197 字节**   | macOS 与本机 Windows 通过；Linux 待测   |

> NFR-02 的“典型播放”使用 120 秒 WAV 播放 60 秒以稳定；10 万曲库播放中数据会高于典型值，但仍低于 700MB。空闲内存 295.8MB 距离 300MB 目标只有约 1.4% 余量，后续若增加常驻资源必须重新测量。  
> NFR-01 的官方口径要求三平台各 10 次取中位数；本次是 macOS 单次样本，不能替代正式验收。  
> F-LIB-02 的 10 万文件规模另做 opt-in 实测：开发构建下 **33.19s** 完成 100,000 文件入库、errors=0，暂停/恢复 **302ms**，最大帧间隔 **87.9ms**；详见 §4.5。

## 4. 明细

### 4.1 启动

| 场景                 |      耗时 |
| -------------------- | --------: |
| 首次空库（冷）       | 1,168.5ms |
| 同空库再次启动（热） | 1,184.1ms |
| 10 万曲库可见首屏    | 1,367.1ms |
| 10 万曲库首行可见    | 2,157.8ms |

空数据目录和 10 万曲库均从临时 `BIU_USER_DATA_DIR` 启动；10 万曲库通过 `seedLibrary()` 直接写入 SQLite，避免扫描时间污染启动测量。

### 4.2 内存

| 阶段               | footprint |   目标 |
| ------------------ | --------: | -----: |
| 60 秒空闲（空库）  |   295.8MB | <300MB |
| 典型播放 60 秒     |   282.1MB | <450MB |
| 10 万曲库加载      |   390.1MB | <700MB |
| 10 万曲库 + 播放中 |   478.5MB | <700MB |

macOS `footprint` 把引擎子进程也计入主进程树；引擎自身 RSS 约 6.8MB。开发构建的空闲数据为 281.8MB；打包构建的差距来自不同测量轮次的随机波动和打包 app 的额外资源。

### 4.3 十万曲库 + 搜索

| 查询                       | 中位数 |    命中 |
| -------------------------- | -----: | ------: |
| 分页列表（limit 500）      | 31.9ms | 100,000 |
| 标题搜索（`Track 054321`） | 75.1ms |       1 |
| 艺术家搜索（`E2E Artist`） | 70.9ms | 100,000 |
| 艺术家分组                 | 12.6ms |    1 组 |

搜索中位数为 5 次采样并预热 1 次。

### 4.4 滚动

- 180 帧滚动采样：平均 **16.66ms**、P95 **18.6ms**、最大 **19.2ms**。
- `PerformanceObserver` 统计的 long task **0**。
- 说明：虚拟列表使用固定行高 60px + 外层滚动容器，滚动时只更新可视范围附近的行；`MainPanel` 不再订阅整个扫描进度对象。

### 4.5 文件扫描

**1 万文件基线（打包构建）**

| 指标                          |            结果 |
| ----------------------------- | --------------: |
| 添加目录                      |           5.3ms |
| 扫描总耗时                    |       4,803.5ms |
| 文件数 / 入库曲目             | 10,000 / 10,000 |
| 错误数                        |               0 |
| 扫描结束时 Electron footprint |         430.3MB |

扫描夹具是 10,000 个极短 WAV；真实混合格式、慢磁盘与标签密集目录会更慢。目标上限是 60 秒。

**10 万文件规模（opt-in，开发构建）**

- 命令：`BIU_SCAN_FILES=100000 pnpm exec playwright test -c playwright.benchmark.config.ts -g "configurable large library"`（运行前先执行 `pnpm run build`）。测试通过为短 WAV 创建硬链接生成 100,000 个文件，验证扫描进度、暂停/恢复、rAF 帧间隔与最终入库数。
- 结果：filesScanned=100,000、tracksFound=100,000、errors=0；总耗时 **33,188.6ms**（含约 302ms 暂停），1,980 帧内最大帧间隔 **87.9ms**；扫描结束时 Electron footprint **526.4MB**。
- 原始数据：[scan-100000-darwin-x64.json](benchmarks/scan-100000-darwin-x64.json)。该次测量使用开发构建与 null 音频后端，且在 8 小时 soak 并行运行期间采样；发布前可在安静环境用打包产物复测。
- 说明：`BIU_SCAN_FILES` 未设置时该测试自动跳过，默认 `pnpm run benchmark` 仍只跑 1 万文件基线，避免常规基准耗时翻倍。

### 4.6 CPU

- 典型播放：引擎 **0.6%**；Electron 进程合计在该轮读取为 **0**（采样窗口内低于显示分辨率，以 JSON 为准）。
- 10 万曲库播放：引擎 **0.5%**、Electron 合计 **0.575%**。
- 以上为 null 音频后端下的软件解码与播放状态轮询；真实输出路径、独占缓冲和低延迟设置会改变 CPU 结果。

### 4.7 包体

| 产物                      |                         大小 |
| ------------------------- | ---------------------------: |
| macOS x64 dmg             | 138,326,901 字节（131.9MiB） |
| `app.asar`                |              31,930,214 字节 |
| `engine/biu-audio-engine` |               2,267,792 字节 |

打包只保留 en-US / zh-CN / zh-TW 三套 Electron locale（12 个 `.lproj` 目录），并在生产环境启用 `--disable-oop-rasterization`、`--disable-accelerated-2d-canvas`；这些选项仅用于抵消 2D/列表渲染的常驻内存开销。包体尺寸见 [package-size-darwin-x64.json](benchmarks/package-size-darwin-x64.json)。

## 5. 长稳测试

- 配置：20,000 条种子曲目 + 30 秒 WAV，`repeat-one` 单曲循环；默认运行 8 小时，每 60 秒写入一行 JSONL 到 `docs/benchmarks/soak-<platform>-<arch>.jsonl`，结束后写汇总 JSON。
- 75 秒冒烟（`BIU_SOAK_SECONDS=70`，每 15 秒采样）通过：Electron 内存 454.9MB → 426.3MB，峰值 454.9MB；引擎 RSS 10.80MB → 10.88MB；结束时仍在 `playing`。
- 8 小时最终运行已完成（2026-12-20 19:58:54 UTC 启动，运行 28,800 秒）：480 个样本、结束状态 `playing`；Electron 总内存 **435.6MB → 331.0MB**（峰值 455.8MB），引擎 RSS **6.87MB → 4.35MB**。测试的内存增长断言通过（final − initial < max(100MB, 35% initial)）；采样文件与汇总见 [soak-darwin-x64.jsonl](benchmarks/soak-darwin-x64.jsonl) / [soak-darwin-x64.json](benchmarks/soak-darwin-x64.json)。该结果使用 null 音频后端，且测试过程每 20 个样本会执行一次曲库搜索与滚动；24 小时长稳属于 M2。

## 6. 限制与待补

- 启动/内存/CPU/搜索/列表/扫描/8h soak 仍只有 macOS x86_64 数据；macOS arm64、Windows x64、Linux x64 的这些指标尚未按同一口径采集。Windows 包体已在本机补测，Linux 包体仍待测。
- 仓库中没有独立的 M0 出口报告；Mvp T0-10 的“三平台各播放一首无损”与 Mvp §6.3 的三平台 10 次中位数未归档，仍列入 T3-09 人工 RC。本报告只是 macOS x64 + null 后端的基线。
- 音频后端为 null，未测试真实 CoreAudio / WASAPI / ALSA 输出、独占模式、位完美与 DoP；这些不在 0.1.0 的 P0 范围，但 T3-04 的“播放时 CPU”需在发布前用真实设备抽样确认。
- NFR-01 的“10 次取中位数”未完成；本次只采集了单次代表性样本。
- 8 小时长稳已通过（见 §5）；24 小时长稳属于 M2。
- 10 万文件扫描为开发构建、且与 8 小时 soak 并行采样；尚未用打包产物在安静环境复测。
- Windows 包体为本机 2026-12-24 重建：便携 zip 148,755,670 字节，NSIS 117,321,197 字节，均低于 150MB。该 zip 已去掉非当前平台的 `better-sqlite3` 预编译文件。最终 GitHub Release（run `51610831355`，tag `v0.1.0` @ `4cb169c`）的 Windows zip 为 149,043,991 字节、NSIS 为 117,660,272 字节。Linux AppImage/deb/rpm 仍未在本机产出（仅在 CI 打包与冒烟）。
- 曲线对比与设备差异应以 `docs/benchmarks/` 的原始 JSON 为准，不要只引用本文件的汇总值。

## 7. T2-16 阶段性采样（历史）

T2-16 曾用 `tests/e2e/performance.spec.ts` 在开发构建（100,000 曲库 + 30 秒 WAV）上得到：滚动平均 16.59ms、P95 18.50ms、最大 18.90ms；引擎 CPU 0.80%、Electron 合计 0.62%；10 万库内存 495.1MB。该阶段未使用打包产物，也不包含后续的 60 秒稳定口径；正式结果以本文件 §3–§4 的 T3-04 数据为准。
