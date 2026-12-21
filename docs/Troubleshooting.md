# BiuPlayer 故障排查

按“现象 → 检查 → 处理”的顺序组织。多数运行问题先看“设置 → 数据”中的数据目录，或导出诊断包；路径默认值见 [UserGuide.md](UserGuide.md#91-数据目录)。

## 1. 启动相关

### 应用启动后停在加载页 / 提示“启动未成”

1. 检查数据目录是否可写、磁盘是否已满。默认目录：macOS `~/Library/Application Support/BiuPlayer`，Windows `%APPDATA%\BiuPlayer`，Linux `~/.config/BiuPlayer`；便携版为可执行文件旁的 `data/`。
2. 打开 `logs/main.log` 查看初始化错误。
3. 若 `config.json` 损坏，应用会把坏文件重命名为 `config.json.corrupt-*` 并用默认配置启动；需要恢复旧设置时可从备份手动取回。
4. 若 `library.db` 损坏，应用会把坏文件重命名备份（`library.db.corrupt-*`）并以空库启动；不会静默丢失原文件。
5. 若 `library.db` 来自旧的不兼容开发版本（没有 `user_version` 且 schema 不匹配当前版本），应用会把它重命名为 `library.db.legacy-*` 并新建空库；旧文件保留在数据目录中，可手动备份或重新加入曲库。
6. 检查应用版本/Node/Electron 是否匹配构建要求，重新安装依赖见 [BuildGuide.md](BuildGuide.md)。

### 窗口关闭后程序仍在运行

“设置 → 常规”中的“关闭到托盘”默认关闭。启用后，标题栏关闭按钮只隐藏窗口；请使用托盘菜单的“退出”或系统退出（macOS 的 ⌘Q）。Windows 安装器可选择开机启动（默认关闭），应用内没有单独开关；便携版不会写入开机启动项。

如果不想保留托盘图标：在“设置 → 常规”关闭“关闭到托盘”，然后正常关闭窗口。

### 再次启动出现两个窗口

应用使用单实例锁，第二次启动应把参数交给已有实例。若确实出现两个窗口：确认两次启动使用同一个数据目录（`BIU_USER_DATA_DIR`、便携模式或安装路径不同都会被视为不同实例）。也可以用“关于”页核对版本，并重装同一渠道的产物。

### 找不到 Electron 二进制（开发或构建）

```bash
pnpm run install:electron
```

如果 pnpm 提示忽略构建脚本，检查 `pnpm-workspace.yaml` 的 `allowBuilds` / `onlyBuiltDependencies` 是否包含 `electron` 与 `electron-winstaller`，然后删除 `node_modules/electron/dist` 并重新 `pnpm install`。Electron 44 不会在 `package.json` 中自动执行下载脚本，本仓库已把安装命令放到 `postinstall`。

## 2. 没有声音 / 音频异常

### 完全没有声音

按顺序检查：

1. 播放栏显示“尚未播放”时，先点击曲目行或播放按钮；确认进度在走、曲目时长正常。
2. “设置 → 音频”选择系统默认设备或一个具体设备。应用默认用系统默认输出。
3. 确认系统音量、应用音量与静音状态；确认没有把某个应用独占给其他播放器。
4. 如果这是测试/自动化环境，确认没有设置 `BIU_AUDIO_NULL=1`。该变量会强制使用 null 输出后端，界面会正常播放但不产生真实声音。
5. 检查 `logs/main.log` 是否出现引擎启动失败、`device-lost`、`fallback` 或 `decodeError`。
6. 开发环境确认 `engine/build/biu-audio-engine` 存在且可执行；重新运行 `pnpm run build:engine`。如果设置了 `BIU_ENGINE_PATH`，确认路径正确。
7. Linux 需要 ALSA 或 PulseAudio/PipeWire 兼容层；缺少系统库时先安装（例如 `libasound2`、`libpulse0`）。macOS 需允许应用访问音频输出；未签名的测试构建可能被系统隐私设置影响。

当前引擎是共享模式输出，不支持独占/WASAPI/CoreAudio hog/ASIO；不能期待它绕过系统混音器。DSD、APE、WMA、Opus 等不在 0.1.0 播放范围。

### 播放自动跳过 / 提示播放失败

- 曲目损坏、截断、扩展名与实际内容不符，或格式不在支持范围内会被跳过。当前会尝试连续跳过，超过限制后停止并显示错误。
- 检查文件能否用其他播放器播放；重新编码/修复文件后再扫描。日志中会记录 `decodeError`。
- 缺失文件会显示为警告标记；文件移动后路径变化，重新扫描会更新状态。
- 如果同类文件全部失败，优先检查引擎二进制是否存在、架构是否匹配（例如把 arm64 引擎放进了 x64 包）。

### 设备切换或拔掉耳机后没有恢复

引擎会回退到系统默认设备并发出 `device-lost`/`fallback` 事件；播放栏顶部会出现提示。打开“设置 → 音频”刷新设备列表并重选输出设备。若确认系统有默认设备但应用列表为空，检查日志中的引擎启动错误并重新启动应用。

## 3. 曲库与扫描

### 添加了文件夹但曲库为空

1. 确认文件夹内有支持的音频扩展名且文件可读；以 `.` 开头的隐藏文件默认跳过，可在“设置 → 曲库”关闭“忽略隐藏文件”。
2. 看扫描状态：显示“扫描完成”但数量为 0，通常是权限、空目录或全部文件解析失败；问题计数会在扫描状态中显示。
3. 查看 `logs/main.log` 中的扫描错误；重新扫描。
4. 目录不可读时，该目录的“缺失判定”不会被错误标记；修复权限后再扫描。
5. 若刚导入的是单个文件，文件的父目录会被登记入库；确认该文件格式在支持列表内。

### 曲目缺失 / 移动后找不到

曲库按文件路径登记，不做自动迁移。移动文件后：

- 重新扫描原目录/新目录；
- 原路径不再存在的曲目会变成缺失状态；找回文件后可恢复；
- 移除文件夹只删除曲库登记，不会删除磁盘文件。

### “导入文件”或拖放没有反应

- 扫描进行中时入口会被禁用；等待扫描完成或取消扫描。
- 拖到歌单区域会加入歌单；拖到其他区域会导入并尝试播放。拖放时确认文件是音频格式。
- 从 OS 拖入依赖 preload 的 `webUtils.getPathForFile`；如果使用了非标准文件传输（例如浏览器中的 DataTransfer 无路径），请改用“导入文件”按钮。
- 菜单/按钮无响应时查看渲染进程日志与 DevTools（开发构建）或 `logs/main.log`（打包构建）。

### 十万曲库滚动卡顿

- 应用对全部音乐与歌单使用虚拟滚动，一次只渲染可视行；不要在开发工具中关闭 JS/CSS 优化或用超大窗口做对照。
- 在普通开发机/打包产物上运行 `pnpm run benchmark` 可复现窗口与滚动数据；若你的设备明显低于参考环境，查看 [Performance.md](Performance.md) 的采样环境。
- 搜索/排序有防抖与分页加载；跳转到未加载的页时会显示骨架行，等待 1 帧左右属于正常现象。

### 搜索不到拼音 / 首字母

- 搜索索引在扫描入库时生成，旧曲目在标签或文件名变化后需要重新扫描。
- 仅对扫描时能解析出的标题/艺术家/专辑等字段建立搜索文本；文件标签为空时以文件名兜底。
- 中文拼音检索依赖 `pinyin-pro`，只覆盖汉字；纯英文/数字按普通不区分大小写文本匹配。

## 4. 歌词

### 播放了歌曲但没有歌词

- 需要与音频同目录、同主文件名、扩展名 `.lrc`（大小写不敏感）；例如 `track.flac` → `track.lrc`。
- 文件必须包含可识别的时间标签（`[mm:ss.xx]`）；仅有文本或没有时间标签不会显示同步歌词。
- 验证编码：应用会自动检测 UTF-8/UTF-16/GBK/GB18030/Big5；如果文件包含混合编码/损坏字节，尝试用文本编辑器明确另存为 UTF-8。
- 不读取音频文件内嵌歌词，也不访问在线歌词源。

### 歌词不滚动或与时间不一致

- 关闭了“设置 → 歌词 → 同步滚动”时会停止高亮与自动滚动，点击行仍会跳转。
- 播放位置事件约 200ms 一次，面板在播放时按 50ms 插值显示，存在百毫秒级误差是预期行为；若整体歌词偏移，可在 `.lrc` 中调整 `[offset:]`。
- 歌词只有增强格式（逐字）而缺少行级时间时可能无法高亮；用标准 LRC 行时间重新导出。

### 歌词读取失败

检查文件权限、编码和大小。读取错误会显示在歌词面板中，不影响音频播放。命令行/自动化测试下，`BIU_USER_DATA_DIR` 只改变数据目录，不会改变歌曲旁 `.lrc` 的查找位置。

## 5. 歌单与队列

### 歌单里重复添加，或添加数量不对

同一首歌（同一曲库 `track.id`）在同一歌单内只保留一份。一次添加里的重复项、已在歌单内的项会被跳过，并在提示中显示 added/duplicates/missing。如果曲库中不存在对应条目，不会被加入；歌单不复制音频文件，只存曲目 ID。

### 拖动排序不可用

- 只有手动顺序且没有搜索过滤时才可以拖动；切换排序、搜索或离开手动顺序后，拖动被禁用。
- 歌单可以拖动排序；在侧栏跨歌单拖动不会复制曲目，只调整侧栏中歌单的顺序。
- 删除后有短暂“撤销”提示；撤销只恢复最近一次删除的条目。

### 清空队列后播放没有回到列表

清空队列只移除“接下来播放”的队列条目。正在播放的曲目当前仍在声明的列表队列中：清空后，当前曲目继续直到结束，随后按当前列表继续（或按当前模式停止/循环）。若希望立刻从列表切歌，请使用播放栏或点击曲目。

### 队列里的歌重新启动后消失

队列会保存“接下来播放”的条目（`queue_items` 表），重启后恢复；但若队列项因文件缺失而无法加载，会被过滤。若仍异常，检查数据目录是否被切换、是否在测试中用不同 `BIU_USER_DATA_DIR` 启动，以及数据库是否被外部清理。

## 6. 设置、语言与主题

### 改语言后仍有中文

- 所有用户可见文本应在切换语言后即时刷新；如果是第三方/浏览器原生菜单（系统窗口菜单、原生右键菜单）可能未完全本地化。当前没有原生应用菜单。
- 如果某处按钮仍残留旧语言，可能是列表缓存或未重新渲染的标签；尝试切换视图或重启。确认为 bug 时请导出诊断包并记录操作路径。
- 语言字典只含简体中文、繁體中文、English；缺省回退顺序为目标语言 → English → 简体中文 → key。

### 关闭到托盘后找不到应用

点击系统托盘的 BiuPlayer 图标恢复窗口，或使用托盘菜单“显示主窗口”。在 macOS 菜单栏/Windows 系统托盘区域查找；如果被系统“隐藏托盘图标”设置折叠，先取消折叠。退出应用不是关闭窗口，使用托盘菜单“退出”。

### 恢复默认设置后数据丢了

“恢复默认设置”保留曲库目录、歌单与数据库内容，仅重置设置（保留窗口位置/大小与当前曲库视图）。如果发现曲库消失，确认没有被误删“设置 → 曲库”的文件夹；移除文件夹只移除登记、不删文件。彻底删除数据需要退出应用后删除数据目录。

### 诊断导出失败

确认数据目录可写、磁盘有空间。导出文件写入 `<数据目录>/diagnostics/`；失败文本会显示在“设置 → 数据”。如果启用“脱敏路径”，输出中的用户路径会变为 `<app-data>`/`~`；关闭后保留完整路径。诊断包不包含数据库或音频文件，只包含报告、配置、日志与崩溃摘要。

## 7. 开发、测试与构建

### `pnpm install` 提示被忽略的构建脚本

Electron 44 与 `electron-winstaller` 需要显式允许构建。检查 `pnpm-workspace.yaml` 的 `allowBuilds` / `onlyBuiltDependencies`，并执行 `pnpm install`；`electron-winstaller@5.4.0` 的 postinstall 失败会令安装退出码非零。见 [BuildGuide.md](BuildGuide.md)。

### 测试浏览器/Electron 启动失败

- E2E 使用 Playwright 的 `_electron.launch`，需要先 `pnpm run build` 或让 `test:e2e` 自行构建。Linux 无显示器环境使用 `xvfb-run -a`；容器/root 环境设置 `BIU_E2E_NO_SANDBOX=1`。
- 测试环境会把 `ELECTRON_RUN_AS_NODE` 从子进程环境中移除，并设置 `BIU_AUDIO_NULL=1`；不要在测试启动时保留 `ELECTRON_RUN_AS_NODE=1`。
- 失败时查看 `test-results/` 下的 trace、截图和 `error-context.md`；CI 会作为 artifact 上传。
- 如果某个测试使用的视口/语言/主题被上一个测试改变，优先怀疑全局设置或用户数据目录未隔离；E2E helper 会为每个测试创建临时数据目录。

### 引擎构建找不到 FFmpeg

- 开发构建运行 `pkg-config --modversion libavformat libavcodec libavutil libswresample`；安装对应的 `-dev` 包（Linux）或 Homebrew FFmpeg（macOS）。
- 发布构建使用 `engine/scripts/build-ffmpeg.sh` 生成的 `engine/third_party/ffmpeg/out`，把它的 `lib/pkgconfig` 加入 `PKG_CONFIG_PATH` 后再配置 CMake。
- 引擎链接失败时检查 `engine/build/CMakeCache.txt` 中 `PKG_CONFIG_EXECUTABLE` 与架构。

### 打包后提示找不到引擎 / 引擎无法启动

- 打包前必须存在 `engine/build-static/biu-audio-engine`（Windows 为 `.exe`）；`pnpm run build:engine` 生成的是 `engine/build/`，不会被 `electron-builder.yml` 收录。
- 检查产物内 `Resources/engine/` 是否有引擎；macOS 上位置是 `BiuPlayer.app/Contents/Resources/engine/`，Linux/Windows 在 `resources/engine/`。确认可执行权限（macOS/Linux）。
- 检查打包架构与引擎架构一致；macOS arm64 包不能用 x64 引擎。
- Linux AppImage 需要 FUSE 2；请安装对应发行版包，或解包 AppImage 运行。

### macOS 提示应用已损坏 / 无法验证开发者

当前产物未签名/未公证。确认来源可信后，在系统设置 → 隐私与安全性允许打开，或执行 `xattr -dr com.apple.quarantine /Applications/BiuPlayer.app`。这只会移除下载隔离属性，不会验证签名。

### 打包产物过大

`electron-builder.yml` 已限制 Electron locale 为 en-US / zh-CN / zh-TW，并通过 asar/按需加载控制体积。如果体积异常，检查 `engine/build-static` 是否包含额外的 FFmpeg 静态库、是否误把 `dist/`/测试夹具/源码打进去。0.1.0 macOS dmg 参考大小约 132MiB（138,326,901 字节）。

### 性能基准失败

基准与环境有关：运行前关闭其他重负载应用；使用 `pnpm run benchmark`（会先构建）并查看 `docs/benchmarks/benchmark-<platform>-<arch>.json` 原始数据。内存口径：macOS 用 `footprint`，Linux 用 `smaps_rollup` 的 PSS，Windows/其他回退为 Electron 工作集；空闲内存需在启动后稳定 60 秒再读。`BIU_E2E_EXECUTABLE` 可指定打包后的可执行文件以测发布产物。若只是单个断言波动，先在相同机器连续跑两次确认；不要把 CI 负载高时的结果当作稳定基线。

## 8. 收集信息

```bash
# 当前版本与提交
git rev-parse --short HEAD
pnpm list --depth 0 | head

# 引擎状态
pnpm run test:engine

# 关键测试
pnpm run typecheck
pnpm run test:unit

# 打包产物内的引擎
find dist -name 'biu-audio-engine*' -print
```

如要提交 bug，请附：操作系统/架构、安装或构建方式、从启动到问题的步骤、是否使用 null 后端/便携/测试环境、日志尾部与诊断包路径。不要直接上传含隐私路径的诊断包；默认开启“脱敏路径”。
