import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHarness } from 'wrangler';
import sharp from 'sharp';
import jsQR from 'jsqr';
import worker from '../worker.js';

const origin = 'https://www.xhxh.eu.cc';
const secrets = { ADMIN_PASSWORD: crypto.randomUUID(), JWT_SECRET: crypto.randomUUID() };
const server = createTestHarness({ workers: [{ configPath: './wrangler.jsonc', secrets }] });
let runtime, env;

before(async () => {
  await server.listen();
  runtime = server.getWorker();
  const bindings = await runtime.getEnv();
  env = { ...secrets, AUTH_STATE: bindings.AUTH_STATE, SITE_STATS: bindings.SITE_STATS };
});
after(async () => server.close());

async function api(path, body, cookie = '', headers = {}, bindings) {
  const url = origin + '/api/' + path;
  const init = {
    method: body === undefined ? 'GET' : 'POST',
    headers: { origin, 'content-type': 'application/json', cookie, ...headers },
    body: JSON.stringify(body),
  };
  // 正常请求运行完整的 Worker，只有缺少绑定等错误场景才替换环境。
  const response = bindings
    ? await worker.fetch(new Request(url, init), bindings)
    : await runtime.fetch(url, init);
  const cookies = response.headers.getSetCookie();
  return {
    status: response.status, data: await response.json(), cookies,
    cookie: cookies[0]?.split(';')[0] || '',
  };
}

async function create(cookie) {
  const result = await api('qr/create', {}, cookie);
  assert.equal(result.status, 200, result.data.error);
  assert.equal(result.data.ttl, 120);
  assert.match(result.cookie, /^__Host-admin_qr=.+/);
  assert.match(result.cookies[0], /HttpOnly; Secure; SameSite=Strict; Max-Age=120/);
  return { ...result, id: { token: result.data.token } };
}

async function login() {
  const result = await api('login', { password: env.ADMIN_PASSWORD });
  assert.equal(result.status, 200);
  assert.match(result.cookie, /^admin_token=.+/);
  return result.cookie;
}

test('二维码可以解码，手机验证并确认后仅发起浏览器能领取一次', async () => {
  const desktop = await create();
  const { data, info } = await sharp(Buffer.from(desktop.data.image.split(',')[1], 'base64'))
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const decoded = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  assert.equal(decoded?.data, origin + '/admin/confirm#token=' + desktop.id.token);
  assert.ok(!JSON.stringify(desktop.data).includes(desktop.cookie.split('=')[1]));
  const page = await runtime.fetch(decoded.data);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const html = await page.text();
  assert.match(html, /id="confirm-screen"/);
  assert.doesNotThrow(() => new Function(html.split('<script>')[1].split('</script>')[0]));

  const poll = () => api('qr/poll', desktop.id, desktop.cookie);
  assert.equal((await poll()).data.status, 'pending');
  const scan = await api('qr/scan', desktop.id);
  assert.equal(scan.data.authenticated, false);
  assert.match(scan.data.code, /^\d{6}$/);
  assert.equal(scan.data.code, desktop.data.code);
  assert.equal((await api('qr/confirm', desktop.id)).status, 401);
  assert.equal((await api('login', { password: 'wrong' })).status, 401);
  const phone = await login();
  assert.equal((await api('qr/scan', desktop.id, phone)).data.authenticated, true);
  assert.equal((await poll()).data.status, 'scanned');
  assert.equal((await api('qr/confirm', desktop.id, phone)).status, 200);
  await runtime.evictDurableObject('AUTH_STATE', { name: 'admin' });
  assert.equal((await api('qr/decline', desktop.id, phone)).status, 410);
  assert.equal((await api('qr/poll', desktop.id)).status, 403);
  assert.equal((await api('qr/poll', desktop.id, (await create()).cookie)).status, 403);

  const claims = await Promise.all([poll(), poll(), poll()]);
  assert.deepEqual(claims.map(c => c.data.status).sort(), ['confirmed', 'expired', 'expired']);
  const [winner] = claims.filter(c => c.cookie);
  assert.equal(claims.filter(c => c.cookie).length, 1);
  assert.notEqual(winner.cookie, phone);
  assert.match(winner.cookies[0], /HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await api('admin/me', undefined, winner.cookie)).status, 200);
  assert.equal((await poll()).data.status, 'expired');
  assert.equal((await api('qr/confirm', desktop.id, phone)).status, 410);
  assert.match((await api('logout', {}, winner.cookie)).cookies[0], /Max-Age=0/);
});

