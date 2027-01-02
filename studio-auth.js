// Private Android admin. All keys and GitHub access tokens remain at the Worker.
export const OWNER = Object.freeze({ login: 'Geeked-cn', id: 209116810 });
const ORIGIN = 'https://www.xhxh.eu.cc';
const CALLBACK = ORIGIN + '/api/studio/callback';
const BROWSER_COOKIE = '__Host-studio_flow';
const VALID = /^[A-Za-z0-9_-]{43}$/;
const encoder = new TextEncoder();

function encode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function nonce() { return encode(crypto.getRandomValues(new Uint8Array(32))); }
async function digest(text) {
  return encode(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

const privateHeaders = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};
function response(data, status = 200) {
  return Response.json(data, { status, headers: privateHeaders });
}
function fail(status, error) { return response({ok:false, error}, status); }
function browserCookie(value, seconds) {
  return BROWSER_COOKIE + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + seconds;
}
function resultPage(reason, code = '', status = 200) {
  const messages = {
    setup: 'GitHub 登录暂未配置完成，请稍后再试。',
    expired: '该次登录已过期，请在 App 里重新发起。',
    denied: '该账号没有管理权限，请使用 Geeked-cn 登录。',
    cancelled: '已取消授权，可返回 App 重试。',
    retry: '暂时无法确认 GitHub 身份，请回到 App 重试。',
    success: 'GitHub 身份已验证。请在两分钟内返回发起登录的设备。'
  };
  const ok = reason === 'success';
  const href = 'sukstudio://oauth/callback?' + (ok ? 'code=' + code : 'error=' + reason);
  const n = nonce();
  const body = '<!doctype html><html lang="zh-CN"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Suk 管理</title>' +
    '<style>body{background:#f5f8f6;color:#17382f;font:16px/1.7 system-ui;padding:12vh 24px;max-width:460px;margin:auto}' +
    'a{display:block;background:#126256;border-radius:16px;padding:14px;color:white;text-align:center;text-decoration:none}</style>' +
    '<h1>Suk 管理</h1><p>' + messages[reason] + '</p><a id="go" href="' + href + '">返回 Suk 管理</a>' +
    (ok ? '<script nonce="' + n + '">location.replace(document.getElementById("go").href)</script>' : '') + '</html>';
  return new Response(body, {status,headers: {
    ...privateHeaders, 'content-type':'text/html; charset=utf-8',
    'set-cookie': browserCookie('',0),
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-" + n + "'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  }});
}

async function start(url, env, state) {
  const challenge = url.searchParams.get('challenge');
  if (!VALID.test(challenge || '')) return fail(400, '请从 Suk 管理应用发起登录');
  const id = nonce(), cookie = nonce(), verifier = nonce();
  await state.createStudioState(await digest(id), await digest(cookie), challenge, verifier, Date.now()+600000);
  const authorize = new URL('https://github.com/login/oauth/authorize');
  // A private GitHub App needs no repository scopes for GET /user.
  authorize.search = new URLSearchParams({
    client_id: env.STUDIO_GITHUB_CLIENT_ID, redirect_uri: CALLBACK, login: OWNER.login,
    state: id, code_challenge: await digest(verifier), code_challenge_method: 'S256',
    allow_signup: 'false',
  });
  return new Response(null, {status:302, headers: {
    ...privateHeaders, location: authorize.href, 'set-cookie': browserCookie(cookie,600)
  }});
}

async function callback(request, url, env, state) {
  const id = url.searchParams.get('state') || '';
  const cookie = (request.headers.get('cookie') || '').split(';')
    .map(c => c.trim()).find(c => c.startsWith(BROWSER_COOKIE+'='))?.slice(BROWSER_COOKIE.length+1);
  if (!VALID.test(id) || !VALID.test(cookie || '')) return resultPage('expired','',400);
  const flow = await state.consumeStudioState(await digest(id),await digest(cookie));
  if (!flow) return resultPage('expired','',410);
  const code = url.searchParams.get('code') || '';
  if (!/^[A-Za-z0-9_-]{6,256}$/.test(code) || url.searchParams.has('error')) {
    return resultPage('cancelled','',400);
  }
  const headers = { accept:'application/json', 'user-agent':'Suk-Studio/1' };
  const exchange = await fetch('https://github.com/login/oauth/access_token', {
    method:'POST', redirect:'manual', headers:{...headers,'content-type':'application/json'},
    body:JSON.stringify({
      client_id:env.STUDIO_GITHUB_CLIENT_ID,client_secret:env.STUDIO_GITHUB_CLIENT_SECRET,
      code, redirect_uri: CALLBACK, code_verifier:flow.verifier
    })
  });
  if (!exchange.ok) return resultPage('retry','',502);
  const token = await exchange.json();
  if (typeof token.access_token !== 'string' || !token.access_token) return resultPage('expired','',400);
  const identity = await fetch('https://api.github.com/user', {
    redirect:'manual',headers:{...headers,authorization:'Bearer ' + token.access_token}
  });
  if (!identity.ok) return resultPage('retry','',502);
  const owner = await identity.json();
  if (owner.id !== OWNER.id || owner.login?.toLowerCase() !== OWNER.login.toLowerCase()) {
    return resultPage('denied','',403);
  }
  const ticket = nonce();
  await state.createStudioTicket(await digest(ticket), flow.challenge, Date.now()+120000);
  return resultPage('success', ticket);
}

async function redeem(request, state) {
  if (Number(request.headers.get('content-length'))>1024) return fail(413,'登录数据太长');
  const body = await request.json().catch(()=>null);
  if (!VALID.test(body?.verifier || '') || !VALID.test(body?.code || '') ||
      typeof body.verifier !== 'string' || typeof body.code !== 'string') {
    return fail(400,'登录数据不正确');
  }
  const token = nonce(), expiresAt = Date.now() + 8*60*60*1000;
  const ok = await state.exchangeStudioTicket(
    await digest(body.code), await digest(body.verifier), await digest(token), expiresAt
  );
  if (!ok) return fail(401,'授权无效或已过期，请重新登录');
  return response({ ok:true, ...OWNER, token, expiresAt });
}

export async function studioApi(request, env, url, authorized) {
  const route = url.pathname.slice('/api/studio'.length);
  if (url.origin !== ORIGIN) return fail(404,'请使用正式站点');
  const method = request.method;
  const browser = route === '/start' || route === '/callback';
  if (!env.AUTH_STATE || !env.STUDIO_GITHUB_CLIENT_ID || !env.STUDIO_GITHUB_CLIENT_SECRET) {
    return browser ? resultPage('setup','',503) : fail(503,'GitHub 登录尚未配置');
  }
  try {
    const state = env.AUTH_STATE.getByName('admin');
    if (browser || route === '/exchange') {
      if (env.STUDIO_LIMITER && !(await env.STUDIO_LIMITER.limit({
        key:route + ':' + (request.headers.get('cf-connecting-ip') || 'local')
      })).success) return fail(429,'请求频繁，请稍后再试');
      if (route === '/start' && method === 'GET') return await start(url,env,state);
      if (route === '/callback' && method === 'GET') return await callback(request,url,env,state);
      if (route === '/exchange' && method === 'POST') return await redeem(request,state);
      return fail(405,'请求方法不正确');
    }
    const session = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') || '');
    if (!session) return fail(401,'请先使用 GitHub 登录');
    const key = await digest(session[1]);
    const expiresAt = await state.studioExpiry(key);
    if (!expiresAt) return fail(401,'登录已失效，请重新授权');
    if (route === '/me' && method === 'GET') return response({ok:true,...OWNER,expiresAt});
    if (route === '/logout' && method === 'POST') {
      await state.revokeStudio(key);
      return response({ok:true});
    }
    if (!/^\/admin\/(stats|posts|post|publish|delete|comments|upload)$/.test(route)) {
      return fail(404,'没有此接口');
    }
    const dest = new URL(url);
    dest.pathname = '/api' + route;
    return await authorized(request,env,dest,true);
  } catch {
    return browser ? resultPage('retry','',503) : fail(503,'管理服务暂时无法连接');
  }
}
