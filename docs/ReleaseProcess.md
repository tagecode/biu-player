# BiuPlayer 发布流程

本文件定义 `0.1.x` 及后续版本的发布、校验、撤回与重发流程。发布产物只由 Git 标签驱动，不手工上传二进制。

## 1. 发布前条件

发布负责人确认以下条件全部满足：

- `main` 上最近一次 `CI / quality` 与 `CI / windows-unit` 通过（格式化、lint、i18n、网络/依赖/许可证审计、typecheck、单测+覆盖率、构建、E2E，以及 Windows 单元测试）。
- 版本号、变更日志与发布说明已就绪：`package.json#version`、`CHANGELOG.md`、`docs/ReleaseNotes-<version>.md`。
- 静态音频引擎和打包配置通过 `docs/BuildGuide.md` 的验证矩阵。真实声卡、托盘、文件关联等仅本地能验证的项目按 [SecurityAudit.md](SecurityAudit.md)、[TestPlan.md](TestPlan.md) 与本文第 4 节补做冒烟。
- 发布提交、标签创建者、仓库写权限受保护；GitHub 的 Actions 权限允许本工作流申请 `contents: write`、`id-token: write`、`attestations: write`。
- 发布说明中列出的重要限制（未签名、未公证、无自动更新等）已按当前版本重新核对。

## 2. 标签与流水线

版本号使用语义化版本 `X.Y.Z`；发布标签必须为 `vX.Y.Z`，且必须与 `package.json#version` 一致。

```bash
# 在干净、已通过 CI 的 main 提交上
git switch main
git pull --ff-only
git status                                   # 必须干净
pnpm install --frozen-lockfile
pnpm run format:check
pnpm run lint
pnpm run check:i18n
pnpm run audit:network
pnpm run audit:deps
pnpm run audit:licenses
pnpm run typecheck
pnpm run test:unit
pnpm run test:engine
pnpm run build
pnpm run test:e2e

git tag -a v0.1.0 -m "BiuPlayer 0.1.0"
git push origin v0.1.0
```

推送标签会触发 `.github/workflows/release.yml`：

1. **四个构建作业**：Windows x64、macOS x64、macOS arm64、Linux x64。每个作业安装依赖、构建静态 FFmpeg/音频引擎、执行应用构建与 `electron-builder` 打包。
2. **汇总作业**：下载全部平台产物，核对标签/版本/发布说明与 7 个预期产物；生成 `SHA256SUMS` 与 `release-manifest.json`；使用 GitHub OIDC 生成 Artifact Attestation；创建 **Draft** GitHub Release。
3. 发布流水线不会自动公开版本；必须由发布负责人在完成第 4 节校验后手动发布草稿。

正式发布前可用 `workflow_dispatch` 做构建演练（不会创建 Release）：

```bash
gh workflow run release.yml --repo tagecode/biu-player --ref <branch-or-commit>
```

手动触发只执行四个构建作业并保留平台 artifact；`release` 汇总作业只在 tag 触发时运行。演练通过后再在已通过验收的提交上打 tag。Windows 安装器/便携包的专项验证由 `.github/workflows/windows-installer.yml` 执行，验证结果应记入 T3-09 验收记录；Linux 的 deb/rpm/AppImage 冒烟由 `.github/workflows/linux-package-smoke.yml` 执行，使用 dry-run 的 run ID：

```bash
gh workflow run linux-package-smoke.yml --repo tagecode/biu-player --ref main -f run_id=<release-workflow-run-id>
```

构建矩阵与产物名单：

| 平台        | 运行器           | 产物                  |
| ----------- | ---------------- | --------------------- |
| Windows x64 | `windows-latest` | NSIS 安装版、便携 zip |
| macOS x64   | `macos-15-intel` | dmg                   |
| macOS arm64 | `macos-15`       | dmg                   |
| Linux x64   | `ubuntu-22.04`   | AppImage、deb、rpm    |

> 如果组织/仓库的 macOS runner 标签发生变化，先更新 `.github/workflows/release.yml` 的矩阵并走普通 PR，再打标签。不要在没有验证过的 runner 上硬编码新标签。

## 3. 校验草稿

```bash
gh release view v0.1.0 --json assets,isDraft,tagName
gh release download v0.1.0 --repo tagecode/biu-player --pattern '*' --dir release-assets
```

