# 版本打包与发布

正式版本由 `.github/workflows/release.yml` 在 GitHub Actions 中构建。GitHub Container Registry（GHCR）保存 Linux 镜像，GitHub Release 保存 Windows 安装包、部署包、发布清单和 SHA-256 校验文件。构建机器准备 CAD、PDF、Python、Office、浏览器和文件搜索依赖；使用者拉取成品镜像。

当前支持 Linux amd64 镜像和 Windows x64 安装包。尚未发布 ARM64 镜像，也未配置 Windows 发布者签名或桌面自动更新。

## 发布前的一次性配置

1. 仓库启用 GitHub Actions，并允许工作流使用 `GITHUB_TOKEN` 写入 Packages 和 Releases。工作流按 job 声明 `packages: write` / `contents: write`，不需要把个人 GitHub token 填入程序。
2. 首次产生 `ghcr.io/hopesy/zelos` 和 `ghcr.io/hopesy/zelos-runtime` 后，在 GitHub Packages 设置中将两个包设为 **Public**，供用户匿名拉取。仓库公开不代表新建的包自动公开。若选择私有分发，部署机器需事先 `docker login ghcr.io`，桌面也使用已有 Docker 登录凭据；应用不保存仓库密码。
3. 保护 `v*` 标签，只允许发布者创建和修改。发布使用固定版本依赖及固定 commit 的 Actions；不要移动已发布的标签。

## 发版

例如准备 `0.2.0`：

```sh
npm run release:version -- 0.2.0
npm run test:release
git add <本次准备发布的文件>
git commit -m "Release 0.2.0"
git push
git tag v0.2.0
git push origin v0.2.0
```

版本命令同步根目录、server、web、sandbox 的 package.json 和锁文件版本。CI 会再次核对标签、版本号、提交和 Pi SDK 锁定版本；普通分支 push 不会发布。已有标签的失败构建可在 Actions → Release Zelos → Run workflow 中填写标签重试。已公开发布的版本禁止覆盖，应创建新版本。

工作流顺序：

1. 用 Linux Dockerfile 构建执行镜像。.NET SDK 仅用于构建 CAD 转换程序，自包含程序进入最终镜像；DWG MCP、PDF MCP 和 Python 依赖也在这里准备。
2. 在禁用网络的临时容器中验证 Python 包、PDF 渲染、Office、浏览器、CAD 转换器和两个 MCP。通过后上传带运行编号的 runtime 候选镜像。
3. 将候选 runtime 的不可变摘要写入应用镜像默认配置，构建应用；验证 Pi 的 grep/find/ls、PostgreSQL、任务文件卷挂载、重启持久化和备份恢复，再上传应用候选镜像。
4. 生成 `release-manifest.json`，记录两类 Zelos 镜像、PostgreSQL、Caddy 的摘要，以及源码提交、Pi 版本、执行源码指纹。
5. Windows runner 下载该清单，打包桌面安装程序并执行桌面验证。本机 PDF/DWG MCP、rg/fd、Node/npm 和 Windows CAD 转换程序随安装包分发；使用 CAD 转换程序不需要用户安装 .NET SDK。图纸技能的本机 Python 环境仍按现有技能流程准备，Office 引擎仍按需安装。
6. 全部成功后添加版本镜像标签，上传安装包、`zelos-deploy.zip`、清单、`SHA256SUMS`，最后公开 Release。预发布标签（如 `v0.2.0-beta.1`）不会成为 latest Release。

中途失败可能保留 `build-运行编号-重试编号` 候选镜像，但不会公开新的 Release；不要将候选标签填入正式环境。版本清单中的 `@sha256:` 是部署依据，不能用 `latest` 替换。

## 服务端部署和升级

下载对应 Release 的 `zelos-deploy.zip` 并核对 `SHA256SUMS` 后解压。部署工具需要 Node.js 24；这只是部署命令的运行依赖。业务应用和工具在容器中运行。

