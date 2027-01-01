/**
 * 管理后台 SPA：登录 + 概览 + 文章与评论管理 + 在线编辑器
 * 由 worker.js 引入，作为 /admin 的响应体返回。
 * 客户端 JS 避免使用反引号，防止和外层模板字面量冲突。
 */

export const ADMIN_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>博客管理</title>
<style>
:root {
  --mono: 'Maple Mono', ui-monospace, SFMono-Regular, Menlo, Consolas,
    'Microsoft YaHei', 'PingFang SC', monospace;
  --ink: #111; --ink-soft: #555; --ink-faint: #999;
  --rule: #111; --rule-soft: #e2e2e2;
  --paper: #fff; --paper-dim: #fafafa; --code-bg: #f4f4f4;
  --ok: #1a7f37; --warn: #9a6700; --bad: #b42318;
  --ease: cubic-bezier(0.16, 1, 0.3, 1);
}
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
[hidden] { display: none !important; }
html, body { height: 100%; }
body {
  font-family: var(--mono); font-size: 14px; color: var(--ink);
  background: var(--paper); -webkit-font-smoothing: antialiased;
}
button {
  font: inherit; color: inherit; cursor: pointer; background: none;
  border: 1px solid var(--ink); padding: 6px 14px; border-radius: 0;
  transition: background 0.16s, color 0.16s;
}
button:hover { background: var(--ink); color: var(--paper); }
button.ghost { border-color: var(--rule-soft); }
button.ghost:hover { border-color: var(--ink); background: var(--ink); color: var(--paper); }
button.danger { border-color: var(--bad); color: var(--bad); }
button.danger:hover { background: var(--bad); color: var(--paper); }
button:disabled { opacity: 0.4; cursor: not-allowed; }
button:disabled:hover { background: none; color: inherit; }
input, textarea, select {
  font: inherit; color: inherit; background: none; border: 1px solid var(--rule-soft);
  padding: 6px 10px; outline: none; border-radius: 0; width: 100%;
}
input:focus, textarea:focus { border-color: var(--ink); }
input::placeholder, textarea::placeholder { color: var(--ink-faint); }
a { color: inherit; }

/* ---------- 登录 ---------- */
.login-screen {
  min-height: 100vh; min-height: 100dvh; padding: 24px 16px;
  display: flex; align-items: center; justify-content: center;
  background-image: radial-gradient(circle at 1px 1px, rgba(17,17,17,0.07) 1px, transparent 0);
  background-size: 22px 22px;
}
.login-card {
  width: min(394px, 100%); padding: clamp(22px, 6vw, 34px);
  border: 1px solid var(--rule); background: var(--paper);
}
.login-heading, .qr-meta, .confirm-actions {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
}
.login-heading { margin-bottom: 24px; }
.login-card h1 { display: flex; align-items: center; gap: 12px; font-size: 21px; }
.login-card h1::before {
  content: ''; width: 5px; height: 22px; background: var(--ink); transform: rotate(-8deg);
}
.login-card a { color: var(--ink-soft); font-size: 13px; text-underline-offset: 4px; }
.login-card a:hover { color: var(--ink); }
.login-card p { color: var(--ink-soft); font-size: 14px; line-height: 1.8; overflow-wrap: anywhere; }
.login-card label { display: block; font-size: 13px; margin-bottom: 8px; }
.login-card input { height: 44px; font-size: 16px; margin-bottom: 18px; }
.login-card button { min-height: 44px; }
.login-card .primary { width: 100%; color: var(--paper); background: var(--ink); }
.login-card .primary:hover { background: #333; }
.login-card button:focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; }
.login-error { color: var(--bad); font-size: 13px; margin-bottom: 14px; line-height: 1.6; }
.login-error:empty { display: none; }
#confirm-auth:not([hidden]) + .login-error { margin: 14px 0 0; }
.login-tabs { display: flex; margin-bottom: 24px; border-bottom: 1px solid var(--rule-soft); }
.login-tabs .tab {
  flex: 1; border: none; border-bottom: 2px solid transparent;
  color: var(--ink-soft); text-align: center; margin-bottom: -1px;
}
.login-tabs .tab:hover { background: none; color: var(--ink); }
.login-tabs .tab.active { color: var(--ink); border-bottom-color: var(--ink); font-weight: 600; }
.qr-frame {
  display: grid; place-items: center; width: min(249px, 100%); aspect-ratio: 1;
  margin: 0 auto 16px; border: 1px solid var(--rule-soft);
}
#qr-img { display: block; max-width: 100%; image-rendering: pixelated; }
#qr-status { text-align: center; font-size: 13px; margin-bottom: 12px; }
.qr-meta { border-top: 1px solid var(--rule-soft); padding-top: 12px; }
.qr-pair { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--ink-soft); }
.qr-pair strong { color: var(--ink); font-size: 21px; letter-spacing: 0.1em; }
.qr-time { color: var(--ink-soft); font-size: 13px; font-variant-numeric: tabular-nums; }
#btn-qr-refresh { padding: 0 4px; border: none; text-decoration: underline; text-underline-offset: 4px; }
#btn-qr-refresh:hover { background: var(--paper-dim); color: var(--ink); }
#btn-qr-copy { width: 100%; font-size: 13px; margin-top: 8px; }
#confirm-details { margin: 20px 0; padding: 16px 0; border-bottom: 1px solid var(--rule-soft); }
.confirm-actions button { flex: 1; }
#confirm-result { display: block; margin-top: 24px; text-align: center; }

/* ---------- 主框架 ---------- */
.topbar {
  display: flex; align-items: center; gap: 24px;
  padding: 0 24px; height: 52px; border-bottom: 1px solid var(--ink);
  position: sticky; top: 0; background: var(--paper); z-index: 10;
}
.topbar .brand { font-weight: 700; font-size: 15px; white-space: nowrap; }
.topbar nav { display: flex; gap: 0; flex: 1; }
.topbar nav button {
  border: none; border-bottom: 2px solid transparent; border-radius: 0;
  padding: 14px 16px 12px; background: none; color: var(--ink-soft);
}
.topbar nav button:hover { background: none; color: var(--ink); }
.topbar nav button.active { color: var(--ink); border-bottom-color: var(--ink); font-weight: 600; }
.topbar nav button { position: relative; white-space: nowrap; }
#nav-comments.has-pending::after {
  content: ''; position: absolute; top: 10px; right: 5px; width: 6px; height: 6px;
  background: var(--bad); border-radius: 50%;
}
.topbar .spacer { flex: 1; }
.topbar nav + .spacer { display: none; }

.view { padding: 24px; max-width: 1200px; margin: 0 auto; }

