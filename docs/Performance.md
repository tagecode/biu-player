# 性能基准报告

> T3-04 最终基准，2026-12-21。当前平台覆盖：macOS x86_64 本地；Windows、Linux、macOS arm64 及真实音频后端待发布流水线复测。  
> 自动化入口：[tests/benchmark/benchmark.spec.ts](../tests/benchmark/benchmark.spec.ts)、[tests/benchmark/soak.spec.ts](../tests/benchmark/soak.spec.ts)。  
> 原始数据：[benchmark-darwin-x64-packaged.json](benchmarks/benchmark-darwin-x64-packaged.json)、[package-size-darwin-x64.json](benchmarks/package-size-darwin-x64.json)。

## 1. 环境与口径

| 项       | 值                                                                                       |
| -------- | ---------------------------------------------------------------------------------------- |
| 日期     | 2026-12-21                                                                               |
| 系统     | macOS 26.5.1（Darwin 25.5.0），x86_64                                                    |
| 机器     | Intel Core i7-9750H，12 逻辑核，16GB 内存                                                |
| 应用     | BiuPlayer 0.1.0，Electron 44.13.3，`electron-builder --mac dmg --x64` 打包产物（未签名） |
| 构建     | electron-builder 26.18.0；`electronLanguages` 仅保留 `en-US / zh-CN / zh-TW`             |
| 音频后端 | `BIU_AUDIO_NULL=1`（null 输出，非真实声卡）                                              |
| 测量对象 | 打包后的 `dist/mac/BiuPlayer.app`；由 Playwright Electron 启动                           |

- 启动：从 Playwright 发出启动到出现 `app-shell` 为启动耗时；10 万曲库另计时到首行 track 出现。当前报告是单次冷/热启动样本，NFR-01 要求的 10 次中位数尚未执行。
- 内存：macOS `footprint` 的 `phys_footprint` 求和（含主进程、GPU、Tab、Utility、audio-engine 子进程）；括号中的 working set 为 Electron `getAppMetrics()` 的工作集合计。空闲样本先等待 60 秒稳定。内存目标按 footprint 判定。
- CPU：`ps` 采集 `biu-audio-engine` 子进程 CPU；Electron 合计 CPU 来自 `app.getAppMetrics()`。null 后端下主要为解码与 UI 开销。
- 搜索：每个查询预热一次后采样 5 次，表中为中位数（从 Electron 主进程返回的端到端 IPC 时间）。
- 滚动：10 万曲库虚拟列表，先跳到第 50,000 行并等待该行出现，30 帧预热后采样 180 帧，每帧 `scrollTop += 120`；`longtask` 由 `PerformanceObserver` 统计。
- 扫描：10,000 个 0.02 秒/8kHz/单声道 WAV，记录 `addDirectories` 与扫描完成耗时。
- 打包体积：`stat` 读取 DMG 字节数；Electron locale 已裁剪到 3 种语言，lproj 从 275 个降至 12 个。

## 2. 测量结果

### 2.1 启动

| 项                      | 结果  | 目标 |
| ----------------------- | ----- | ---- |
| 空库冷启动              | 1.17s | < 3s |
| 空库热启动              | 1.18s | < 3s |
| 10 万曲库到窗口可操作   | 1.37s | < 4s |
| 10 万曲库到首行曲目可见 | 2.16s | —    |

### 2.2 内存

| 场景                           | footprint | working set | 目标    |
| ------------------------------ | --------- | ----------- | ------- |
| 空库空闲（60s 稳定）           | 295.8MB   | 380.7MB     | < 300MB |
| 典型播放（120s WAV，播放 60s） | 282.1MB   | 416.4MB     | < 450MB |
| 10 万曲库加载                  | 390.1MB   | 417.7MB     | < 700MB |
| 10 万曲库 + 播放               | 478.5MB   | 505.9MB     | < 700MB |
| 10,000 文件扫描后              | 430.3MB   | 467.5MB     | —       |

打包配置中启用了 `disable-oop-rasterization` 与 `disable-accelerated-2d-canvas`（播放器不使用 2D canvas），开启 locale 裁剪。空闲 footprint 距 300MB 目标仅余 4.2MB，仍需在 Windows/Linux 与真实声卡场景复测。

### 2.3 CPU

| 场景             | 引擎子进程 CPU | Electron 合计 CPU | 目标             |
| ---------------- | -------------- | ----------------- | ---------------- |
| 典型播放         | 0.6%           | 0%（快照）        | < 3%（单核折算） |
| 10 万曲库 + 播放 | 0.5%           | 0.58%             | < 3%             |

### 2.4 搜索（10 万曲库）

| 查询                            | 中位数 | 目标    |
| ------------------------------- | ------ | ------- |
| 分页列表（limit=500, offset=0） | 31.9ms | —       |
| 标题 `Track 054321`             | 75.1ms | < 100ms |
| 艺术家 `E2E Artist`             | 70.9ms | < 100ms |
| 艺术家分组                      | 12.6ms | —       |

