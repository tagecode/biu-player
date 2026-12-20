# 安全审计（MVP / T3-03）

- 审计日期：2026-12-21
- 适用范围：BiuPlayer v0.1.0 MVP，主进程、preload、renderer、IPC、文件访问、网络、依赖与打包配置
- 审计依据：`docs/Prd.md`、`docs/Mvp.md` 的 T3-03 与 `docs/FeatureList.md` 的安全相关条目
- 复现命令：`pnpm run lint && pnpm run audit:network && pnpm run audit:deps && pnpm run audit:licenses && pnpm run typecheck && pnpm run test:coverage && pnpm run test:e2e`

## 1. 结论

MVP 安全基线通过：未发现高危或严重依赖漏洞，未发现远程代码执行、任意文件写入或不受控外联入口。剩余 4 个 moderate 级依赖公告全部来自开发期工具链（electron-builder 的传递依赖），不进入运行时安装包；生产依赖审计为 0。

存在两项已知的接受风险：

- 4 个开发期 transitive moderate 公告（`minimatch` ×2、`glob` ×1、`semver` ×1），见 §6。它们只影响构建工具链，不能用 `--prod` 审计复现。
- 本 MVP 不做代码签名与公证，正式分发前仍需补齐发行签名方案。

## 2. 浏览器与渲染进程

| 控制项           | 实现与证据                                                                                                                                                                                                                                                                                                          | 结果 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 上下文隔离       | `src/main/window.ts` 的 `webPreferences.contextIsolation = true`；E2E `app.spec.ts` 验证 preload 只暴露 `window.biu`                                                                                                                                                                                                | 通过 |
| 沙箱与 Node 隔离 | `sandbox = true`、`nodeIntegration = false`、`webviewTag = false`、`allowRunningInsecureContent = false`                                                                                                                                                                                                            | 通过 |
| 最小 preload     | `src/preload/index.ts` 只暴露 `app`、`config`、`window`、`dialogs`、`files`、`library`、`playback`、`playlist`、`lyrics` 白名单 API                                                                                                                                                                                 | 通过 |
| 生产 CSP         | `src/renderer/index.html` meta 与 `src/main/security/session.ts` 响应头均在生产模式启用 `script-src 'self'`、`connect-src 'none'`、`object-src 'none'`、`base-uri 'none'`/`'self'`、`form-action 'none'`/`'self'`、`frame-ancestors 'none'`；仅 `style-src` 保留 `'unsafe-inline'` 以兼容 React/Tailwind 运行时样式 | 通过 |
| 开发期 CSP 边界  | `electron.vite.config.ts` 的 `developmentCspPlugin` 只在 Vite serve 阶段放行本机 HMR/WebSocket；生产构建不启用                                                                                                                                                                                                      | 通过 |
| 弹窗与导航       | `src/main/window.ts` 的 `setWindowOpenHandler` 一律 deny，`will-navigate` 拦截非当前 URL，`will-attach-webview` 拒绝；仅 https 链接交系统浏览器                                                                                                                                                                     | 通过 |
| 权限             | `src/main/security/session.ts` 拒绝所有 permission request/check                                                                                                                                                                                                                                                    | 通过 |
| E2E 安全回归     | `tests/e2e/network-security.spec.ts`：外网 fetch 被拒绝、geolocation 为 denied、动态 inline script 不执行、`window.open` 的 javascript/file/data 目标被拒、跨源导航不生效                                                                                                                                           | 通过 |

## 3. IPC、路径与外部 URL

- IPC 通道集中在 `src/shared/ipc.ts`，主进程在 `src/main/ipc/register.ts` 注册并做参数校验；共享校验逻辑位于 `src/main/ipc/validation.ts`。
- `parseDirectoryList` 最多 100 项、`parseImportPaths` 最多 1000 项；路径拒绝空串、含 NUL 字符和超过 4096 字符的输入。
- `tests/unit/ipc-validation.test.ts` 覆盖排序/分页/播放列表查询/ID 列表/查询对象，以及空串、NUL、超长路径攻击用例。
- 文件访问以用户通过系统对话框选择的目录/文件为输入；`LibraryService.importPaths` 与导入/扫描链路对路径做 `realpath`，歌词只读取音轨同目录的候选 `.lrc`/`.LRC`。
- `src/main/security/paths.ts` 提供 `isPathInside`、`assertPathInside`、`isRealPathInside`，并有单元测试。
- 打开系统浏览器必须经过 `isSafeExternalUrl`（只允许 https）；`tests/unit/external.test.ts` 验证 http/file/javascript/data 均拒绝，且仅对安全 URL 调用 `shell.openExternal`。

