/**
 * Cloudflare Worker：www.xhxh.eu.cc
 *
 * 1. 反向代理 GitHub Pages（原有功能，访客流量走这里）
 * 2. /admin —— 管理后台（登录、访问统计、评论审核、在线写作）
 * 3. /api/* —— 登录认证、访客评论、在线统计和受保护的后台接口
 *
 * 需要的 Secrets（wrangler secret put <NAME>）：
 *   ADMIN_PASSWORD   管理密码
 *   JWT_SECRET       签发登录令牌的随机字符串
 *   GITHUB_TOKEN     GitHub 细粒度 PAT（只给本仓库 Contents 读写）
 *   STUDIO_GITHUB_CLIENT_ID      独立管理应用使用的 GitHub App 客户端 ID
 *   STUDIO_GITHUB_CLIENT_SECRET  仅在服务端换取 GitHub 用户身份
 *   AI_BASE_URL、AI_MODEL、AI_API_KEY   可选，配置完整后启用小桃
 *
 * 需要的绑定（wrangler.jsonc）：
 *   AUTH_STATE       管理员密码锁定、扫码登录和移动端授权会话
 *   SITE_STATS       访问统计、评论和在线状态
 *   COMMUNITY_LIMITER 访客请求限频
 *   QR_LIMITER       限制生成二维码的频率
 *   STUDIO_LIMITER   限制移动端授权和兑换请求频率
 *   AI_LIMITER       限制每个访客的聊天请求频率
 */

import qrcode from 'qrcode-generator';
import { ADMIN_HTML } from './admin-ui.js';
import { studioApi } from './studio-auth.js';
import { handleAi } from './ai-chat.js';

const ORIGIN = 'https://geeked-cn.github.io';
const REPO = 'Geeked-cn/geeked-cn.github.io';
const POSTS_DIR = 'source/_posts';
const UPLOAD_DIR = 'source/img/uploads';

const IMMUTABLE = /\.(?:css|js|mjs|webp|png|jpe?g|gif|svg|ico|woff2?|ttf|otf|avif|mp4)$/i;
const REDIRECTS = {
  '/feed': '/atom.xml',
  '/rss': '/atom.xml',
};

const JWT_TTL = 7 * 24 * 3600;
const COOKIE_NAME = 'admin_token';
const QR_TOKEN_TTL = 120; // 单位为秒
const QR_COOKIE = '__Host-admin_qr';

/* ================================================================
 * JWT（纯 Web Crypto，不依赖外部包）
 * ================================================================ */

const encoder = new TextEncoder();

function b64url(buffer) {
  const bytes = new Uint8Array(buffer);
  let str = '';
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const raw = atob(str);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes.buffer;
}

function toBase64(str) {
  const bytes = encoder.encode(str);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(b64) {
  const raw = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function hmacKey(secret, usage) {
  return crypto.subtle.importKey(
    'raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, [usage]
  );
}

async function signJwt(payload, secret) {
  const header = b64url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64url(encoder.encode(JSON.stringify(payload)));
  const data = header + '.' + body;
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), encoder.encode(data));
  return data + '.' + b64url(sig);
}

async function verifyJwt(token, secret) {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const data = parts[0] + '.' + parts[1];
  try {
    const valid = await crypto.subtle.verify(
      'HMAC', await hmacKey(secret, 'verify'), b64urlDecode(parts[2]), encoder.encode(data)
    );
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    if (payload.sub !== 'admin' || !Number.isFinite(payload.exp) || payload.exp <= Date.now() / 1000) return null;
    return payload;
  } catch { return null; }
}

/* ================================================================
 * 认证
 * ================================================================ */

function getCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return '';
}

async function isAuthed(request, env) {
  const token = getCookie(request, COOKIE_NAME);
  if (!token) return false;
  return (await verifyJwt(token, env.JWT_SECRET)) !== null;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

/* ================================================================
 * 登录（带频率限制）
 * ================================================================ */

async function hashIp(ip) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(ip));
  return b64url(digest);
}

function authState(env) {
  return env.AUTH_STATE.getByName('admin');
}

