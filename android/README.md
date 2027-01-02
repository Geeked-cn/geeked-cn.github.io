# Suk 博客 Android 客户端

应用 ID 为 `cc.eu.xhxh.suk`。安装包面向 Android 8.0 及以上设备，建议更新 Android System WebView。

## 安装和使用

从 [GitHub Releases](https://github.com/Geeked-cn/geeked-cn.github.io/releases) 下载最新的 `Suk-Blog-版本号.apk`，或将本地 `dist/` 中的 APK 传到手机，打开安装包。1.0.0 需要手动覆盖安装一次 1.1.0 或更高版本。无需先卸载，覆盖安装可以保留收藏、阅读进度和评论草稿。

## 获取更新

- 应用启动时检查 GitHub，前台约每 30 分钟检查一次，后台通过 JobScheduler 在有网络时约每 6 小时检查一次。实际时间由系统调度，重启手机或强制停止后需重新打开应用。更新可能使用移动数据。
- 应用检测到更高的 `versionCode` 后自动下载。校验大小、SHA-256、包名、版本号、系统兼容性与签名后，回到首页或「我的」会提示安装。正在阅读时会延后提示。
- 在「我的 → 应用更新」可手动检查、重试或继续安装。首次安装请点「去授权」，在系统设置中允许来自 Suk 博客的安装请求，返回后按系统提示确认更新。取消安装后仍可重试。可以随时在系统设置中关闭此权限。
- 应用只声明联网、查询网络状态和请求安装应用三项权限。安装包保存在专属缓存中，系统安装器仅获得临时读取权限。无需登录 GitHub，应用不包含发布令牌或签名私钥。

## 小桃 AI

从 1.2.0 起，底栏的「AI 聊天」可打开日常对话。文章页的「问小桃」会打开一段独立对话，发送时附上标题和最多 6000 个字符的正文节选。点击文章标题旁的关闭按钮可回到日常聊天。草稿和问答仅在本次页面运行时保留，点垃圾桶可以清空当前对话。

服务尚未接入时可点选预设话题，网络中断时也可以选择「预设试聊」。站长完成[服务端配置](../docs/ai-chat.md)后，点「重新检查」即可自由输入。对话内容会发给模型服务，请勿输入个人隐私。

## 阅读功能

- 首页可左右滑动推荐封面，点击标签筛选，或打开搜索查找全文。下拉刷新也可手动同步。
- 文章页支持字号 15 至 26 px、浅色和深色、系统分享和收藏。阅读进度、最近 100 条阅读记录和书签保存在本机。
- 点击评论图标跳到讨论区。回复、翻页和提交审核使用博客现有接口。昵称和正文审核后公开。未提交的草稿按文章保存在本机，联网后由本人确认发送。
- “我的”提供同步时间、阅读记录和管理后台入口。后台在系统浏览器打开，沿用现有登录。APK 不含后台密码、GitHub 令牌、Cloudflare 令牌或管理员会话。
- 清除应用数据或卸载会移除本机数据。

## 结构与数据

Android Activity 负责返回、系统分享、窗口边距、深浅色和前后台切换。阅读界面和交互使用随 APK 分发的 HTML、CSS 和 JavaScript，在系统 WebView 内运行。应用入口和脚本均从本地资源加载。来自网络的文章只渲染允许的排版元素，外部网页交由系统浏览器打开。

应用内置五篇文章、插图和字体。启动或手动同步时从博客的 `/search-index.json`、`/atom.xml` 和首页读取索引、正文及封面。主域名不可达时尝试 GitHub Pages 源站。远程插图和未缓存的旧文富文本可能需要联网。社区接口不使用静态镜像。

在线人数由原站 `/api/online` 的短期 Cookie 统计。应用可见时约每 45 秒更新一次。读者可通过 `/api/community` 和 `/api/comments` 查看、提交评论。仅在连接正常时显示在线数，网络失败时保留离线内容与草稿。测试期间 Android 模拟器与正式域名间发生 HTTPS 连接重置，未在模拟器上确认线上评论读写和在线人数。桌面端正式接口、备用文章同步、本地 Worker 与客户端脚本联调已单独验证。

## 构建与签名

在 Android Studio 中打开 `android` 目录，项目使用 JDK 17 和 Android SDK 36。也可以在 Windows 的 PowerShell 7 中从仓库根目录运行以下命令。本文的独立构建脚本无需 Gradle 和网络，直接使用 SDK Build Tools 36.0.0。

```powershell
pwsh -NoProfile -File android/tools/build.ps1
```

脚本优先读取 `ANDROID_HOME` 和 `JAVA_HOME`，也接受 `-AndroidSdk` 和 `-Jdk` 参数。当前工作区另有本地工具链 `.shots/android-sdk`。如果单独解压了源码包，请从解压目录运行 `pwsh -NoProfile -File tools/build.ps1`。

首次构建在当前用户的 `%USERPROFILE%\.config\xhxh-blog-android\` 生成 `release.p12` 和 `release.password`。后续构建复用这两个文件。请分别加密备份，不要公开或提交。更新安装须保持应用 ID 和签名密钥一致，并提升 `app/build.gradle` 中的版本号。

## 在 GitHub 自动发布新版本

首次接入更新的版本是 1.1.0，`versionCode` 为 2。后续发布按以下步骤操作。

1. 同时提高 [app/build.gradle](app/build.gradle) 的 `versionCode` 和 `versionName`，例如改为 3 和 `'1.1.1'`。版本名使用三段数字，不能复用已发布的版本名。
2. 更新 [release-notes.txt](release-notes.txt)，填写不超过 600 字的纯文本说明。
3. 将上述文件与应用改动一起推送到 `main`。查看 [Release Android reader](https://github.com/Geeked-cn/geeked-cn.github.io/actions/workflows/reader-release.yml) 运行结果。普通博客文章提交不会触发应用发版。构建失败后可在 Actions 页面基于 main 手动重试。

工作流在 GitHub 的 `reader-release` 环境中使用 `READER_KEYSTORE_BASE64` 和 `READER_KEYSTORE_PASSWORD`。该环境仅允许 main 分支部署。请保管好原签名备份，严格限制能够更改 main 和工作流的人员。签名证书指纹应与初版一致。

工作流会生成 `reader-v版本号` 标签，发布 APK、校验文件及 `reader-update.json`。请保留发布说明中的版本标记，避免手动替换已发布的文件。应用优先从 GitHub 最新正式版获取清单，网站连接失败后尝试公开 API。手动打包时可在仓库根目录运行 `node android/tools/release.mjs prepare` 生成同格式清单。

## 更新离线内容及测试

在完整博客仓库的根目录安装项目依赖后运行以下命令。独立 APK 构建可直接使用包内已有的 `seed.json`，不需要重新生成。

```powershell
npm run build
node android/tools/make-seed.mjs
node --test android/tools/test-data.mjs android/tools/test-app.mjs android/tools/test-feed.mjs android/tools/test-release.mjs
pwsh -NoProfile -File android/tools/build.ps1
```

数据层和客户端测试使用本地 Worker 与临时存储，不向正式站发布内容。测试覆盖断网、缓存、富文本过滤、跨页索引、评论审核与回复、在线状态、收藏和设置。

## 资源

头像、博客封面及文章来自当前 Hexo 站点，插图来源见博客仓库的 `themes/suk/README.md`。Feather Icons 和 Source Sans Pro 许可随应用放在 `app/src/main/assets/web/`。GitHub 发布版本采用直接安装 APK 的方式，未提交应用商店。