## 4. 离线与出网

- `src/main/security/network-guard.ts` 在 session 层拦截非本地协议的出站请求；生产模式 CSP 同时禁止 connect。
- 渲染层没有 fetch/XHR/WebSocket/Node net 到外网的功能入口；`scripts/audit-network.mjs` 扫描 `src` 的 82 个源文件，未发现未授权的出网 API。
- 开发模式仅放行本机 Vite dev server 地址，不改变生产 CSP。
- 依赖审计脚本与 CI 检查见 §5。

## 5. 依赖与供应链审计

- Node `24.21.0`，pnpm `11.28.5`，Electron `44.13.3`，`electron-builder` 实际安装 `26.18.0`。
- 初始 `pnpm audit --json` 结果：high 21、critical 0、moderate 5。21 个 high 均来自 `electron-builder` 打包链中的 `tar@7.5.24`。
- 处理方式：在 `pnpm-workspace.yaml` 的 overrides 将 `tar` 固定为 `8.1.10`，重新安装后执行构建与 `electron-builder --mac dir --x64` 打包验证成功；该 override 只影响开发期打包工具链，不进入应用运行时。
- 当前结果：
  - `pnpm run audit:deps`（`pnpm audit --audit-level high`）：exit 0，0 high / 0 critical，4 moderate。
  - `pnpm audit --prod`：exit 0，No known vulnerabilities found。
  - `pnpm run audit:licenses`：67 个生产 npm 包、5 种许可证，通过。
- 哈希与版本记录见 `pnpm-lock.yaml`；CI 执行 `pnpm run audit:deps` 与 `pnpm run audit:licenses`。

## 6. 剩余开发期依赖公告

以下 4 项均标记为 dev dependency，不随应用运行时发布：

| 公告                                                                                                         | 模块      | 受影响的传递链路                                         | 当前处理                                                |
| ------------------------------------------------------------------------------------------------------------ | --------- | -------------------------------------------------------- | ------------------------------------------------------- |
| [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) minimatch globparts amplification   | minimatch | electron-builder / app-builder-lib / @electron/universal | 待 electron-builder 工具链升级后复核；修复版本 >=11.0.1 |
| [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) minimatch escape output mismatch    | minimatch | 同上                                                     | 待工具链升级后复核；修复版本 >=11.0.8                   |
| [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) glob absolute ignore pattern bypass | glob      | @electron/asar（打包资源遍历）                           | 待工具链升级后复核；修复版本 >=14.0.6                   |
| [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) semver ReDoS in range parsing       | semver    | electron-builder 依赖解析                                | 待工具链升级后复核；修复版本 >=7.8.6                    |

风险判定：这些公告触发条件是攻击者可控的路径/版本输入，而当前构建在本机执行、输入来自受信任的仓库配置；未被应用运行时引用。CI 以 `--audit-level high` 为阻断门槛，moderate 项记录在此并在工具链升级时重新审计。

## 7. 自动化验证记录

- 单元测试：25 个文件、134 项通过（含 `external.test.ts`、`session-security.test.ts`、`ipc-validation.test.ts`、`network-guard.test.ts`、`paths.test.ts` 等安全专项）。
- 覆盖率：核心逻辑全文件 85.55% statements / 78.24% branches / 86.19% functions / 86.94% lines（`pnpm run test:coverage`）。
- E2E：31 项通过（`pnpm run test:e2e`），其中 2 项为网络/权限/CSP/导航安全用例。
- 静态检查：lint、i18n 扫描、网络审计、依赖审计、许可证审计、typecheck 全部通过。
- 引擎：本轮未修改引擎代码；最近一次 CTest 2/2 通过（`pnpm run test:engine`）。

## 8. 发布前仍需处理

- 补齐 Windows/macOS 代码签名与 macOS 公证（当前不签名、不公证）。
- 在 CI 之外的实际 Windows/Linux 安装包上复测安全基线；本次自动化验证环境为 macOS x64 + Linux CI。
- 建立安全公告响应流程：定期运行完整 `pnpm audit`，工具链升级后复核 §6 的 moderate 项。
- 对 FFmpeg 版本与 LGPL 合规材料在每次发版时重新核对；许可清单见 `THIRD_PARTY_NOTICES.md`。