async function handleLogin(request, env) {
  if (!env.ADMIN_PASSWORD || !env.JWT_SECRET) {
    return json({ ok: false, error: '请先配置 ADMIN_PASSWORD 和 JWT_SECRET' }, 503);
  }

  const body = await readBody(request);
  const password = typeof body?.password === 'string' ? body.password : '';
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const result = await authState(env).attemptLogin(await hashIp(ip), password === env.ADMIN_PASSWORD);
  if (result === 'locked') {
    return json({ ok: false, error: '尝试次数太多，请 10 分钟后再试' }, 429);
  }
  if (result !== 'accepted') {
    return json({ ok: false, error: '密码不对' }, 401);
  }
  return issueSession(env);
}

function cookie(name, value, ttl) {
  return name + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + ttl;
}

async function issueSession(env, data = {}) {
  const token = await signJwt(
    { sub: 'admin', jti: crypto.randomUUID(), exp: Math.floor(Date.now() / 1000) + JWT_TTL },
    env.JWT_SECRET
  );

  const response = json({ ok: true, ...data });
  response.headers.append('set-cookie', cookie(COOKIE_NAME, token, JWT_TTL));
  response.headers.append('set-cookie', cookie(QR_COOKIE, '', 0));
  return response;
}

function handleLogout() {
  const response = json({ ok: true });
  response.headers.append('set-cookie', cookie(COOKIE_NAME, '', 0));
  response.headers.append('set-cookie', cookie(QR_COOKIE, '', 0));
  return response;
}

/* ================================================================
 * GitHub API（文章 / 图片 增删改查）
 * ================================================================ */