### 2.5 滚动

| 指标                        | 结果                  | 目标               |
| --------------------------- | --------------------- | ------------------ |
| 帧间隔平均值                | 16.66ms（约 60.0fps） | 约 16.7ms（60fps） |
| 帧间隔 P95                  | 18.60ms               | 无明显掉帧         |
| 帧间隔最大值                | 19.20ms               | 无明显卡顿         |
| 滚动期间 long task（>50ms） | 0                     | 0                  |

### 2.6 扫描

| 项                 | 结果                    | 目标                    |
| ------------------ | ----------------------- | ----------------------- |
| 添加目录           | ~5ms                    | —                       |
| 扫描 10,000 个文件 | 4.80s                   | < 60s                   |
| 结果               | 10,000 tracks，0 errors | 100% 无崩溃、无信息错误 |

### 2.7 安装包

| 产物                               | 大小                           | 目标    |
| ---------------------------------- | ------------------------------ | ------- |
| `dist/BiuPlayer_0.1.0_mac_x64.dmg` | 138,326,901 bytes（131.92MiB） | < 150MB |
| `app.asar`                         | 31,930,214 bytes               | —       |
| `biu-audio-engine`                 | 2,267,792 bytes                | —       |

Windows 安装包/绿色版 zip 与 Linux AppImage/deb/rpm 体积未在本地构建，待 CI 矩阵复测。

## 3. NFR 对照

| NFR             | 结果                                        | 状态                   |
| --------------- | ------------------------------------------- | ---------------------- |
| NFR-01 启动     | macOS 单次样本达标；10 次中位数与三平台未测 | 部分完成               |
| NFR-02 内存     | macOS 打包产物达标（空闲 295.8MB）          | 本机通过，余量小       |
| NFR-03 CPU      | 引擎 0.6%（<3%）                            | 本机通过               |
| NFR-04 界面流畅 | 滚动 16.66ms/帧，0 long task                | 本机通过（null 后端）  |
| NFR-05 搜索     | 75.1ms（<100ms）                            | 本机通过               |
| NFR-06 扫描     | 4.80s/10k（<60s）                           | 本机通过               |
| NFR-08 长稳     | 8 小时 soak 未完成（见 §5）                 | 待完成                 |
| NFR-11 包体     | macOS dmg 131.92MiB（<150MB）               | 本机通过，其他平台待测 |

## 4. 复现

```bash
pnpm run build
pnpm exec electron-builder --mac dmg --x64
BIU_E2E_EXECUTABLE="$PWD/dist/mac/BiuPlayer.app/Contents/MacOS/BiuPlayer" \
  pnpm run benchmark:run
```

Soak（默认 8 小时，60 秒采样）：

```bash
BIU_E2E_EXECUTABLE="$PWD/dist/mac/BiuPlayer.app/Contents/MacOS/BiuPlayer" \
  pnpm run soak:run
```

短时长冒烟可用 `BIU_SOAK_SECONDS=70 BIU_SOAK_SAMPLE_SECONDS=15`；最终报告应使用默认 8 小时结果。`BIU_E2E_EXECUTABLE` 为空时使用本地构建的 Electron 与 `out/`，结果文件后缀会加 `-packaged` 区分。

## 5. 8 小时长稳

脚本：[tests/benchmark/soak.spec.ts](../tests/benchmark/soak.spec.ts)。流程：20,000 条种子曲库 + 30 秒 WAV 以单曲循环播放；每 60 秒记录 Electron / 引擎内存与 CPU 到 `docs/benchmarks/soak-<platform>-<arch>.jsonl`，结束时写汇总 JSON，同时定期执行一次查询、分组与滚动检查。

- 已完成：70 秒短跑（5 个样本，约 1.3 分钟）通过，结果见 `docs/benchmarks/soak-darwin-x64.json` 与 `.jsonl`。
- 待完成：默认 8 小时采样；结束后在本文补充内存增长趋势与最终结论。未完成前不将 NFR-08 标记为通过。

## 6. 限制

- 仅在 macOS x86_64 本机测量；Windows、Linux、macOS arm64 未测。
- 使用 null 音频后端，未验证真实 CoreAudio/WASAPI/ALSA 输出、独占模式和物理设备热插拔对 CPU/内存的影响。
- 当前为空闲/典型播放的单次样本；NFR-01 的 10 次中位数、8 小时 soak 与三平台扫描尚未完成。
- 无签名构建；包体测试不含 Windows 安装器与 Linux 分发包。

## 7. T2-16 历史阶段采样

2026-12-21 早期在未打包的 `out/` 产物上采样（`BIU_AUDIO_NULL=1`）：10 万曲库 + 30 秒 WAV 播放时，滚动帧间隔平均 16.59ms、P95 18.50ms、最大 18.90ms，long task 0，引擎 CPU 0.80%；Electron 工作集 495.1MB。该组数字保留于 [tests/e2e/performance.spec.ts](../tests/e2e/performance.spec.ts) 与 T2-16 提交记录，用于阶段回归对比。
