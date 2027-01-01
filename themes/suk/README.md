# Suk

为 Hexo 编写的响应式主题。首页、文章、归档、分类、标签和独立页面共用一套导航。视觉参考 [Suk の Blog](https://imsuk.cn/)。站内搜索使用构建时生成的 `search-index.json`，收藏与阅读偏好仅保存在访客的当前浏览器中。

## 使用

- 在站点根目录运行 `npm run build` 和 `npm run check`。开发预览运行 `npm start`。
- 站名和作者由站点的 `_config.yml` 控制。头像、短句、友链与默认封面在本主题的 `_config.yml` 中。
- 新文章可在 Front Matter 里写 `cover: /img/your-cover.webp`、`description`、`sticky: 1`。省略封面时依次尝试 `thumbnail`、正文图片和默认封面。也可以在主题配置的 `posts` 下按文件名设置。
- 《元旦，新的起点》的旧时间含六位数年份。主题渲染时按首次提交时间计算日期，保留原文章地址。原文的年份有效时不再覆盖。
- 顶栏登录链接指向站点域名的 `/admin`，由现有 Cloudflare Worker 处理。纯静态预览中也会跳到线上登录页。
- 要切回旧版，在站点根目录的 `_config.yml` 中将 `theme` 改为 `mono` 并重新构建。

## 视觉资源

- 页面插图来自 [imsuk.cn 的公开图片](https://imsuk.cn/)（[封面](https://pic.imsuk.cn/ri/v/2277.webp)、[配图 1](https://pic.imsuk.cn/ri/v/2710.webp)、[配图 2](https://pic.imsuk.cn/ri/v/2876.webp)、[标识](https://imsuk.cn/usr/uploads/2026/08/753301421.webp)）。
- 头像、羽毛、返回顶部图和侧边栏表情来自该站的 `/usr/themes/handsome/assets/img/site/` 和 `/usr/themes/handsome/assets/img/sj2/`。图像权利归原作者，未随主题另行授权。
- [Feather](https://feathericons.com/) 图标和 [Source Sans Pro](https://fontsource.org/fonts/source-sans-pro) 拉丁字体的许可在 `source/suk/`。中文使用系统字体。
