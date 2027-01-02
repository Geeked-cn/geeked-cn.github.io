# Suk 管理

站长自用的独立 Android 应用，包名为 `cc.eu.xhxh.studio`。可与博客阅读应用并存。**当前 APK 只保存在本机，未在公网发布。**

## 安装与登录

1. 将本机的 `android-admin/dist/Suk-Studio-1.0.0.apk` 传到 Android 8.0 或更高版本的手机，用文件管理器打开。若系统要求，临时允许该来源安装应用，装好后关闭授权。如果只有源码，先按下文步骤构建 APK。
2. 打开「Suk 管理」，点「使用 GitHub 登录」。在系统浏览器中用 **Geeked-cn** 完成授权。Worker 和客户端都会核对用户名与 GitHub 用户 ID `209116810`，其他账号没有管理权限。
3. 在同一浏览器中于 10 分钟内完成授权。验证成功后，请在 2 分钟内回到发起登录的手机。若未自动跳转，点「返回 Suk 管理」。超时后从应用重新发起登录。

会话有效期为 8 小时。点「我的 → 退出登录」会清除本机会话并请求服务端撤销。若网络中断，服务端会话可能一直有效到过期。浏览器中的 GitHub 登录状态独立保留。

若登录按钮一直显示「正在检查登录状态」，请更新手机上的 Android 系统 WebView 或 Chrome，再重新打开应用。授权页面需要手机浏览器能访问博客和 GitHub。

## 日常管理

- **概览** 显示在线人数、访问量、热门页面和待审核评论。7 天与 30 天的访问趋势按 UTC 日期汇总。
- **写文章** 点底部加号，填写标题和 Markdown 正文。在「文章设置」中填写文件名、发布时间（北京时间）、分类和标签。新文章的文件名留空时由标题生成。点「预览」检查排版，预览会停用链接和网络图片。检查完成后，点「发布」或「更新」并确认提交。
- **文章** 可按文件名搜索已发布文章，点文章编辑，点右侧菜单删除。修改发布时间可能改变文章地址。若仓库版本已变化，点「另存并读取」保留本机副本，再将改动合并到最新文章。
- **评论** 可通过审核、隐藏或删除。隐藏会将评论移回待审核列表。删除后无法恢复，已公开的回复会独立保留。
- **我的** 可切换浅色、深色或跟随系统，也可访问博客、打开草稿箱或退出登录。

发布、更新和删除文章都会提交到 `Geeked-cn/geeked-cn.github.io` 的 `main` 分支，文章目录为 `source/_posts/`。GitHub Actions 完成站点构建和 Pages 部署后，访客才能看到变更。

### 草稿与图片

编辑时会自动存稿，也可点「存草稿」，确认出现「本机已保存」。从「文章 → 本机草稿」或「概览 → 草稿箱」继续写作。已发布文章如有对应草稿，点开时会优先载入草稿。提交成功后会移除这份草稿。

草稿按账号保存在本机 WebView 的 `localStorage`，不与网页或其他设备同步，也不使用会话的加密存储。退出登录仍会保留草稿。**清除应用数据、卸载或换机前，请先复制重要草稿。**

**点「上传并插入」就会将图片提交到博客仓库的 `source/img/uploads/`。** 即使文章还在草稿箱，图片也会随站点构建公开。删除草稿不会删除已上传的图片。

## 权限与安全

应用只声明联网权限。系统文件选择器仅授予所选图片的读取权限。客户端会将图片重新编码为长边不超过 1920 像素、大小不超过 1 MiB 的 JPEG，去除原始文件名和 EXIF 信息。

WebView 只加载 APK 内置界面，原生代码通过 HTTPS 访问 `https://www.xhxh.eu.cc/api/studio/`。一次性兑换码须配合发起登录的设备保存的校验值使用。会话和登录校验值使用 Android Keystore 中的密钥以 AES-GCM 加密保存。应用已禁用系统自动备份。

GitHub 授权令牌和仓库写入凭据由 Worker 使用。手机无需填写管理密码、GitHub 令牌或客户端密钥。网页 `/admin` 继续支持密码和扫码登录，网页 Cookie 与应用会话互不通用，两端共用文章、评论和访问统计。

## 在 Windows 上构建和更新

以下命令均从仓库根目录执行。准备 PowerShell 7、JDK 17、Android SDK Platform 36 和 Build Tools 36.0.0。设置 `JAVA_HOME` 和 `ANDROID_HOME`，也可向脚本传入 `-Jdk` 和 `-AndroidSdk`。未指定时，脚本会查找仓库内的 `.shots/android-sdk/jdk-17` 和 `.shots/android-sdk`。

```powershell
pwsh -NoProfile -File android-admin/tools/build.ps1
```

脚本可离线运行，无需 Gradle。它会编译、签名、检查对齐和验证签名，输出 `android-admin/dist/Suk-Studio-<版本号>.apk` 及其 SHA-256 摘要。加上 `-CheckOnly` 只检查工具链和签名，不写入 `dist/`，首次执行仍会生成签名密钥。

**首次构建后，请将 `$HOME\.config\xhxh-studio-android` 下的 `release.p12` 和 `release.password` 分别加密备份。** 迁移电脑时先恢复这两个配套文件，并确保目录与文件仅当前 Windows 用户可访问。不要将它们放入仓库或随 APK 分发。

更新时在 `android-admin/app/build.gradle` 中递增 `versionCode` 并修改 `versionName`，沿用原包名和签名覆盖安装。丢失原签名将无法覆盖安装，卸载会丢失本机草稿。

## 配置和部署 Cloudflare Worker

仅在配置或更新服务端时执行。使用仓库根目录的 [wrangler.jsonc](../wrangler.jsonc) 部署 `xhxh-blog`，入口为 [worker-entry.js](../worker-entry.js)。保留 `AUTH_STATE`、`SITE_STATS` 和各限流绑定，包括 `STUDIO_LIMITER`。应用接口只接受正式站点域名。

1. 为站长配置私有 GitHub App，用户授权回调地址填写 `https://www.xhxh.eu.cc/api/studio/callback`。登录只用于读取授权用户身份，无需授予仓库写权限。`sukstudio://oauth/callback` 用于浏览器返回手机应用。
2. 使用 Node.js 22.12 或更高版本及 npm 10 或更高版本，运行 `npm ci`，并用已获授权的 Cloudflare 账号登录 Wrangler。
3. 在 Worker 的 Secrets 中配置下表各项。已有可用配置可沿用。新增或轮换时，逐项运行 `npx wrangler secret put 变量名`，在交互提示中输入值。

| Worker 变量名 | 用途 |
| --- | --- |
| `STUDIO_GITHUB_CLIENT_ID` | GitHub App 的 Client ID |
| `STUDIO_GITHUB_CLIENT_SECRET` | 同一 GitHub App 的 Client Secret |
| `GITHUB_TOKEN` | 仅授予博客仓库 Contents 读写权限的细粒度个人访问令牌，供网页和应用读写文章及图片 |
| `ADMIN_PASSWORD` | 原网页后台登录密码 |
| `JWT_SECRET` | 原网页后台会话签名密钥 |

先运行本地测试，确认通过后再部署 Worker。

```powershell
npm run test:studio
npm run test:qr
npm run test:community
npm run deploy
```

[GitHub Actions 工作流](../.github/workflows/deploy.yml) 负责 Pages 站点发布。更改 Worker 代码后仍需单独部署 Worker。单独更新 APK 无需重新部署网站。