/* ---------- 概览 ---------- */
.stat-row { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 16px; margin-bottom: 28px; }
.stat-card {
  border: 1px solid var(--rule-soft); padding: 20px; text-align: left;
}
.stat-card .label { display: block; font-size: 12px; color: var(--ink-soft); margin-bottom: 8px; }
.stat-card .value { display: block; font-size: 30px; font-weight: 700; line-height: 1; overflow-wrap: anywhere; }
button.stat-card .label::after { content: ' →'; }
button.stat-card:hover .label { color: inherit; }
#stat-pending:not([data-empty]) { color: var(--warn); }
button.stat-card:hover #stat-pending { color: inherit; }
.chart-box { border: 1px solid var(--rule-soft); padding: 20px; margin-bottom: 28px; }
.chart-box h3 { font-size: 14px; margin-bottom: 16px; font-weight: 600; }
.chart-svg { width: 100%; height: 180px; display: block; }
.top-table { width: 100%; border-collapse: collapse; }
.top-table th, .top-table td {
  text-align: left; padding: 8px 12px; border-bottom: 1px solid var(--rule-soft); font-size: 13px;
}
.top-table th { color: var(--ink-soft); font-weight: 600; font-size: 12px; }
.top-table td.num, .top-table th.num { text-align: right; }
.top-table td:first-child { overflow-wrap: anywhere; }

/* ---------- 文章列表 ---------- */
.section-head {
  display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px;
}
.section-head h2 { font-size: 18px; font-weight: 700; }
.posts-table { width: 100%; border-collapse: collapse; }
.posts-table th, .posts-table td {
  text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--rule-soft); font-size: 13px;
}
.posts-table th { color: var(--ink-soft); font-weight: 600; font-size: 12px; }
.posts-table .actions { white-space: nowrap; text-align: right; }
.posts-table .actions button { margin-left: 6px; padding: 3px 10px; font-size: 12px; }
.empty-msg { color: var(--ink-faint); padding: 40px 0; text-align: center; }

/* ---------- 评论管理 ---------- */
.comment-toolbar, .comment-filters, .comment-meta, .comment-actions, .comment-pager {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
}
.comment-toolbar { justify-content: space-between; margin-bottom: 16px; }
.comment-filters button { border-color: var(--rule-soft); }
.comment-filters [aria-pressed="true"] { color: var(--paper); background: var(--ink); border-color: var(--ink); }
.comment-note, .comment-meta, .comment-source { font-size: 13px; line-height: 1.65; color: var(--ink-soft); }
.comment-note { margin-bottom: 16px; }
.comment-item { border-top: 1px solid var(--rule-soft); padding: 20px 0; overflow-wrap: anywhere; }
.comment-meta strong { color: var(--ink); font-size: 14px; }
.comment-status { font-size: 12px; padding: 1px 7px; color: var(--warn); background: var(--code-bg); }
.comment-status.approved { color: var(--ok); }
.comment-text { margin: 12px 0; white-space: pre-wrap; line-height: 1.8; }
.comment-source { flex: 1 1 240px; min-width: 0; text-underline-offset: 3px; }
.comment-source:hover { color: var(--ink); }
.comment-actions button { font-size: 13px; }
.comment-pager { justify-content: center; margin: 16px 0; gap: 16px; }
#comments-state { color: var(--ink-soft); padding: 20px 0; text-align: center; }
#comments-state:empty { display: none; }
#comments-state.bad { color: var(--bad); }
#view-comments[aria-busy="true"] #comments-list { opacity: .55; pointer-events: none; }

/* ---------- 编辑器 ---------- */
.editor-head { margin-bottom: 16px; }
.editor-head input.title-input {
  font-size: 24px; font-weight: 700; border: none; border-bottom: 2px solid var(--ink);
  border-radius: 0; padding: 8px 0; margin-bottom: 12px;
}
.meta-row { display: flex; gap: 12px; flex-wrap: wrap; }
.meta-row label { flex: 1; min-width: 140px; font-size: 12px; color: var(--ink-soft); }
.meta-row input { font-size: 13px; margin-top: 4px; }
.editor-toolbar {
  display: flex; gap: 4px; flex-wrap: wrap; padding: 8px 0;
  border-top: 1px solid var(--rule-soft); border-bottom: 1px solid var(--rule-soft);
  margin-bottom: 0;
}
.editor-toolbar button {
  border: none; padding: 4px 8px; font-size: 12px; border-radius: 0;
  color: var(--ink-soft); background: none;
}
.editor-toolbar button:hover { background: var(--code-bg); color: var(--ink); }
.editor-toolbar .sep { width: 1px; background: var(--rule-soft); margin: 4px 4px; }
.editor-workspace {
  display: grid; grid-template-columns: 1fr 1fr; gap: 0;
  border: 1px solid var(--rule-soft); min-height: 400px;
}
.editor-workspace textarea {
  border: none; border-right: 1px solid var(--rule-soft); border-radius: 0;
  padding: 16px; font-size: 14px; line-height: 1.7; resize: vertical; min-height: 400px;
  font-family: var(--mono);
}
.preview-pane { padding: 16px; overflow-y: auto; max-height: 600px; background: var(--paper-dim); }
.preview-pane h1, .preview-pane h2, .preview-pane h3 { margin: 16px 0 8px; }
.preview-pane h1 { font-size: 20px; }
.preview-pane h2 { font-size: 17px; }
.preview-pane h3 { font-size: 15px; }
.preview-pane p { margin: 8px 0; line-height: 1.7; }
.preview-pane ul, .preview-pane ol { padding-left: 24px; margin: 8px 0; }
.preview-pane blockquote {
  border-left: 3px solid var(--ink); padding-left: 12px; margin: 8px 0; color: var(--ink-soft);
}
.preview-pane code { background: var(--code-bg); padding: 2px 5px; font-size: 13px; }
.preview-pane pre { background: var(--code-bg); padding: 12px; overflow-x: auto; margin: 8px 0; }
.preview-pane pre code { background: none; padding: 0; }
.preview-pane img { max-width: 100%; }
.editor-footer {
  display: flex; align-items: center; gap: 12px; margin-top: 16px;
}
.editor-footer .status { font-size: 13px; color: var(--ink-soft); flex: 1; }
.status.ok { color: var(--ok); }
.status.bad { color: var(--bad); }

/* ---------- Toast ---------- */
.toast {
  position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
  padding: 10px 20px; background: var(--ink); color: var(--paper);
  font-size: 13px; border-radius: 0; z-index: 100; pointer-events: none;
  animation: toast-in 0.3s var(--ease);
}
@keyframes toast-in { from { opacity: 0; transform: translateX(-50%) translateY(8px); } }