test('手机拒绝、电脑刷新或取消会使旧二维码失效', async () => {
  const phone = await login();
  const first = await create();
  await api('qr/scan', first.id, phone);
  assert.equal((await api('qr/decline', first.id, phone)).status, 200);
  assert.equal((await api('qr/confirm', first.id, phone)).status, 410);
  assert.equal((await api('qr/poll', first.id, first.cookie)).data.status, 'declined');
  const next = await create(first.cookie);
  const latest = await create(next.cookie);
  assert.equal((await api('qr/scan', next.id, phone)).status, 410);
  assert.equal((await api('qr/cancel', latest.id, next.cookie)).status, 403);
  assert.equal((await api('qr/cancel', latest.id, latest.cookie)).status, 200);
  assert.equal((await api('qr/scan', latest.id, phone)).status, 410);
});

test('服务端独立检查超时，确认前后过期都不能登录', async () => {
  const phone = await login();
  const auth = await runtime.getDurableObjectStorage('AUTH_STATE', { name: 'admin' });
  for (const approved of [false, true]) {
    const qr = await create();
    await api('qr/scan', qr.id, phone);
    if (approved) assert.equal((await api('qr/confirm', qr.id, phone)).status, 200);
    await auth.exec('UPDATE sessions SET expires_at = 0 WHERE id = ?', origin + '/' + qr.id.token);
    assert.equal((await api('qr/confirm', qr.id, phone)).status, 410);
    const result = await api('qr/poll', qr.id, qr.cookie);
    assert.equal(result.data.status, 'expired');
    assert.equal(result.cookie, '');
  }
});