async function gh(pathname, options, token) {
  const res = await fetch('https://api.github.com' + pathname, {
    ...options,
    redirect: 'manual',
    headers: {
      authorization: 'Bearer ' + token,
      accept: 'application/vnd.github.v3+json',
      'user-agent': 'blog-admin',
      'content-type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error('GitHub API ' + res.status + ': ' + body.slice(0, 300));
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function listPosts(token) {
  const items = await gh('/repos/' + REPO + '/contents/' + POSTS_DIR, {}, token);
  if (!Array.isArray(items)) return [];
  return items
    .filter((f) => f.type === 'file' && f.name.endsWith('.md'))
    .map((f) => ({ name: f.name, path: f.path, sha: f.sha, size: f.size }));
}

async function readPost(path, token) {
  const data = await gh('/repos/' + REPO + '/contents/' + path, {}, token);
  return { sha: data.sha, text: fromBase64(data.content || '') };
}

async function writePost(path, content, message, sha, token) {
  return writeFile(path, toBase64(content), message, sha, token);
}

async function writeFile(path, base64Content, message, sha, token) {
  const body = { message, content: base64Content, branch: 'main' };
  if (sha) body.sha = sha;
  return gh('/repos/' + REPO + '/contents/' + path, { method: 'PUT', body: JSON.stringify(body) }, token);
}

async function deletePost(path, sha, message, token) {
  return gh('/repos/' + REPO + '/contents/' + path, {
    method: 'DELETE',
    body: JSON.stringify({ message, sha, branch: 'main' }),
  }, token);
}

/* ================================================================
 * 访问统计
 * ================================================================ */

async function trackView(env, pathname) {
  try {
    await env.SITE_STATS.getByName('blog').track(pathname);
  } catch (err) {
    console.error('访问统计写入失败', err.message);
  }
}

async function handleStats(env) {
  try {
    const summary = await env.SITE_STATS.getByName('blog').summary();
    return json({ ok: true, ...summary });
  } catch (err) {
    console.error('访问统计读取失败', err.message);
    return json({ ok: false, error: '访问统计暂不可用，请检查 SITE_STATS 绑定' }, 503);
  }
}

/* ================================================================
 * 后台 API 路由
 * ================================================================ */

async function readBody(request) {
  return request.json().catch(() => ({}));
}

/* ================================================================
 * QR 扫码登录
 * ================================================================ */

// 二维码只包含公开标识。原浏览器必须另外持有随机凭证才能领取会话。
async function qrToken(proof) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(proof));
  return Array.from(new Uint8Array(digest, 0, 16), b => b.toString(16).padStart(2, '0')).join('');
}

function pairingCode(token) {
  return String(parseInt(token.slice(0, 8), 16) % 1000000).padStart(6, '0');
}

async function createQr(request, env, origin) {
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  if (env.QR_LIMITER && !(await env.QR_LIMITER.limit({ key: ip })).success) {
    return json({ ok: false, error: '生成次数过多，请稍后再试' }, 429);
  }

  const proof = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const token = await qrToken(proof);
  const previous = getCookie(request, QR_COOKIE);
  const oldKey = previous ? origin + '/' + await qrToken(previous) : '';
  const qr = qrcode(0, 'M');
  // 将标识放在 URL 片段中，扫码打开页面时不会发到访问日志或下游站点。
  qr.addData(origin + '/admin/confirm#token=' + token);
  qr.make();
  const image = qr.createDataURL(5);
  await authState(env).createQr(origin + '/' + token, oldKey, QR_TOKEN_TTL);
  return json({ ok: true, token, image, code: pairingCode(token), ttl: QR_TOKEN_TTL }, 200, {
    'set-cookie': cookie(QR_COOKIE, proof, QR_TOKEN_TTL),
  });
}

async function handleQr(request, env, url) {
  if (!env.JWT_SECRET || !env.ADMIN_PASSWORD) {
    return json({ ok: false, error: '请先配置 ADMIN_PASSWORD 和 JWT_SECRET' }, 503);
  }
  const { pathname, origin } = url;
  if (pathname === '/api/qr/create') return createQr(request, env, origin);

  const body = await readBody(request);
  const token = body?.token;
  if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) {
    return json({ ok: false, error: '二维码无效，请重新扫码' }, 400);
  }
  const key = origin + '/' + token;
  if (pathname === '/api/qr/poll' || pathname === '/api/qr/cancel') {
    const proof = getCookie(request, QR_COOKIE);
    if (!proof || await qrToken(proof) !== token) {
      return json({ ok: false, error: '二维码已失效，请允许 Cookie 并刷新二维码' }, 403);
    }
    if (pathname === '/api/qr/cancel') {
      await authState(env).cancelQr(key);
      return json({ ok: true });
    }
    const status = await authState(env).pollQr(key);
    return status === 'confirmed' ? issueSession(env, { status }) : json({ ok: true, status });
  }

  const expired = () => json({ ok: false, error: '二维码已失效，请在电脑上刷新后重新扫码' }, 410);
  if (pathname === '/api/qr/scan') {
    const ttl = await authState(env).scanQr(key);
    if (!ttl) return expired();
    return json({ ok: true, authenticated: await isAuthed(request, env), code: pairingCode(token), ttl });
  }

  if (pathname === '/api/qr/confirm' || pathname === '/api/qr/decline') {
    if (!(await isAuthed(request, env))) {
      return json({ ok: false, error: '请先验证管理员密码' }, 401);
    }
    const accepted = await authState(env).decideQr(key, pathname === '/api/qr/confirm');
    return accepted ? json({ ok: true }) : expired();
  }
  return json({ ok: false, error: 'not found' }, 404);
}

/* ================================================================
 * 访客评论与在线人数
 * ================================================================ */

const VISITOR_COOKIE = '__Host-blog_visitor';
const positiveId = n => Number.isSafeInteger(n) && n > 0;

function articlePath(value) {
  if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('/')) return null;
  let path;
  try {
    path = decodeURIComponent(value).replace(/\/index\.html$/, '/');
  } catch { return null; }
  if (path.length > 512 || path.includes('//') || /[\\?#\u0000-\u001f\u007f]/.test(path) ||
      path.split('/').some(s => s === '.' || s === '..')) return null;
  return path;
}

async function lookupArticle(path) {
  // 仅使用本站构建生成的标题和文章地址，忽略提交人传入的标题。
  const index = await fetch(ORIGIN + '/search-index.json', {
    // Worker 端显式拒绝非成功响应，不跟随上游重定向。
    redirect: 'manual',
    headers: { accept: 'application/json', 'user-agent': 'xhxh-blog-comments/1' },
    cf: { cacheEverything: true, cacheTtl: 60 },
  });
  if (!index.ok) {
    console.error('上游文章索引不可用', index.status);
    throw new Error('文章索引读取失败');
  }
  const posts = await index.json();
  return posts.find(post => articlePath(post.url) === path);
}

async function commentBody(request) {
  const max = 12 * 1024;
  if (!request.body || Number(request.headers.get('content-length')) > max) return null;
  const reader = request.body.getReader();
  let size = 0, text = '';
  const decoder = new TextDecoder();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(text + decoder.decode()); } catch { return null; }
}

