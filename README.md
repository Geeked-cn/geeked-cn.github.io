# bloghexo

基于 [Hexo](https://hexo.io/) 的博客。当前使用 [Suk 主题](themes/suk/README.md)，保留 `mono` 和 `paper` 备用。GitHub Pages 托管文章，Cloudflare Worker 提供访客互动和管理后台。

## 小桃 AI

网页顶部和 Android 阅读端底栏都可以聊天，文章页可点「问小桃」并在发问时附上当前文章节选。接入前提供本地预设对话。按[小桃配置说明](docs/ai-chat.md)在 Cloudflare Worker 填写兼容接口地址、模型名和密钥后，两端重新打开即可自由聊天。

## 评论与在线人数

- 在文章末尾填写昵称和评论，或点击一条已公开评论的「回复」。提交后先进入待审核列表。昵称最多 24 字，正文最多 1000 字，不收集邮箱。文章 Front Matter 设置 `comments: false` 可关闭新评论。
- 在 [管理后台](https://www.xhxh.eu.cc/admin) 选择「评论」。通过审核后，访客刷新页面即可看到评论、文章计数和侧栏最新评论。隐藏会将评论移回待审核，删除会永久移除该条。已审核的回复会独立保留，隐藏或删除的原评论昵称不再公开。
- 在线人数是最近 100 秒内活跃的浏览器数。访客页可见时每 45 秒更新，后台概览同步显示。多个标签页通过同一个短期匿名 Cookie 去重，访客切到后台后停止发送。限制 Cookie 的浏览器可能影响准确度。
- 评论和在线状态存于已有的 `SITE_STATS` Durable Object，未使用 D1。评论记录不含 IP 或访客标识。独立限频表只保存带密钥的地址摘要和计数，停止留言一小时后自动清理。每个地址两次提交需间隔 20 秒，每小时最多 10 条。
- 文章校验使用 GitHub Pages 的 `search-index.json`。单独运行 Hexo 只提供静态页面，评论与在线状态需要 Worker。前台模板和脚本经 GitHub Pages 发布，后端改动需另行运行 `npx wrangler deploy --keep-vars`。

## 备用 mono 主题的首页

打开首页是一屏动效：

1. **ASCII 人像**：把你的照片降采样成字符网格，字符从画面四周飞入、拼成肖像；点击（或按回车）会把原图淡入，几秒后再淡出回字符
2. **打字机开场**：左侧人像、右侧逐字打出问候语与一句话，光标闪烁
3. **柏拉图立体**：底部一排缓缓旋转的五种正多面体线框
4. **向下滚动**进入索引屏：先逐字打出一句话，然后展开站点索引（最新文章、分类、标签、联系方式）

滚轮 / 触摸滑动 / ↑↓ PageUp PageDown 都能在两屏之间切换，地址栏加 `#overlay` 可直接进入索引屏。

照片和文案换成你自己的即可（见下文）。

## 环境要求

- 使用 Wrangler 和后台测试工具时，建议安装 Node.js 22.12 或更高版本
- npm 10 或更高

> Windows PowerShell 下如果 `npm` 报「禁止运行脚本」，改用 `npm.cmd`，或执行
> `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` 后重开终端。

## 快速开始

```bash
npm install        # 安装依赖（首次）
npm start          # 本地预览 http://localhost:4000
npm run build      # 生成静态文件到 public/
npm run check      # 检查站内失效链接（需先 build）
npm run clean      # 清空 public/ 和缓存
npm run portrait   # 重新生成默认的占位人像
npm run preview    # 构建 Hexo 并启动本地 Worker
npm run dev:admin  # 启动本地 Worker 和 Durable Objects，后台入口 /admin
npm run test:qr    # 用独立的本地 Workers 环境测试扫码、锁定和统计
npm run test:community  # 在独立的本地环境测试评论和在线状态
```

> `npm install` 首次可能提示 hexo-util 有待批准的安装脚本；本项目已在 `.npmrc`
> 里放行（`allow-scripts[]=hexo-util`）。若你的 npm 版本较老，忽略该警告即可。

## 管理员扫码登录

在电脑上访问 Worker 域名的 `/admin`，选择「扫码登录」。用手机相机扫描二维码，核对两端的六位数字，在手机上点「确认登录」。电脑会自动进入管理后台。只确认本人发起的请求，核对码不一致时请点「拒绝」。

手机浏览器首次使用时需要先输入管理员密码。验证成功会在这部手机上保留 7 天的管理员登录状态，仍需单独确认电脑登录。建议使用自己的手机和常用浏览器。二维码有效期为 2 分钟，只能由发起请求的浏览器领取一次。同一浏览器重新生成二维码会使上一张失效。

Worker 通过两个 Durable Object 持久化状态。登录对象 `AUTH_STATE` 管理一次性二维码和密码失败计数。同一 IP 连续输错 5 次后锁定 10 分钟。统计对象 `SITE_STATS` 按 UTC 日期记录访问次数。首次使用时自动初始化各自的内置 SQLite 存储，无需创建独立数据库或手动建表。

### 本地试用

1. 在与 `worker.js` 同级的 `.dev.vars` 中设置 `ADMIN_PASSWORD` 和 `JWT_SECRET`，每行一个 `名称=值`。已有配置可直接使用。两者应不同，可用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 生成签名密钥。请勿提交密钥。
2. 运行 `npm run dev:admin`，打开 [本地管理后台](http://127.0.0.1:8787/admin)。`npm start` 只启动 Hexo 静态站点。
3. 选择「扫码登录」，点击「复制确认链接」，在另一个浏览器的无痕窗口打开并确认。本机地址指向访问者自己的设备，真机扫码请使用手机和电脑都能访问的 HTTPS 域名。

### 部署到 Cloudflare

1. 确认 Wrangler 已登录有部署权限的账号，核对 `wrangler.jsonc` 的 Worker 名称和 `routes` 域名。首次发布时，Wrangler 根据 `migrations` 注册两个对象类。后续发布请保留已有的迁移记录。
2. 为线上 Worker 设置尚未配置的密钥，再发布。请使用独立的线上密码和签名密钥。本地 `.dev.vars` 和本地统计数据不会随代码一起发布。

```bash
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put JWT_SECRET
npm run deploy
```

站点文章由 GitHub Actions 构建并发布到 GitHub Pages，Worker 提供管理页面和接口。扫码登录无需第三方扫码服务。在线管理文章和上传图片另需配置有该仓库内容读写权限的 `GITHUB_TOKEN`。

## 写作

```bash
npm run new "文章标题"          # 新建文章 → source/_posts/
npm run draft "草稿标题"        # 新建草稿 → source/_drafts/（预览用 npm run dev）
npx hexo new page "关于"        # 新建独立页面 → source/关于/index.md
```

文章头部是 Front-matter，常用字段：

```yaml
---
title: 标题
date: 2026-10-30 10:00:00
tags: [Hexo, 随笔]
categories: [折腾]
---
```

正文里插入 `<!-- more -->`，它上方的内容就是首页摘要。

## 目录结构

```
.
├── _config.yml          # 站点配置（标题、作者、url、部署…）
├── package.json
├── worker-entry.js      # 登录、统计、评论和在线状态的存储
├── worker.js            # 管理接口、评论、在线统计、扫码登录及 GitHub Pages 反向代理
├── admin-ui.js          # 管理页面和手机确认页
├── wrangler.jsonc       # Worker 域名、对象绑定、迁移与扫码频率限制
├── scaffolds/           # 新建文件的模板
├── source/
│   ├── _posts/          # 文章
│   ├── _drafts/         # 草稿
│   ├── images/          # 图片，引用路径写 /images/xxx.png
│   └── about/index.md   # 独立页面
├── tools/
│   ├── check-links.mjs           # 站内链接自检
│   ├── make-placeholder-portrait.mjs  # 生成占位人像
│   └── shot.mjs                  # 用 CDP 给页面截图，检查首屏动效
└── themes/
    ├── suk/               # 当前启用的主题
    ├── mono/              # 备用字符人像主题
    │   ├── _config.yml    # 开场文案、导航、邮箱、页脚
    │   ├── layout/        # EJS 模板（首页动效 + 内页）
    │   ├── languages/     # 界面文案（中/英）
    │   └── source/        # css/style.css、js/hero.js、js/decipher.js
    └── paper/             # 上一版主题，改 _config.yml 的 theme 可切回
```

## 上线前需要改的几处

1. `_config.yml` 里的 `title` / `subtitle` / `author` / `description` / `url`
2. 当前主题的头像、封面等设置见 `themes/suk/_config.yml`。若切换为备用主题，可编辑 `themes/mono/_config.yml`。
   - `hero.hello` / `hero.name`：开场那两行字
   - `hero.overlay`：进入索引屏时打出的那句话
   - `hero.portrait`：人像照片路径（默认 `/img/portrait.png`）
   - `email.address` / `email.masked`：联系邮箱与混淆文本
   - `menu`：内页导航
3. **使用 mono 时更换人像**。把照片存成 `source/img/portrait.png` 覆盖同名文件即可。
   建议正面、纯色背景、头肩占满画面 —— 动效靠"四角取色"来抠背景，背景越干净越好看。
   换完先跑 `node tools/preview-portrait.mjs`，它会打印主体占比、自动色阶范围和字符重量图，
   一眼就能看出背景有没有抠干净、层次够不够。
4. 部署博客时，当前项目通过 GitHub Pages 托管静态文件。其他静态托管服务可以使用构建命令 `npm run build` 和输出目录 `public`。启用管理后台时，还需按上面的步骤部署 Worker。

## mono 主题细节

- 纯黑白 + 等宽字体，内页按 12 栏编辑排版分栏，代码块浅灰底 + 黑色左标线
- 邮箱默认显示混淆文本，悬停 / 聚焦时逐字"破译"（`data-decipher`）
- 无任何第三方依赖、无外部字体与 CDN 请求；字体优先用 Maple Mono，否则回落到系统等宽字体
- 想用 Maple Mono：把它放到 `source/fonts/MapleMono-VF.woff2`，再打开 `themes/mono/source/css/style.css` 顶部那段 `@font-face`
- 尊重 `prefers-reduced-motion`；另外支持两个查询参数：
  - `?still` 关掉动效，直接显示最终画面
  - `?photo` 一进页面就显示照片

### ASCII 人像是怎么算出来的

1. **抠背景**：取顶部两角的平均色当背景色，再从四条边做洪水填充，只把「和边框连通的背景」抹掉。
   好处是主体本身是白色也不会被误删（只要它有深色描边圈住），纯色卡通和真人照片都能用。
   填充结果不可信时会退回「整张图 + 边缘羽化」，不会把主体抠没。
2. **落字**：按抠图遮盖率决定每个格子上不上字符，覆盖率超过 30% 就落。
3. **分层**：只统计落了字的格子，取其亮度的 5% / 95% 分位做自动色阶，
   再把明暗映射到三档字符重量（`. , : ;` → `+ = o x` → `λ { } [ ] @ # %`）。
   所以大面积纯色（帽子、衣服）也有层次，不会糊成一块死黑。
4. **动效**：每格按固定伪随机种子从画面外围飞入，落位后轻微呼吸；
   点击揭示照片，约 4.7 秒后照片淡出、字符逐批归位。

## 看一眼动效的最终状态

`npm start` 之后另开一个终端：

```bash
node tools/shot.mjs http://127.0.0.1:4000/ out/home.png --wait=5000
node tools/shot.mjs http://127.0.0.1:4000/ out/index.png --wait=5000 --after-wait=5000 \
  --script="document.getElementById('scroll-cue').click()"
```