/* ---------- 响应式 ---------- */
@media (max-width: 1024px) {
  .stat-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 768px) {
  .editor-workspace { grid-template-columns: 1fr; }
  .editor-workspace textarea { border-right: none; border-bottom: 1px solid var(--rule-soft); min-height: 200px; }
  .preview-pane { max-height: 300px; }
  .topbar { padding: 0 12px; gap: 12px; }
  .topbar nav button { padding: 14px 10px 12px; font-size: 13px; }
  #nav-comments.has-pending::after { right: 2px; }
  .stat-row { gap: 10px; }
  .stat-card { padding: 15px; }
  .stat-card .value { font-size: 25px; }
  .comment-actions .comment-source { flex-basis: 100%; margin-bottom: 6px; }
  #view-comments button { min-height: 40px; padding: 6px 10px; }
  .view { padding: 16px 12px; }
}
@media (max-width: 480px) {
  .topbar .brand { display: none; }
  .topbar nav { justify-content: space-between; }
  .topbar #btn-logout { padding-inline: 10px; }
  .stat-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .chart-box { padding: 12px; }
}
</style>
</head>
<body>
<noscript>请启用 JavaScript 后刷新管理后台。</noscript>

<!-- 登录 -->
<main id="login" class="login-screen" hidden>
  <div class="login-card">
    <div class="login-heading"><h1>博客管理</h1><a href="/">返回博客</a></div>
    <div class="login-tabs" role="group" aria-label="登录方式">
      <button id="tab-password" class="tab active" data-tab="password" aria-pressed="true" aria-controls="login-password-form">密码登录</button>
      <button id="tab-qr" class="tab" data-tab="qr" aria-pressed="false" aria-controls="login-qr-form">扫码登录</button>
    </div>
    <form id="login-password-form" method="post">
      <label for="login-password">管理员密码</label>
      <input type="password" id="login-password" autocomplete="current-password" placeholder="请输入密码" required>
      <div id="login-error" class="login-error" role="alert"></div>
      <button id="btn-login" class="primary" type="submit">登录</button>
    </form>
    <div id="login-qr-form" hidden>
      <div class="qr-frame">
        <img id="qr-img" alt="手机扫码登录博客管理后台" hidden>
        <span id="qr-placeholder">正在生成二维码…</span>
      </div>
      <p id="qr-status" role="status"></p>
      <div class="qr-meta">
        <div class="qr-pair">核对码 <strong id="qr-code">------</strong></div>
        <span class="qr-time" id="qr-time" aria-label="剩余时间"></span>
        <button id="btn-qr-refresh" aria-label="刷新二维码">刷新</button>
      </div>
      <button class="ghost" id="btn-qr-copy" hidden>复制确认链接</button>
    </div>
  </div>
</main>

<!-- 手机扫码确认 -->
<main id="confirm-screen" class="login-screen" hidden>
  <div class="login-card">
    <div class="login-heading"><h1 id="confirm-title">确认登录</h1></div>
    <p id="confirm-msg" role="status">正在检查二维码…</p>
    <div id="confirm-details" class="qr-meta" hidden>
      <div class="qr-pair">核对码 <strong id="confirm-code"></strong></div>
      <span class="qr-time" id="confirm-time" aria-label="剩余时间"></span>
    </div>
    <form id="confirm-auth" method="post" hidden>
      <label for="confirm-password">先验证管理员密码，再确认电脑登录</label>
      <input type="password" id="confirm-password" autocomplete="current-password" placeholder="请输入密码" required>
      <button type="submit" id="btn-verify" class="primary">验证身份</button>
    </form>
    <div id="confirm-error" class="login-error" role="alert"></div>
    <div id="confirm-actions" class="confirm-actions" hidden>
      <button id="btn-decline" class="ghost">拒绝</button>
      <button id="btn-confirm" class="primary">确认登录</button>
    </div>
    <a id="confirm-result" href="/admin" hidden>返回管理后台</a>
  </div>
</main>

<!-- 主界面 -->
<div id="app" hidden>
  <header class="topbar">
    <span class="brand">博客管理</span>
    <nav>
      <button id="nav-dashboard" class="active" data-view="dashboard">概览</button>
      <button id="nav-posts" data-view="posts">文章</button>
      <button id="nav-comments" data-view="comments">评论</button>
      <button id="nav-write" data-view="write">写作</button>
    </nav>
    <span class="spacer"></span>
    <button id="btn-logout" class="ghost">退出</button>
  </header>

  <!-- 概览 -->
  <main id="view-dashboard" class="view">
    <div class="stat-row">
      <div class="stat-card"><div class="label">今日访问</div><div class="value" id="stat-today">—</div></div>
      <div class="stat-card"><div class="label">本周访问</div><div class="value" id="stat-week">—</div></div>
      <div class="stat-card"><div class="label">总访问</div><div class="value" id="stat-total">—</div></div>
      <div class="stat-card"><div class="label">在线人数</div><div class="value" id="stat-online">—</div></div>
      <button class="stat-card" data-comments="approved"><span class="label">已公开评论</span><span class="value" id="stat-comments">—</span></button>
      <button class="stat-card" data-comments="pending"><span class="label">待审核评论</span><span class="value" id="stat-pending" data-empty>—</span></button>
    </div>
    <div class="chart-box">
      <h3>最近 30 天</h3>
      <svg id="trend-chart" class="chart-svg" viewBox="0 0 700 180" preserveAspectRatio="none"></svg>
    </div>
    <div class="chart-box">
      <h3>热门页面 TOP 10</h3>
      <table class="top-table">
        <thead><tr><th>路径</th><th class="num">访问量</th></tr></thead>
        <tbody id="top-pages"></tbody>
      </table>
    </div>
  </main>

  <!-- 文章列表 -->
  <main id="view-posts" class="view" hidden>
    <div class="section-head">
      <h2>文章</h2>
      <button id="btn-new-post">写新的</button>
    </div>
    <table class="posts-table">
      <thead><tr><th>标题</th><th>文件名</th><th class="num">大小</th><th class="num">操作</th></tr></thead>
      <tbody id="posts-body"></tbody>
    </table>
    <div id="posts-empty" class="empty-msg" hidden>没有文章</div>
  </main>

  <!-- 评论管理 -->
  <main id="view-comments" class="view" hidden>
    <div class="section-head">
      <h2>评论管理</h2>
      <button id="comments-refresh" class="ghost">刷新</button>
    </div>
    <div class="comment-toolbar">
      <div class="comment-filters" role="group" aria-label="按审核状态筛选">
        <button data-filter="pending" aria-pressed="true">待审核 <span id="comments-pending"></span></button>
        <button data-filter="approved" aria-pressed="false">已公开 <span id="comments-approved"></span></button>
        <button data-filter="all" aria-pressed="false">全部</button>
      </div>
    </div>
    <p class="comment-note">评论通过审核后才会公开。隐藏的评论会回到待审核列表。</p>
    <p id="comments-state" role="status"></p>
    <div id="comments-list"></div>
    <nav id="comments-pager" class="comment-pager" aria-label="评论分页" hidden>
      <button id="comments-prev" class="ghost">上一页</button>
      <span id="comments-page"></span>
      <button id="comments-next" class="ghost">下一页</button>
    </nav>
  </main>

  <!-- 编辑器 -->
  <main id="view-write" class="view" hidden>
    <div class="editor-head">
      <input id="ed-title" class="title-input" placeholder="在这里写标题…" autocomplete="off" spellcheck="false">
      <div class="meta-row">
        <label>标签<input id="ed-tags" placeholder="用逗号隔开，如：随笔, 生活" autocomplete="off"></label>
        <label>分类<input id="ed-categories" placeholder="如：随笔" autocomplete="off"></label>
        <label>日期<input id="ed-date" type="datetime-local" autocomplete="off"></label>
        <label>文件名<input id="ed-file" placeholder="留空自动生成" autocomplete="off" spellcheck="false"></label>
      </div>
    </div>
    <div class="editor-toolbar">
      <button data-md="h2" title="二级标题">H2</button>
      <button data-md="h3" title="三级标题">H3</button>
      <span class="sep"></span>
      <button data-md="bold" title="粗体"><b>B</b></button>
      <button data-md="italic" title="斜体"><i>I</i></button>
      <button data-md="code" title="行内代码">&lt;code&gt;</button>
      <span class="sep"></span>
      <button data-md="ul" title="无序列表">&bull; 列表</button>
      <button data-md="ol" title="有序列表">1. 列表</button>
      <button data-md="quote" title="引用">&gt; 引用</button>
      <button data-md="codeblock" title="代码块">{ }</button>
      <span class="sep"></span>
      <button data-md="link" title="链接">链接</button>
      <button data-md="image" title="插入图片">图片</button>
    </div>
    <div class="editor-workspace">
      <textarea id="ed-body" placeholder="用 Markdown 写正文…" spellcheck="false"></textarea>
      <div class="preview-pane"><article id="ed-preview"></article></div>
    </div>
    <div class="editor-footer">
      <span id="ed-status" class="status">就绪</span>
      <span id="ed-counter" style="font-size:13px;color:var(--ink-faint);">0 字</span>
      <button id="btn-back" class="ghost">返回列表</button>
      <button id="btn-publish">发布更新</button>
    </div>
    <input type="file" id="ed-file-image" accept="image/*" hidden>
  </main>