async function addComment(request, env, stats, ip) {
  const form = await commentBody(request);
  const path = articlePath(form?.path);
  const name = typeof form?.name === 'string' ? form.name.trim() : '';
  const text = typeof form?.text === 'string' ? form.text.trim().replace(/\r\n?/g, '\n') : '';
  const parentId = form?.parentId ?? null;
  if (!path || (parentId !== null && !positiveId(parentId))) {
    return json({ ok: false, error: '文章地址或回复对象不正确' }, 400);
  }
  if (!name || name.length > 24 || /[\u0000-\u001f\u007f]/.test(name) ||
      !text || text.length > 1000 || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) {
    return json({ ok: false, error: '请填写 1 至 24 字的昵称和 1 至 1000 字的评论' }, 400);
  }
  const post = await lookupArticle(path);
  if (!post) return json({ ok: false, error: '找不到这篇文章，请刷新后重试' }, 404);
  if (post.comments === false) return json({ ok: false, error: '这篇文章已关闭评论' }, 403);
  if (!env.JWT_SECRET) return json({ ok: false, error: '评论暂不可用' }, 503);

  // 限频表仅保存带密钥的短期摘要，评论记录不带地址或访客 Cookie。
  const sender = b64url(await crypto.subtle.sign(
    'HMAC', await hmacKey(env.JWT_SECRET, 'sign'), encoder.encode('comment-limit:' + ip)
  ));
  const result = await stats.submitComment({ path, title: post.title, name, text, parentId }, sender);
  if (result === 'pending') return json({ ok: true, pending: true }, 202);
  if (result === 'missing') return json({ ok: false, error: '原评论不可见，请刷新后重试' }, 400);
  if (result === 'full') return json({ ok: false, error: '待审核评论较多，请稍后再试' }, 503);
  return json({ ok: false, error: result === 'cooldown' ? '两次评论请间隔 20 秒' : '每小时最多发表 10 条评论' }, 429);
}

async function handleCommunity(request, env, url) {
  try {
    const path = url.pathname;
    const params = url.searchParams;
    const before = params.has('before') ? Number(params.get('before')) : Number.MAX_SAFE_INTEGER;
    if (!positiveId(before)) return json({ ok: false, error: '分页参数不正确' }, 400);
    const stats = env.SITE_STATS.getByName('blog');
    if (path === '/api/admin/comments') {
      if (request.method === 'GET') {
        const status = params.get('status') || 'pending';
        if (!['pending','approved','all'].includes(status)) {
          return json({ ok: false, error: '评论状态不正确' }, 400);
        }
        return json({ ok: true, ...await stats.reviewQueue(status, before) });
      }
      if (request.method === 'POST') {
        const body = await commentBody(request);
        if (!positiveId(body?.id) || !['approve','hide','delete'].includes(body.action)) {
          return json({ ok: false, error: '请选择有效的评论和操作' }, 400);
        }
        return await stats.moderate(body.id, body.action)
          ? json({ ok: true })
          : json({ ok: false, error: '评论已不存在' }, 404);
      }
      return json({ ok: false, error: '请求方法不正确' }, 405);
    }

    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if (env.COMMUNITY_LIMITER && !(await env.COMMUNITY_LIMITER.limit({ key: path + ':' + ip })).success) {
      return json({ ok: false, error: '操作过于频繁，请稍后再试' }, 429);
    }
    if (path === '/api/community' && request.method === 'GET') {
      const article = params.has('path') ? articlePath(params.get('path')) : null;
      if (params.has('path') && !article) return json({ ok: false, error: '文章地址不正确' }, 400);
      return json({ ok: true, ...await stats.community(article, before) });
    }
    if (path === '/api/online' && request.method === 'POST') {
      let visitor = getCookie(request, VISITOR_COOKIE);
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(visitor)) {
        visitor = crypto.randomUUID();
      }
      const online = await stats.heartbeat(visitor);
      return json({ ok: true, online }, 200, { 'set-cookie': cookie(VISITOR_COOKIE, visitor, 180) });
    }
    if (path === '/api/comments' && request.method === 'POST') {
      return await addComment(request, env, stats, ip);
    }
    return json({ ok: false, error: '请求方法不正确' }, 405);
  } catch (err) {
    console.error('评论与在线统计服务错误', err.name);
    return json({ ok: false, error: '评论与在线统计暂不可用，请稍后重试' }, 503);
  }
}