首次将 `deploy/cloud.env.example` 复制到仓库外的 `/secure/zelos/cloud.env`，按 [云端部署](../deploy/README.md) 填好域名、数据库密码、加密密钥与专用 Docker socket。升级继续使用原配置，不重新生成密钥。

```sh
export DOCKER_HOST=unix:///run/user/1000/docker.sock
node scripts/pull-release.mjs release-manifest.json --env /secure/zelos/cloud.env
node scripts/cloud-preflight.mjs /secure/zelos/cloud.env --host
# 按部署文档完成备份、确认运行任务后，再切换服务。
docker compose --env-file /secure/zelos/cloud.env -f compose.cloud.yml up -d
```

`pull-release` 拉取清单中的四个镜像、检查 runtime 指纹，通过后仅更新配置中的四个镜像地址。下载失败不会改配置；它不启动服务、不重启任务、不接触数据卷。应用默认绑定该版本 runtime，Compose 同样通过清单固定摘要。

独立执行模式另使用部署包内的 `compose.cloud.isolated.yml`，按 [独立执行服务部署](../deploy/README.md#启用独立执行服务) 完成卷身份确认、初始化及只读审计。启用后升级必须保留该叠加文件，并运行 `cloud-preflight --isolated --host`，不能只用上述基础 Compose 命令覆盖隔离配置。

保留上一版清单和升级前备份。回退也通过旧清单拉取并切换镜像；若发生不兼容的数据结构升级，应按备份文档恢复，不能直接让旧应用写入新版数据。

## 桌面启动行为

安装版连接远端服务时，执行镜像由远端部署管理，桌面不在本机重复准备 Docker。使用随包后端时，桌面读取随包清单，在 Docker 可用时后台拉取对应 runtime；已有镜像直接复用。下载不会阻塞普通聊天窗口。Docker 不可用或网络失败时，工具状态会显示不可用，修复后重启重试。不会在用户电脑上回退到源码编译。

源码启动器复用已运行的后端时也不再重建执行镜像。需要自己启动源码后端时，先显式运行 `npm run sandbox:build`，或使用 `npm run launch -- --desktop --build-runtime`。也可设置 `ZELOS_RELEASE_MANIFEST` 指向匹配版本的清单，按摘要拉取。源码与镜像指纹不一致时，不使用旧镜像执行新代码。

## 本地验证与当前边界

```sh
npm run test:release
# 指向测试镜像；检查脚本创建一次性容器，不调用真实模型。
VERIFY_APP_IMAGE=zelos-app:local VERIFY_RUNTIME_IMAGE=zelos-runtime:0.1.0 npm run test:release-images
```

发布检查覆盖清单校验、缓存复用、首次下载、下载失败、镜像指纹不匹配、配置保留与下载期间的配置修改冲突。

本次本地验证已完成 Windows 安装包生成、16 项桌面检查、120 项前端测试、应用镜像构建、隔离容器中的 PostgreSQL/持久化/备份恢复，以及部署 ZIP 的文件清单与 Compose 校验。Windows 和 Linux 都用独立生成的 DWG 样本实际调用 CAD 转换器和 MCP 渲染，未使用用户图纸。桌面首次下载 CAD 组件遇到本机网络失败，本地打包复用了已有组件缓存；GitHub 构建仍从校验过的上游发行包准备依赖。

完整 GitHub runner、GHCR 权限和 Release 上传需要在工作流推送到仓库并触发版本标签后验收。本地通过不代表已经远程发布。

执行隔离另见 [沙盒安全边界](sandbox-security.md)。正式部署预检要求已配置的 gVisor `runsc`、rootless Docker 与可执行的资源限制；GitHub 普通 Docker 测试和本地安装包测试不能替代真实隔离主机验收。

参考：[GitHub Actions 发布 Docker 镜像](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images)、[GHCR 访问与可见性](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)。