test('拒绝跨站、无效标识和缺少配置的请求', async () => {
  assert.equal((await api('qr/create', {}, '', { origin: 'https://other.example' })).status, 403);
  assert.equal((await api('qr/scan', {}, '', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await api('qr/scan', { token: 'bad' })).status, 400);
  const unbound = { ...env, AUTH_STATE: null };
  assert.equal((await api('qr/create', {}, '', {}, unbound)).status, 503);
  assert.equal((await api('login', { password: env.ADMIN_PASSWORD }, '', {}, unbound)).status, 503);
  assert.equal((await api('qr/create', {}, '', {}, { ...env, JWT_SECRET: '' })).status, 503);
  const limited = { ...env, QR_LIMITER: { limit: async () => ({ success: false }) } };
  assert.equal((await api('qr/create', {}, '', {}, limited)).status, 429);
});

test('手机验证复用密码锁定，锁定过期后重新计数', async () => {
  const authenticate = password => api('login', { password }, '', { 'cf-connecting-ip': '192.0.2.42' });
  const replies = await Promise.all(Array.from({ length: 6 }, () => authenticate('wrong')));
  assert.deepEqual(replies.map(reply => reply.status).sort(), [401, 401, 401, 401, 401, 429]);
  await runtime.evictDurableObject('AUTH_STATE', { name: 'admin' });
  assert.equal((await authenticate(env.ADMIN_PASSWORD)).status, 429);
  const auth = await runtime.getDurableObjectStorage('AUTH_STATE', { name: 'admin' });
  await auth.exec('UPDATE attempts SET locked_until = 1 WHERE locked_until > 0');
  assert.equal((await authenticate('wrong')).status, 401);
  assert.equal((await authenticate(env.ADMIN_PASSWORD)).status, 200);
});

test('同一张二维码的确认与拒绝竞争时只能接受一次决定', async () => {
  const phone = await login();
  const desktop = await create();
  assert.equal((await api('qr/confirm', desktop.id, phone)).status, 410);
  await api('qr/scan', desktop.id, phone);
  const [yes, no] = await Promise.all([
    api('qr/confirm', desktop.id, phone),
    api('qr/decline', desktop.id, phone),
  ]);
  assert.deepEqual([yes.status, no.status].sort(), [200, 410]);
  const result = await api('qr/poll', desktop.id, desktop.cookie);
  assert.equal(result.data.status, yes.status === 200 ? 'confirmed' : 'declined');
  assert.equal(Boolean(result.cookie), yes.status === 200);
});

test('访问统计仅计入成功的 HTML 浏览，保留并发计数和 UTC 日期范围', async t => {
  assert.equal((await api('admin/stats')).status, 401);
  const admin = await login();
  const stats = () => api('admin/stats', undefined, admin);
  assert.deepEqual((await stats()).data, {
    ok: true, today: 0, week: 0, total: 0, trend: [], top: [],
    online: 0, comments: 0, pending: 0,
  });
  const storage = await runtime.getDurableObjectStorage('SITE_STATS', { name: 'blog' });
  await storage.exec(`
    INSERT INTO views (day, path, hits) VALUES
      (date('now', '-6 days'), '/', 4),
      (date('now', '-7 days'), '/', 5),
      (date('now', '-29 days'), '/about/', 6),
      (date('now', '-30 days'), '/', 7)
  `);
  await runtime.evictDurableObject('SITE_STATS', { name: 'blog' });

  const pending = [];
  const ctx = { waitUntil: promise => pending.push(promise) };
  const mock = t.mock.method(globalThis, 'fetch', async url => new Response(null, {
    status: url.pathname === '/missing' ? 404 : 200,
    headers: { 'content-type': url.pathname.endsWith('.js') ? 'text/javascript' : 'text/html' },
  }));
  const browse = (url, method = 'GET') => worker.fetch(new Request(origin + url, { method }), env, ctx);
  await Promise.all([browse('/'), browse('/?ref=home'), browse('/about/'),
    browse('/admin'), browse('/about/', 'HEAD'), browse('/missing'), browse('/js/hero.js')]);
  mock.mock.restore();
  assert.equal(pending.length, 3);
  await Promise.all(pending);
  assert.equal((await stats()).data.today, 3);
  const { data } = await stats();
  assert.deepEqual([data.today, data.week, data.total], [3, 7, 25]);
  assert.deepEqual(data.trend.map(row => row.n), [6, 5, 4, 3]);
  assert.deepEqual(data.top, [{ path: '/', count: 18 }, { path: '/about/', count: 7 }]);
});

test('公网后台强制 HTTPS，静态博客代理不会转发登录 Cookie', async t => {
  const insecure = origin.replace('https:', 'http:');
  const redirect = await worker.fetch(new Request(insecure + '/admin/confirm'), env);
  assert.equal(redirect.headers.get('location'), origin + '/admin/confirm');
  const denied = await worker.fetch(new Request(insecure + '/api/login', { method: 'POST' }), env);
  assert.equal(denied.status, 403);
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response('static', {
    headers: { 'set-cookie': 'upstream=1' },
  }));
  const page = await worker.fetch(new Request(origin + '/about/', {
    headers: { cookie: 'admin_token=test; __Host-admin_qr=proof', authorization: 'Bearer test' },
  }), env);
  const [target, init] = upstream.mock.calls[0].arguments;
  assert.equal(target.origin, 'https://geeked-cn.github.io');
  assert.equal(target.pathname, '/about/');
  assert.equal(init.headers.has('cookie'), false);
  assert.equal(init.headers.has('authorization'), false);
  assert.equal(page.headers.has('set-cookie'), false);
});