async function handleApi(request, env, url) {
  const path = url.pathname;
  if (request.method === 'POST') {
    const origin = request.headers.get('origin');
    if ((origin && origin !== url.origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
      return json({ ok: false, error: '仅允许本站请求' }, 403);
    }
    if (path !== '/api/logout' && request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return json({ ok: false, error: '请使用 JSON 请求' }, 415);
    }
    if (path === '/api/logout') return handleLogout();
    if (path === '/api/login' || path.startsWith('/api/qr/')) {
      if (!env.AUTH_STATE) return json({ ok: false, error: '登录服务尚未绑定 AUTH_STATE' }, 503);
      try {
        if (path === '/api/login') return await handleLogin(request, env);
        return await handleQr(request, env, url);
      } catch (err) {
        console.error('登录服务失败', err.message);
        return json({ ok: false, error: '登录服务暂不可用，请稍后重试' }, 503);
      }
    }
  }

  if (path.startsWith('/api/ai/')) return handleAi(request, env, url);
  if (path.startsWith('/api/studio/')) return studioApi(request, env, url, handleAdmin);
  if (['/api/community', '/api/comments', '/api/online'].includes(path)) {
    return handleCommunity(request, env, url);
  }
  if (!(await isAuthed(request, env))) {
    return json({ ok: false, error: 'unauthorized' }, 401);
  }
  return handleAdmin(request, env, url, false);
}

function validFile(file) {
  return typeof file === 'string' && file.length <= 245 && file.length > 3 &&
    file.endsWith('.md') && !file.includes('..') && !/[/\\\u0000-\u001f\u007f]/.test(file);
}

const conflict = () => json({ok:false, error:'文章版本已改变或同名文章已存在，请刷新后重试'},409);

async function handleAdmin(request, env, url, studio) {
  const path = url.pathname;
  if (path === '/api/admin/comments') return handleCommunity(request, env, url);

  try {
    if (path === '/api/admin/me' && request.method === 'GET') {
      return json({ ok: true });
    }
    if (path === '/api/admin/stats' && request.method === 'GET') {
      return handleStats(env);
    }
    if (path === '/api/admin/posts' && request.method === 'GET') {
      if (!env.GITHUB_TOKEN) throw new Error('未配置 GITHUB_TOKEN，请运行 wrangler secret put GITHUB_TOKEN');
      return json({ ok: true, posts: await listPosts(env.GITHUB_TOKEN) });
    }
    if (path === '/api/admin/post' && request.method === 'GET') {
      if (!env.GITHUB_TOKEN) throw new Error('未配置 GITHUB_TOKEN');
      const file = url.searchParams.get('file') || '';
      if (!validFile(file)) return json({ ok: false, error: '文件名不正确' }, 400);
      const { sha, text } = await readPost(POSTS_DIR + '/' + encodeURIComponent(file), env.GITHUB_TOKEN);
      return json({ ok: true, file, sha, text });
    }
    if (path === '/api/admin/publish' && request.method === 'POST') {
      if (!env.GITHUB_TOKEN) throw new Error('未配置 GITHUB_TOKEN，请运行 wrangler secret put GITHUB_TOKEN');
      const body = await readBody(request);
      const file = String(body.file || '').trim();
      const content = String(body.content || '');
      const message = String(body.message || 'post: update via admin').slice(0, 200);
      if (!validFile(file)) {
        return json({ ok: false, error: '文件名不合法' }, 400);
      }
      let sha = body.sha || null;
      const filename = POSTS_DIR + '/' + encodeURIComponent(file);
      if (studio) {
        if (body.createOnly === true ? !!sha : !/^[a-f0-9]{40}$/.test(sha || '')) return conflict();
        if (!content.trim()) return json({ok:false,error:'文章内容不能为空'},400);
      } else if (!sha) {
        try {
          const existing = await readPost(filename, env.GITHUB_TOKEN);
          sha = existing.sha;
        } catch { /* new file */ }
      }
      const written = await writePost(filename, content, message, sha, env.GITHUB_TOKEN);
      return json({ ok: true, file, sha:written.content?.sha });
    }
    if (path === '/api/admin/delete' && request.method === 'POST') {
      if (!env.GITHUB_TOKEN) throw new Error('未配置 GITHUB_TOKEN');
      const body = await readBody(request);
      const file = String(body.file || '').trim();
      if (!validFile(file)) {
        return json({ ok: false, error: '文件名不合法' }, 400);
      }
      const filename = POSTS_DIR + '/' + encodeURIComponent(file);
      if (studio && !/^[a-f0-9]{40}$/.test(body.sha || '')) return conflict();
      const sha = studio ? body.sha : (await readPost(filename, env.GITHUB_TOKEN)).sha;
      await deletePost(filename, sha, 'post: delete ' + file, env.GITHUB_TOKEN);
      return json({ ok: true });
    }
    if (path === '/api/admin/upload' && request.method === 'POST') {
      if (!env.GITHUB_TOKEN) throw new Error('未配置 GITHUB_TOKEN');
      const body = await readBody(request);
      const match = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(String(body.dataUrl || ''));
      if (!match) return json({ ok: false, error: '只支持图片' }, 400);
      if (studio) {
        if (!['image/jpeg','image/png','image/webp'].includes(match[1])) {
          return json({ok:false,error:'请上传 JPEG、PNG 或 WebP 图片'},400);
        }
        if (match[2].length > 2796204) return json({ok:false,error:'图片请控制在 2 MB 以内'},413);
      }
      const ext = {
        'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif',
        'image/webp': '.webp', 'image/svg+xml': '.svg',
      }[match[1]] || '.png';
      const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
      const safe = String(body.name || 'image')
        .replace(/\.[^.]+$/, '')
        .replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
        .slice(0, 40) || 'image';
      const filename = stamp + '-' + safe + ext;
      await writeFile(UPLOAD_DIR + '/' + encodeURIComponent(filename), match[2], 'img: upload ' + filename, null, env.GITHUB_TOKEN);
      return json({ ok: true, url: '/img/uploads/' + filename });
    }
    return json({ ok: false, error: 'not found' }, 404);
  } catch (err) {
    if (studio) {
      if (err.status === 409 || err.status === 422) return conflict();
      if (err.status === 404) return json({ok:false,error:'文章不存在或已删除'},404);
      return json({ok:false,error:'暂时无法访问博客仓库，请稍后重试'},502);
    }
    return json({ ok: false, error: String(err.message || err) }, 500);
  }
}

/* ================================================================
 * 反向代理 GitHub Pages
 * ================================================================ */

async function proxy(request, env, ctx, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { allow: 'GET, HEAD' },
    });
  }

  if (REDIRECTS[url.pathname]) {
    return Response.redirect(new URL(REDIRECTS[url.pathname], url.origin).toString(), 301);
  }

  if (url.pathname.startsWith('/blog/')) {
    const target = new URL(url.origin);
    target.pathname = url.pathname.slice('/blog'.length);
    return Response.redirect(target.href, 301);
  }

  const headers = new Headers();
  for (const [key, value] of request.headers) {
    // 访客页面来自静态站点，不向上游转发登录凭证。
    if (key === 'host' || key === 'cookie' || key === 'authorization' || key.startsWith('cf-')) continue;
    headers.set(key, value);
  }

  // 固定静态资源来源，访客路径只参与路径拼接。
  const upstreamUrl = new URL(ORIGIN);
  upstreamUrl.pathname = url.pathname;
  upstreamUrl.search = url.search;
  const upstream = await fetch(upstreamUrl, {
    method: request.method,
    headers,
    redirect: 'manual',
    cf: {
      cacheEverything: true,
      cacheTtl: IMMUTABLE.test(url.pathname) ? 31536000 : 300,
    },
  });

  const response = new Response(upstream.body, upstream);
  response.headers.delete('set-cookie');

  const location = response.headers.get('location');
  if (location && location.startsWith(ORIGIN)) {
    response.headers.set('location', location.replace(ORIGIN, url.origin));
  }

  const contentType = response.headers.get('content-type') || '';
  if (
    env.SITE_STATS &&
    request.method === 'GET' &&
    response.status === 200 &&
    contentType.includes('text/html')
  ) {
    ctx.waitUntil(trackView(env, url.pathname));
  }

  response.headers.set('x-proxied-from', 'github-pages');
  return response;
}

/* ================================================================
 * 入口
 * ================================================================ */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const adminPage = ['/admin', '/admin/', '/admin/confirm', '/admin/confirm/'].includes(url.pathname);
    const apiRequest = url.pathname.startsWith('/api/');
    if ((adminPage || apiRequest) && url.protocol !== 'https:' &&
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      if (adminPage && request.method === 'GET') {
        url.protocol = 'https:';
        return Response.redirect(url.href, 308);
      }
      return json({ ok: false, error: '请通过 HTTPS 访问管理后台' }, 403);
    }

    if (adminPage) {
      return new Response(ADMIN_HTML, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'x-frame-options': 'DENY',
          'content-security-policy': "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        },
      });
    }

    if (apiRequest) {
      return handleApi(request, env, url);
    }

    return proxy(request, env, ctx, url);
  },
};