预期草稿包含 9 个资源：7 个平台包 + `SHA256SUMS` + `release-manifest.json`。

```bash
cd release-assets
# Linux / WSL / Git Bash
sha256sum -c SHA256SUMS
# macOS
shasum -a 256 -c SHA256SUMS

# macOS：不仅校验哈希，还要确认 DMG 可挂载（2026-12-21 曾因发布产物重复合并造成哈希正确但镜像损坏）
hdiutil verify BiuPlayer_0.1.0_mac_x64.dmg
hdiutil verify BiuPlayer_0.1.0_mac_arm64.dmg

# 对每个平台包验证构建溯源
gh attestation verify BiuPlayer_0.1.0_mac_x64.dmg --repo tagecode/biu-player
gh attestation verify BiuPlayer_0.1.0_win64_setup.exe --repo tagecode/biu-player
gh attestation verify BiuPlayer_0.1.0_linux_x64.AppImage --repo tagecode/biu-player
```

`release-manifest.json` 应包含同一标签、版本、提交、7 个文件的大小与 SHA-256；`SHA256SUMS` 与下载文件的哈希应一致。若不一致，按第 5 节处理，不要发布。

## 4. 发布前人工验收（T3-09）

每个平台至少在一台真实机器上执行：

- 校验下载文件的 SHA-256 和 Artifact Attestation。
- 安装/解压并启动；确认欢迎/空状态显示、版本号与关于页正确；无未预期外联。
- 导入一个混有损坏文件的目录；确认损坏文件被跳过并提示、正常文件可播放。
- 用真实声卡（非 null 后端）验证播放/暂停/跳转/切曲/音量、输出设备选择与设备丢失回退。
- 验证托盘、关闭到托盘、单实例、外部文件打开或拖放、数据目录与卸载后数据保留策略。
- Windows 额外验证安装器的文件关联/开机启动选项、卸载后关联/启动项/安装文件清理，以及便携 zip 内置 `portable.flag` 与 `data/` 数据目录迁移。
- 记录结果、设备/系统信息与异常；macOS 未签名包的 Gatekeeper 步骤按 [UserGuide.md](UserGuide.md) 执行并在验收记录中注明。

任何一项阻断发布的问题都必须修复后再创建新的候选版本，不能只在发布说明里备注后继续发布。

## 5. 发布

核对 `CHANGELOG.md`、草稿发布说明、文件列表和全部校验后手动发布：

```bash
gh release edit v0.1.0 --repo tagecode/biu-player --draft=false --latest
```

发布后确认 GitHub Release 页面、tag、资产下载、`SHA256SUMS`、`release-manifest.json` 与 Attestation 均可访问。不得在发布后修改 tag 指向。

## 6. 撤回与重发

- **草稿/失败流水线（尚未公开）**：删除草稿和远端 tag，修复后在新的提交上重新打同版本 tag，前提是该版本从未公开。不要把 tag 用于已经验证过的不同提交。
- **已发布版本出现阻断缺陷**：不要移动或覆盖已发布 tag。先在 GitHub 删除错误 Release（及可选 tag）；修复后提升补丁版本（如 `0.1.1`）重新走完整流程，并在新版本的 `CHANGELOG.md`/发布说明中明确被替代的版本和原因。
- **仅校验文件/说明错误**：如果尚未公开，可删除草稿后重跑流水线；如果已公开，仍按上一个条目出新补丁版本，避免同一 tag 对应两组不同产物。
- 撤回时向用户说明已下载包的哈希与替代版本，不需要远程撤回自动更新（本版本没有自动更新）。

## 7. 权限与边界

- 不需要签名证书即可生成产物；`CSC_IDENTITY_AUTO_DISCOVERY=false` 会避免自动签名。以后配置 Apple Developer ID / Windows 证书时，把密钥放入受保护的 Actions secret 并同步更新发布说明。
- 发布只通过 `GITHUB_TOKEN` 在 `release.yml` 的 `release` job 内操作，不在个人机器上执行 `gh release create`。
- GitHub 的 tag protection、分支保护、必需检查与 Actions 写权限属于仓库管理员设置，见 [TestPlan.md](TestPlan.md) 的 CI 与维护章节；这些设置不能由仓库文件自动完成。