</div>

<div id="toast" class="toast" hidden></div>

<script>
(function() {
'use strict';

var $ = function(id) { return document.getElementById(id); };

var views = ['dashboard', 'posts', 'comments', 'write'];
var editingSha = '';
var editingFile = '';
var statsTimer, statsRevision = 0;
var commentFilter = 'pending', commentCursors = [null], commentNext = null, commentRevision = 0;

function show(view, filter) {
  clearTimeout(statsTimer);
  statsRevision++;
  commentRevision++;
  for (var i = 0; i < views.length; i++) {
    var el = $('view-' + views[i]);
    if (el) el.hidden = views[i] !== view;
    var nav = $('nav-' + views[i]);
    if (nav) nav.classList.toggle('active', views[i] === view);
  }
  if (view === 'dashboard') loadStats();
  if (view === 'posts') loadPosts();
  if (view === 'comments') filterComments(filter || 'pending');
}

function toast(msg) {
  var el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(el._timer);
  el._timer = setTimeout(function() { el.hidden = true; }, 3000);
}

async function api(path, options) {
  var res = await fetch(path, Object.assign({
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
  }, options || {}));
  var data = await res.json().catch(function() { return {}; });
  if (!res.ok || !data.ok) {
    var error = new Error(data.error || '请求失败，请稍后再试');
    error.status = res.status;
    if (res.status === 401 && !$('app').hidden) {
      showLogin();
      error.message = '请重新登录';
    }
    throw error;
  }
  return data;
}

function post(path, body, options) {
  return api(path, Object.assign({ method: 'POST', body: JSON.stringify(body) }, options));
}

function errorText(err) {
  return err.status ? err.message : '网络连接失败，请稍后重试';
}

function countdown(el, ttl, onExpire) {
  var deadline = Date.now() + ttl * 1000;
  function tick() {
    var seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    el.textContent = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' +
      String(seconds % 60).padStart(2, '0');
    if (!seconds) {
      clearInterval(timer);
      onExpire();
    }
  }
  var timer = setInterval(tick, 1000);
  tick();
  return timer;
}

/* ============ 电脑扫码登录 ============ */

var activeQr = null;
var localPreview = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
var scanHint = localPreview ? '本机预览，请在无痕窗口打开确认链接。' : '用手机相机扫码，核对两端数字后确认。';

function switchTab(tab) {
  var isQr = tab === 'qr';
  document.querySelectorAll('.login-tabs .tab').forEach(function(btn) {
    var active = btn.dataset.tab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  $('login-password-form').hidden = isQr;
  $('login-qr-form').hidden = !isQr;
  $('login-password').value = '';
  $('login-error').textContent = '';
  if (isQr) startQrLogin();
  else stopQrLogin(true);
}

document.querySelectorAll('.login-tabs .tab').forEach(function(btn) {
  btn.addEventListener('click', function() {
    if (!this.classList.contains('active')) switchTab(this.dataset.tab);
  });
});
$('btn-qr-refresh').addEventListener('click', startQrLogin);
$('btn-qr-copy').addEventListener('click', async function() {
  if (!activeQr || !activeQr.token) return;
  var link = location.origin + '/admin/confirm#token=' + activeQr.token;
  try {
    await navigator.clipboard.writeText(link);
    toast('已复制，请在无痕窗口打开');
  } catch (err) { prompt('请复制此确认链接，在无痕窗口打开', link); }
});

function stopQrLogin(cancel) {
  var qr = activeQr;
  if (!qr) return;
  activeQr = null;
  clearTimeout(qr.poll);
  clearInterval(qr.clock);
  qr.controller.abort();
  if (cancel && qr.token) {
    post('/api/qr/cancel', { token: qr.token }, { keepalive: true }).catch(function() {});
  }
}

function qrMessage(title, hint) {
  $('qr-img').hidden = true;
  $('qr-img').removeAttribute('src');
  $('btn-qr-copy').hidden = true;
  $('qr-placeholder').hidden = false;
  $('qr-placeholder').textContent = title;
  $('qr-code').textContent = '------';
  $('qr-time').textContent = '';
  $('qr-status').textContent = hint;
}

function finishQr(title, hint) {
  stopQrLogin(false);
  qrMessage(title, hint || '点击下方「刷新」获取新二维码。');
  $('btn-qr-refresh').disabled = false;
}

async function startQrLogin() {
  stopQrLogin(false);
  if (!window.isSecureContext) {
    finishQr('需要安全连接', '请通过 HTTPS 打开管理后台。');
    return;
  }
  var qr = { controller: new AbortController() };
  activeQr = qr;
  qrMessage('正在生成二维码…', '请准备好手机相机。');
  $('btn-qr-refresh').disabled = true;
  try {
    var data = await post('/api/qr/create', {}, { signal: qr.controller.signal });
    if (activeQr !== qr) return;
    qr.token = data.token;
    $('qr-img').src = data.image;
    $('qr-img').hidden = false;
    $('qr-placeholder').hidden = true;
    $('qr-code').textContent = data.code;
    $('qr-status').textContent = scanHint;
    $('btn-qr-copy').hidden = !localPreview;
    $('btn-qr-refresh').disabled = false;
    qr.clock = countdown($('qr-time'), data.ttl, function() { finishQr('二维码已过期'); });
    qr.poll = setTimeout(function() { pollQr(qr); }, 1800);
  } catch (err) {
    if (activeQr === qr) finishQr('未能生成二维码', errorText(err));
  }
}

async function pollQr(qr) {
  if (activeQr !== qr) return;
  try {
    var data = await post('/api/qr/poll', { token: qr.token }, { signal: qr.controller.signal });
    if (activeQr !== qr) return;
    if (data.status === 'confirmed') {
      enterAdmin();
      return;
    }
    if (data.status === 'expired') return finishQr('二维码已过期');
    if (data.status === 'declined') return finishQr('手机已拒绝登录');
    $('qr-status').textContent = data.status === 'scanned'
      ? '已扫码，请核对两端数字后确认登录。' : scanHint;
  } catch (err) {
    if (activeQr !== qr) return;
    if (err.status) return finishQr('扫码登录中断', errorText(err));
    $('qr-status').textContent = '连接中断，正在重试…';
  }
  // 等待上次请求结束再轮询，切换登录方式或刷新时会同时取消请求和计时器。
  qr.poll = setTimeout(function() { pollQr(qr); }, 1800);
}

window.addEventListener('pagehide', function() { stopQrLogin(true); });
window.addEventListener('pageshow', function(event) {
  if (event.persisted) location.reload();
});

/* ============ 密码登录与手机身份验证 ============ */

function bindPasswordForm(form, input, button, error, onSuccess) {
  $(form).addEventListener('submit', async function(event) {
    event.preventDefault();
    var btn = $(button);
    if (btn.disabled) return;
    var label = btn.textContent;
    $(error).textContent = '';
    btn.disabled = true;
    btn.textContent = '正在验证…';
    try {
      await post('/api/login', { password: $(input).value });
      $(input).value = '';
      await onSuccess();
    } catch (err) {
      $(error).textContent = errorText(err);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  });
}

function showLogin() {
  clearTimeout(statsTimer);
  statsRevision++;
  commentRevision++;
  $('comments-list').replaceChildren();
  updateCommunityStats(null, null, null);
  $('app').hidden = true;
  $('login').hidden = false;
  switchTab('password');
}

function enterAdmin() {
  stopQrLogin(false);
  $('login').hidden = true;
  $('app').hidden = false;
  show('dashboard');
}

bindPasswordForm('login-password-form', 'login-password', 'btn-login', 'login-error', enterAdmin);

$('btn-logout').addEventListener('click', async function() {
  try {
    await post('/api/logout', {});
    showLogin();
  } catch (err) { toast(errorText(err)); }
});

/* ============ 手机扫码确认 ============ */

function initConfirm() {
  $('confirm-screen').hidden = false;
  // 扫码器可能在同一标签页里只更新链接片段，重新读取新的登录请求。
  window.addEventListener('hashchange', function() { location.reload(); });
  var token = new URLSearchParams(location.hash.slice(1)).get('token');
  var timer;
  var finished = false;

  function finish(title, message) {
    finished = true;
    clearInterval(timer);
    $('confirm-title').textContent = title;
    $('confirm-msg').textContent = message;
    $('confirm-password').value = '';
    $('confirm-error').textContent = '';
    $('confirm-details').hidden = $('confirm-actions').hidden = $('confirm-auth').hidden = true;
    $('confirm-result').hidden = false;
    history.replaceState(null, '', location.pathname);
  }

  function expired() {
    finish('二维码已失效', '请在电脑上刷新二维码，然后重新扫码。');
  }

  function requirePassword(required) {
    $('confirm-auth').hidden = !required;
    $('confirm-actions').hidden = required;
  }

  async function scan(afterLogin) {
    try {
      var data = await post('/api/qr/scan', { token: token });
      if (finished) return;
      $('confirm-msg').textContent = '电脑将登录 ' + location.host +
        ' 的博客管理后台。请确认是你本人发起，且两端核对码一致。';
      $('confirm-code').textContent = data.code;
      $('confirm-details').hidden = false;
      requirePassword(!data.authenticated);
      if (afterLogin && !data.authenticated) $('confirm-error').textContent = '请允许浏览器使用 Cookie 后重试。';
      clearInterval(timer);
      timer = countdown($('confirm-time'), data.ttl, expired);
    } catch (err) {
      if (err.status === 410) expired();
      else finish('无法验证二维码', errorText(err) + '。请重新扫码。');
    }
  }

  async function decide(approve) {
    $('btn-confirm').disabled = $('btn-decline').disabled = true;
    $('confirm-error').textContent = '';
    try {
      await post(approve ? '/api/qr/confirm' : '/api/qr/decline', { token: token });
      if (approve) finish('已确认登录', '请回到电脑查看登录结果。你可以关闭此页面。');
      else finish('已拒绝登录', '本次二维码已失效。你可以关闭此页面。');
    } catch (err) {
      if (finished) return;
      if (err.status === 410) return expired();
      if (err.status === 401) requirePassword(true);
      $('confirm-error').textContent = errorText(err);
    } finally {
      $('btn-confirm').disabled = $('btn-decline').disabled = false;
    }
  }

  if (!token || !/^[a-f0-9]{32}$/.test(token)) return expired();
  bindPasswordForm('confirm-auth', 'confirm-password', 'btn-verify', 'confirm-error', function() {
    return scan(true);
  });
  $('btn-confirm').addEventListener('click', function() { decide(true); });
  $('btn-decline').addEventListener('click', function() { decide(false); });
  scan(false);
}

/* ============ 概览 ============ */

function updateCommunityStats(online, approved, pending) {
  $('stat-online').textContent = online == null ? '—' : online;
  $('stat-comments').textContent = approved == null ? '—' : approved;
  $('stat-pending').textContent = pending == null ? '—' : pending;
  $('stat-pending').toggleAttribute('data-empty', !pending);
  $('comments-approved').textContent = approved == null ? '' : approved;
  $('comments-pending').textContent = pending == null ? '' : pending;
  $('nav-comments').classList.toggle('has-pending', pending > 0);
  $('nav-comments').setAttribute('aria-label', pending ? '评论，' + pending + ' 条待审核' : '评论');
}

async function loadStats() {
  clearTimeout(statsTimer);
  var revision = ++statsRevision;
  try {
    var data = await api('/api/admin/stats');
    if (revision !== statsRevision) return;
    $('stat-today').textContent = data.today;
    $('stat-week').textContent = data.week;
    $('stat-total').textContent = data.total;
    updateCommunityStats(data.online, data.comments, data.pending);
    renderTrend(data.trend || []);
    renderTop(data.top || []);
  } catch (e) {
    if (revision !== statsRevision) return;
    $('stat-online').textContent = '—';
    toast(errorText(e));
  } finally {
    if (revision === statsRevision && !document.hidden) statsTimer = setTimeout(loadStats, 45000);
  }
}

document.addEventListener('visibilitychange', function() {
  clearTimeout(statsTimer);
  if (!document.hidden && !$('app').hidden && !$('view-dashboard').hidden) loadStats();
});

function renderTrend(trend) {
  var svg = $('trend-chart');
  svg.innerHTML = '';
  if (!trend.length) return;

  // 补全 30 天（没数据的日期补 0）
  var days = [];
  var map = {};
  for (var i = 0; i < trend.length; i++) map[trend[i].date] = trend[i].n;
  var now = new Date();
  for (var d = 29; d >= 0; d--) {
    var dt = new Date(now.getTime() - d * 86400000);
    var key = dt.toISOString().slice(0, 10);
    days.push({ date: key, n: map[key] || 0 });
  }

  var max = 1;
  for (var j = 0; j < days.length; j++) if (days[j].n > max) max = days[j].n;

  var W = 700, H = 180, pad = 4;
  var barW = (W - pad * 2) / days.length;
  var ns = 'http://www.w3.org/2000/svg';

  for (var k = 0; k < days.length; k++) {
    var h = (days[k].n / max) * (H - 24);
    if (h < 1 && days[k].n > 0) h = 1;
    var rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', (pad + k * barW + 1).toFixed(1));
    rect.setAttribute('y', (H - 20 - h).toFixed(1));
    rect.setAttribute('width', Math.max(barW - 2, 1).toFixed(1));
    rect.setAttribute('height', Math.max(h, 0).toFixed(1));
    rect.setAttribute('fill', days[k].n > 0 ? '#111' : '#e2e2e2');
    var title = document.createElementNS(ns, 'title');
    title.textContent = days[k].date + ': ' + days[k].n;
    rect.appendChild(title);
    svg.appendChild(rect);
  }

  // 日期标签：首尾 + 中间
  var labels = [0, 14, 29];
  for (var m = 0; m < labels.length; m++) {
    var text = document.createElementNS(ns, 'text');
    text.setAttribute('x', pad + labels[m] * barW + barW / 2);
    text.setAttribute('y', H - 4);
    text.setAttribute('font-size', '10');
    text.setAttribute('fill', '#999');
    text.setAttribute('text-anchor', m === 0 ? 'start' : m === 29 ? 'end' : 'middle');
    text.textContent = days[labels[m]].date.slice(5);
    svg.appendChild(text);
  }
}

function renderTop(top) {
  var tbody = $('top-pages');
  tbody.innerHTML = '';
  if (!top.length) {
    tbody.innerHTML = '<tr><td colspan="2" style="color:#999;text-align:center;padding:20px;">暂无数据</td></tr>';
    return;
  }
  for (var i = 0; i < top.length; i++) {
    var tr = document.createElement('tr');
    tr.innerHTML = '<td>' + escHtml(top[i].path) + '</td><td class="num">' + top[i].count + '</td>';
    tbody.appendChild(tr);
  }
}

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* ============ 评论管理 ============ */

function setCommentsBusy(busy) {
  $('view-comments').setAttribute('aria-busy', String(busy));
  $('view-comments').querySelectorAll('button').forEach(function(btn) { btn.disabled = busy; });
  $('comments-prev').disabled = busy || commentCursors.length === 1;
  $('comments-next').disabled = busy || !commentNext;
}

function filterComments(status) {
  commentFilter = status;
  commentCursors = [null];
  document.querySelectorAll('[data-filter]').forEach(function(button) {
    button.setAttribute('aria-pressed', String(status === button.dataset.filter));
  });
  loadComments(true);
}

function commentNode(tag, cls, text) {
  var node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function renderComment(comment) {
  var approved = comment.status === 'approved';
  var row = commentNode('article', 'comment-item');
  var meta = commentNode('div', 'comment-meta');
  var name = commentNode('strong', '', comment.name);
  name.dir = 'auto';
  meta.append(name, commentNode('span', 'comment-status' + (approved ? ' approved' : ''),
    approved ? '已公开' : '待审核'));
  var stamp = new Date(comment.createdAt);
  var date = commentNode('time', '', stamp.toLocaleString('zh-CN', { hour12: false }));
  date.dateTime = stamp.toISOString();
  meta.append(date, commentNode('span', '', '#' + comment.id));
  if (comment.parentId) {
    var reply = '回复 #' + comment.parentId + (comment.parentName ? ' · ' + comment.parentName : '');
    meta.append(commentNode('span', '', reply));
  }
  var body = commentNode('p', 'comment-text', comment.text);
  body.dir = 'auto';
  var actions = commentNode('div', 'comment-actions');
  var source = commentNode('a', 'comment-source', comment.title || comment.path);
  var url = new URL(location.origin);
  url.pathname = comment.path;
  url.hash = 'comments';
  source.href = url.href;
  source.target = '_blank';
  source.rel = 'noopener noreferrer';
  source.title = url.pathname;
  var toggle = commentNode('button', '', approved ? '隐藏' : '通过审核');
  var remove = commentNode('button', 'danger', '删除');
  toggle.addEventListener('click', function() { moderateComment(comment.id, approved ? 'hide' : 'approve'); });
  remove.addEventListener('click', function() { moderateComment(comment.id, 'delete'); });
  actions.append(source, toggle, remove);
  row.append(meta, body, actions);
  return row;
}

async function loadComments(changePage) {
  var revision = ++commentRevision;
  var state = $('comments-state');
  var list = $('comments-list');
  var before = commentCursors[commentCursors.length - 1];
  var url = '/api/admin/comments?status=' + commentFilter + (before ? '&before=' + before : '');
  commentNext = null;
  if (changePage) {
    list.replaceChildren();
    window.scrollTo(0, 0);
  }
  state.className = '';
  state.textContent = changePage ? '正在获取评论…' : '';
  setCommentsBusy(true);
  try {
    var data = await api(url);
    if (revision !== commentRevision) return;
    // 审核或删除最后一页的最后一条后，自动退回上一页。
    if (!data.comments.length && before) {
      commentCursors.pop();
      return loadComments(true);
    }
    updateCommunityStats(data.online, data.total, data.pending);
    list.replaceChildren.apply(list, data.comments.map(renderComment));
    state.textContent = data.comments.length ? '' :
      { pending: '暂无待审核评论', approved: '暂无公开评论', all: '还没有评论' }[commentFilter];
    commentNext = data.nextCursor;
  } catch (err) {
    if (revision !== commentRevision) return;
    list.replaceChildren();
    state.className = 'bad';
    state.textContent = errorText(err) + '。请点击刷新重试。';
  } finally {
    if (revision === commentRevision) {
      $('comments-pager').hidden = !commentNext && !before;
      $('comments-page').textContent = '第 ' + commentCursors.length + ' 页';
      setCommentsBusy(false);
    }
  }
}

async function moderateComment(id, action) {
  if (action === 'delete' && !confirm('永久删除评论 #' + id + '？此操作无法撤销，已有回复会保留。')) return;
  var revision = ++commentRevision;
  setCommentsBusy(true);
  try {
    await post('/api/admin/comments', { id: id, action: action });
    if (revision !== commentRevision) return;
    toast({ approve: '评论已公开', hide: '评论已隐藏，已移至待审核列表', delete: '评论已删除' }[action]);
    await loadComments(false);
  } catch (err) {
    if (revision !== commentRevision) return;
    setCommentsBusy(false);
    toast(errorText(err));
  }
}

document.querySelectorAll('[data-comments]').forEach(function(button) {
  button.addEventListener('click', function() { show('comments', button.dataset.comments); });
});
document.querySelectorAll('[data-filter]').forEach(function(button) {
  button.addEventListener('click', function() { filterComments(button.dataset.filter); });
});
$('comments-refresh').addEventListener('click', function() { filterComments(commentFilter); });
$('comments-prev').addEventListener('click', function() {
  commentCursors.pop();
  loadComments(true);
});
$('comments-next').addEventListener('click', function() {
  commentCursors.push(commentNext);
  loadComments(true);
});

/* ============ 文章列表 ============ */

async function loadPosts() {
  var tbody = $('posts-body');
  var empty = $('posts-empty');
  tbody.innerHTML = '';
  empty.hidden = true;
  try {
    var data = await api('/api/admin/posts');
    if (!data.posts.length) { empty.hidden = false; return; }
    for (var i = 0; i < data.posts.length; i++) {
      var p = data.posts[i];
      var tr = document.createElement('tr');
      var title = p.name.replace(/\\.md$/, '');
      tr.innerHTML =
        '<td>' + escHtml(title) + '</td>' +
        '<td style="color:#999;">' + escHtml(p.name) + '</td>' +
        '<td class="num">' + formatSize(p.size) + '</td>' +
        '<td class="num actions">' +
          '<button class="ghost" data-edit="' + escAttr(p.name) + '">编辑</button>' +
          '<button class="danger" data-del="' + escAttr(p.name) + '">删除</button>' +
        '</td>';
      tbody.appendChild(tr);
    }
  } catch (e) {
    toast(e.message);
  }
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

function escAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

$('posts-body').addEventListener('click', async function(e) {
  var edit = e.target.getAttribute && e.target.getAttribute('data-edit');
  var del = e.target.getAttribute && e.target.getAttribute('data-del');
  if (edit) {
    await openPost(edit);
  } else if (del) {
    if (!confirm('确定要删除「' + del + '」吗？')) return;
    try {
      await api('/api/admin/delete', { method: 'POST', body: JSON.stringify({ file: del }) });
      toast('已删除');
      loadPosts();
    } catch (err) { toast(err.message); }
  }
});

$('btn-new-post').addEventListener('click', function() { openEditor(null); });

async function openPost(file) {
  try {
    var data = await api('/api/admin/post?file=' + encodeURIComponent(file));
    openEditor(data);
  } catch (e) { toast(e.message); }
}

/* ============ 编辑器 ============ */

function openEditor(post) {
  editingSha = post ? (post.sha || '') : '';
  editingFile = post ? (post.file || '') : '';

  if (post && post.text) {
    // 解析 front matter
    var match = /^---\\r?\\n([\\s\\S]*?)\\r?\\n---\\r?\\n?/.exec(post.text);
    var meta = { title: '', date: '', tags: [], categories: [] };
    var body = post.text;
    if (match) {
      body = post.text.slice(match[0].length);
      var lines = match[1].split(/\\r?\\n/);
      var currentKey = null;
      for (var i = 0; i < lines.length; i++) {
        var kv = /^(\\w+):\\s*(.*)$/.exec(lines[i]);
        if (kv) {
          currentKey = kv[1];
          var val = kv[2].trim();
          if (!val || val === '[]') meta[currentKey] = [];
          else meta[currentKey] = val.replace(/^['"]|['"]$/g, '');
          continue;
        }
        var item = /^\\s*-\\s*(.+)$/.exec(lines[i]);
        if (item && currentKey && Array.isArray(meta[currentKey])) {
          meta[currentKey].push(item[1].trim().replace(/^['"]|['"]$/g, ''));
        }
      }
    }

    $('ed-title').value = meta.title || '';
    $('ed-tags').value = Array.isArray(meta.tags) ? meta.tags.join(', ') : '';
    $('ed-categories').value = Array.isArray(meta.categories) ? meta.categories.join(', ') : '';
    $('ed-date').value = toDateInput(meta.date);
    $('ed-file').value = editingFile;
    $('ed-body').value = body.trim();
  } else {
    $('ed-title').value = '';
    $('ed-tags').value = '';
    $('ed-categories').value = '';
    $('ed-date').value = toDateInput('');
    $('ed-file').value = '';
    $('ed-body').value = '';
  }

  setStatus('就绪', '');
  updatePreview();
  show('write');
  $('ed-title').focus();
}

function toDateInput(val) {
  if (!val) {
    var now = new Date();
    var pad = function(n) { return String(n).padStart(2, '0'); };
    return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) +
      'T' + pad(now.getHours()) + ':' + pad(now.getMinutes());
  }
  return String(val).replace(' ', 'T').slice(0, 16);
}

function setStatus(msg, cls) {
  var el = $('ed-status');
  el.textContent = msg;
  el.className = 'status' + (cls ? ' ' + cls : '');
}

/* --- Markdown 预览 --- */

function mdToHtml(md) {
  var html = md.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // 代码块
  html = html.replace(/\`\`\`([\\s\\S]*?)\`\`\`/g, function(_, code) {
    return '<pre><code>' + code.replace(/^\\n|\\n$/g, '') + '</code></pre>';
  });

  // 标题
  html = html.replace(/^#### (.+)$/gm, '<h4>$1</h4>');
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');

  // 粗体、斜体、行内代码
  html = html.replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>');
  html = html.replace(/\\*(.+?)\\*/g, '<em>$1</em>');
  html = html.replace(/\`([^\`]+)\`/g, '<code>$1</code>');

  // 图片和链接
  html = html.replace(/!\\[([^\\]]*)\\]\\(([^)]+)\\)/g, '<img src="$2" alt="$1">');
  html = html.replace(/\\[([^\\]]+)\\]\\(([^)]+)\\)/g, '<a href="$2">$1</a>');

  // 引用
  html = html.replace(/^> (.+)$/gm, '<blockquote>$1</blockquote>');

  // 无序列表
  html = html.replace(/^- (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>[\\s\\S]*?<\\/li>)(?!\\s*<li>)/g, '<ul>$1</ul>');

  // 段落
  html = html.split('\\n\\n').map(function(p) {
    if (p.trim().startsWith('<')) return p;
    return '<p>' + p.replace(/\\n/g, '<br>') + '</p>';
  }).join('\\n');

  return html;
}

function updatePreview() {
  var body = $('ed-body').value;
  $('ed-preview').innerHTML = mdToHtml(body);
  var chars = body.replace(/\\s/g, '').length;
  $('ed-counter').textContent = chars + ' 字';
}

$('ed-body').addEventListener('input', updatePreview);

/* --- 工具栏 --- */

$('ed-body').parentElement.previousElementSibling.addEventListener('click', function(e) {
  var md = e.target.getAttribute && e.target.getAttribute('data-md');
  if (!md) return;
  var ta = $('ed-body');
  var start = ta.selectionStart, end = ta.selectionEnd;
  var sel = ta.value.slice(start, end);
  var before = ta.value.slice(0, start);
  var after = ta.value.slice(end);
  var insert = '';
  var newCursor = start;

  switch (md) {
    case 'h2': insert = '## ' + (sel || '标题') + '\\n'; break;
    case 'h3': insert = '### ' + (sel || '标题') + '\\n'; break;
    case 'bold': insert = '**' + (sel || '粗体') + '**'; newCursor = start + 2; break;
    case 'italic': insert = '*' + (sel || '斜体') + '*'; newCursor = start + 1; break;
    case 'code': insert = '\`' + (sel || 'code') + '\`'; newCursor = start + 1; break;
    case 'ul': insert = '- ' + (sel || '列表项') + '\\n'; break;
    case 'ol': insert = '1. ' + (sel || '列表项') + '\\n'; break;
    case 'quote': insert = '> ' + (sel || '引用') + '\\n'; break;
    case 'codeblock': insert = '\`\`\`\\n' + (sel || 'code') + '\\n\`\`\`\\n'; break;
    case 'link': {
      var url = prompt('链接地址：', 'https://');
      if (!url) return;
      insert = '[' + (sel || '链接文字') + '](' + url + ')';
      break;
    }
    case 'image':
      $('ed-file-image').click();
      return;
  }

  ta.value = before + insert + after;
  ta.selectionStart = ta.selectionEnd = newCursor + insert.length;
  ta.focus();
  updatePreview();
});

/* --- 图片上传 --- */

$('ed-file-image').addEventListener('change', async function() {
  var file = this.files[0];
  if (!file) return;
  setStatus('上传中…', '');
  try {
    var dataUrl = await new Promise(function(resolve, reject) {
      var reader = new FileReader();
      reader.onload = function() { resolve(reader.result); };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    var data = await api('/api/admin/upload', {
      method: 'POST',
      body: JSON.stringify({ name: file.name, dataUrl: dataUrl }),
    });
    var ta = $('ed-body');
    var start = ta.selectionStart;
    var insert = '![' + file.name.replace(/\\.[^.]+$/, '') + '](' + data.url + ')';
    ta.value = ta.value.slice(0, start) + insert + ta.value.slice(ta.selectionEnd);
    ta.selectionStart = ta.selectionEnd = start + insert.length;
    ta.focus();
    updatePreview();
    setStatus('图片已上传', 'ok');
  } catch (e) {
    setStatus('上传失败: ' + e.message, 'bad');
  }
  this.value = '';
});

/* --- 发布 --- */

function buildFrontMatter(title, date, tags, categories) {
  var lines = ['---', 'title: ' + yamlVal(title), 'date: ' + yamlVal(date)];
  if (tags.length) {
    lines.push('tags:');
    for (var i = 0; i < tags.length; i++) lines.push('  - ' + yamlVal(tags[i]));
  } else {
    lines.push('tags: []');
  }
  if (categories.length) {
    lines.push('categories:');
    for (var j = 0; j < categories.length; j++) lines.push('  - ' + yamlVal(categories[j]));
  } else {
    lines.push('categories: []');
  }
  lines.push('---', '');
  return lines.join('\\n');
}

function yamlVal(v) {
  var s = String(v || '').trim();
  if (!s) return "''";
  if (/^[\\w\\u4e00-\\u9fa5][\\w\\u4e00-\\u9fa5 .\\-\\/]*$/.test(s)) return s;
  return JSON.stringify(s);
}

function makeSlug(title) {
  var base = String(title || '').trim();
  var ascii = base.normalize('NFKD')
    .replace(/[\\u0300-\\u036f]/g, '')
    .replace(/[^\\w\\s-]/g, ' ')
    .trim()
    .replace(/\\s+/g, '-')
    .replace(/-+/g, '-')
    .toLowerCase();
  if (/[a-z0-9]/.test(ascii)) return ascii.slice(0, 60).replace(/^-|-$/g, '');
  var chinese = base.replace(/[\\s/\\\\:*?"<>|]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  return chinese || 'post';
}

$('btn-publish').addEventListener('click', async function() {
  var btn = this;
  var title = $('ed-title').value.trim();
  var body = $('ed-body').value.trim();
  if (!title) { setStatus('请先写标题', 'bad'); return; }
  if (!body) { setStatus('正文还是空的', 'bad'); return; }

  btn.disabled = true;
  setStatus('发布中…', '');

  try {
    var file = $('ed-file').value.trim() || makeSlug(title);
    if (!file.endsWith('.md')) file += '.md';
    var date = ($('ed-date').value || '').replace('T', ' ');
    if (date && date.length === 16) date += ':00';
    if (!date) {
      var now = new Date();
      var pad = function(n) { return String(n).padStart(2, '0'); };
      date = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) +
        ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
    }
    var tags = $('ed-tags').value.split(',').map(function(s) { return s.trim(); }).filter(Boolean);
    var cats = $('ed-categories').value.split(',').map(function(s) { return s.trim(); }).filter(Boolean);
    var content = buildFrontMatter(title, date, tags, cats) + body + '\\n';
    var message = (editingFile && editingFile === file) ? 'post: update ' + title : 'post: ' + title;

    await api('/api/admin/publish', {
      method: 'POST',
      body: JSON.stringify({ file: file, content: content, message: message, sha: editingSha || undefined }),
    });

    setStatus('已发布，GitHub Actions 构建中', 'ok');
    toast('发布成功！1-2 分钟后线上可见');
    editingFile = file;
    editingSha = '';
  } catch (e) {
    setStatus('发布失败: ' + e.message, 'bad');
  } finally {
    btn.disabled = false;
  }
});

$('btn-back').addEventListener('click', function() { show('posts'); });

/* ============ 导航 ============ */

var navs = document.querySelectorAll('[data-view]');
for (var n = 0; n < navs.length; n++) {
  navs[n].addEventListener('click', function() {
    show(this.getAttribute('data-view'));
  });
}

/* ============ 启动 ============ */

(async function() {
  if (location.pathname === '/admin/confirm' || location.pathname === '/admin/confirm/') {
    initConfirm();
    return;
  }
  try {
    await api('/api/admin/me');
    enterAdmin();
  } catch (e) {
    showLogin();
    if (e.status !== 401) $('login-error').textContent = errorText(e);
  }
})();

})();
</script>
</body>
</html>`;
