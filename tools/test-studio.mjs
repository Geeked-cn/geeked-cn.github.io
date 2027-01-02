import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createTestHarness, experimental_readRawConfig } from 'wrangler';

// 请求在本地 workerd 内分派。浏览器重定向不跟随，GitHub 接口由 fixture 实现。
process.env.WRANGLER_SEND_METRICS = 'false';
const base = 'https://www.xhxh.eu.cc/api/';
const fixture = {
  TEST_PASSWORD: randomUUID(),
  TEST_SIGNING_KEY: randomUUID(),
  TEST_APP_ID: 'local-studio-test',
  TEST_APP_SECRET: randomUUID(),
  TEST_REPO_TOKEN: randomUUID(),
};
const { rawConfig } = experimental_readRawConfig({ config: './wrangler.jsonc' });
const server = createTestHarness({ workers: [{ config: {
  name: 'studio-test',
  main: 'tools/fixtures/studio-worker.mjs',
  compatibility_date: rawConfig.compatibility_date,
  durable_objects: rawConfig.durable_objects,
  migrations: rawConfig.migrations,
  ratelimits: rawConfig.ratelimits,
  vars: fixture,
} }] });

let runtime;
before(() => server.listen());
beforeEach(async () => {
  if (runtime) await server.reset();
  runtime = server.getWorker();
});
after(() => server.close());

function request(path, { body, token, cookie } = {}) {
  const headers = new Headers();
  if (body !== undefined) headers.set('content-type', 'application/json');
  if (token) headers.set('authorization', 'Bearer ' + token);
  if (cookie) headers.set('cookie', cookie);
  return runtime.fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    redirect: 'manual', headers, body: JSON.stringify(body),
  });
}

async function api(path, options, status = 200) {
  const response = await request(path, options);
  assert.equal(response.status, status, path.split('?')[0]);
  const data = await response.json();
  assert.equal(data.ok, status === 200);
  return data;
}

const nonce = () => randomBytes(32).toString('base64url');
const digest = text => createHash('sha256').update(text, 'ascii').digest('base64url');
const codePattern = /^[a-zA-Z0-9_-]{43}$/;
const authStore = () => runtime.getDurableObjectStorage('AUTH_STATE', { name: 'admin' });

async function start() {
  const verifier = nonce();
  const res = await request('studio/start?challenge=' + digest(verifier));
  assert.equal(res.status, 302);
  const redirect = new URL(res.headers.get('location'));
  assert.equal(redirect.origin + redirect.pathname, 'https://github.com/login/oauth/authorize');
  const params = redirect.searchParams;
  assert.equal(params.get('client_id'), fixture.TEST_APP_ID);
  assert.equal(params.get('redirect_uri'), base + 'studio/callback');
  assert.equal(params.has('scope'), false);
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.ok(codePattern.test(params.get('code_challenge')));
  const state = params.get('state');
  assert.ok(state);
  const setCookie = res.headers.getSetCookie().find(s => !s.includes('Max-Age=0'));
  assert.ok(setCookie && /HttpOnly/i.test(setCookie) && /Secure/i.test(setCookie));
  return { verifier, state, cookie: setCookie.split(';')[0] };
}

async function callback({ cookie, state }, code = 'mockgithubcode') {
  const query = new URLSearchParams({ state, code });
  const res = await request('studio/callback?' + query, { cookie });
  const html = await res.text();
  const link = html.match(/href="(sukstudio:\/\/oauth\/callback\?[^"]+)"/)?.[1];
  assert.ok(!html.includes('fixture-owner') && !html.includes('fixture-other'));
  return {
    status: res.status, code: link ? new URL(link).searchParams.get('code') : null,
    location: res.headers.get('location'),
  };
}

async function ticket() {
  const flow = await start();
  const reply = await callback(flow);
  assert.equal(reply.status, 200);
  assert.ok(codePattern.test(reply.code));
  return { code: reply.code, verifier: flow.verifier };
}

async function exchange(body) {
  const res = await request('studio/exchange', { body });
  assert.ok(!res.headers.getSetCookie().some(s => s.startsWith('admin_token=')));
  return { status: res.status, data: await res.json() };
}

function noSession(reply) {
  assert.ok([400, 401, 403, 410].includes(reply.status), '拒绝兑换时返回了 ' + reply.status);
  assert.equal(reply.data.ok, false);
  assert.ok(!reply.data.token);
}

async function login() {
  const { status, data } = await exchange(await ticket());
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.login, 'Geeked-cn');
  assert.equal(Number(data.id), 209116810);
  // 与安卓端会话存储约定一致，令牌为 43 位 base64url，到期时间为毫秒。
  assert.ok(typeof data.token === 'string' && codePattern.test(data.token));
  assert.ok(data.token !== fixture.TEST_REPO_TOKEN && data.token !== 'fixture-owner');
  assert.ok(Number.isSafeInteger(data.expiresAt) && data.expiresAt > Date.now());
  return data.token;
}

test('未登录不能访问工作室，网页密码 Cookie 和安卓令牌相互独立', async () => {
  await api('studio/me', {}, 401);
  await api('studio/admin/stats', {}, 401);
  await api('studio/admin/posts', {}, 401);
  const loginRes = await request('login', { body: { password: fixture.TEST_PASSWORD } });
  assert.equal(loginRes.status, 200);
  const cookie = loginRes.headers.getSetCookie().find(s => s.startsWith('admin_token='))?.split(';')[0];
  assert.ok(cookie);
  await api('admin/stats', { cookie });
  await api('studio/admin/stats', { cookie }, 401);
  const token = await login();
  await api('studio/admin/stats', { token });
  await api('admin/stats', { cookie: 'admin_token=' + token }, 401);
  await api('admin/stats', { token }, 401);
});

test('完成授权后可查看账号与统计，退出后会话不再有效', async () => {
  const token = await login();
  await runtime.evictDurableObject('AUTH_STATE', { name: 'admin' });
  const me = await api('studio/me', { token });
  assert.equal(me.login, 'Geeked-cn');
  assert.equal(Number(me.id), 209116810);
  const stats = await api('studio/admin/stats', { token });
  assert.equal(stats.total, 0);
  await api('studio/logout', { token, body: {} });
  await runtime.evictDurableObject('AUTH_STATE', { name: 'admin' });
  await api('studio/me', { token }, 401);
  await api('studio/admin/stats', { token }, 401);
});

test('不同请求状态、缺失或不同的浏览器 Cookie、错误账号不会签发兑换码', async () => {
  const first = await start();
  const second = await start();
  const third = await start();
  const fourth = await start();
  for (const reply of [
    await callback({ ...first, state: nonce() }),
    await callback({ ...second, cookie: '' }),
    await callback({ ...third, cookie: second.cookie }),
    await callback(fourth, 'mockotheraccount'),
  ]) {
    assert.ok(reply.status < 500);
    assert.equal(reply.code, null);
    assert.equal(reply.location, null);
  }
});

test('仅持有正确 verifier 的客户端可兑换，兑换码只能使用一次', async () => {
  const first = await ticket();
  noSession(await exchange({ ...first, verifier: nonce() }));
  const second = await ticket();
  const replies = await Promise.all([exchange(second), exchange(second)]);
  const accepted = replies.filter(reply => reply.status === 200);
  assert.equal(accepted.length, 1);
  assert.ok(accepted[0].data.token);
  noSession(replies.find(reply => reply.status !== 200));
  noSession(await exchange(second));
});

test('兑换码和安卓会话分别检查有效期，无需等待清理任务', async () => {
  const grant = await ticket();
  const db = await authStore();
  await db.exec('UPDATE studio_tickets SET expires_at = 0');
  noSession(await exchange(grant));
  const token = await login();
  await api('studio/me', { token });
  await db.exec('UPDATE studio_sessions SET expires_at = 0');
  await api('studio/me', { token }, 401);
  await api('studio/admin/stats', { token }, 401);
});

test('新建只允许新文件，编辑和删除必须携带当前 SHA，冲突保留原文', async () => {
  const token = await login();
  const file = '测试随笔.md';
  const content = '---\ntitle: 测试随笔\n---\n第一版';
  const read = () => api('studio/admin/post?file=' + encodeURIComponent(file), { token });
  const list = async () => (await api('studio/admin/posts', { token })).posts;
  const edit = (values, status) => api('studio/admin/publish', {
    token, body: { file, content, ...values },
  }, status);
  const remove = (sha, status) => api('studio/admin/delete', { token, body: { file, sha } }, status);

  await edit({}, 409);
  assert.equal((await list()).length, 0);
  await edit({ createOnly: true });
  const initial = await read();
  assert.equal(initial.text, content);
  assert.ok(initial.sha);
  await edit({ createOnly: true, content: '不能覆盖' }, 409);
  await edit({ content: '没有版本号' }, 409);
  assert.equal((await read()).text, content);

  const next = content + '\n第二版';
  await edit({ createOnly: false, sha: initial.sha, content: next });
  const latest = await read();
  assert.equal(latest.text, next);
  assert.notEqual(latest.sha, initial.sha);
  await edit({ sha: initial.sha, content: '过期编辑' }, 409);
  await remove(undefined, 409);
  await remove(initial.sha, 409);
  assert.equal((await read()).text, next);
  await remove(latest.sha);
  assert.equal((await list()).length, 0);
});

test('图片上传需要登录，JPEG 原样写入 main 分支的图片目录，GIF 被拒绝', async () => {
  // 1 × 1 像素的 JPEG，模拟 Android 端压缩后的数据。
  const jpeg = '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/' +
    'wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVL//2Q==';
  const body = { name: 'studio-photo.jpg', dataUrl: 'data:image/jpeg;base64,' + jpeg };
  const writes = async () => (await api('__fixture/uploads')).uploads;
  await api('studio/admin/upload', { body }, 401);
  const token = await login();
  await api('studio/admin/upload', {
    token, body: { name: 'studio-photo.gif', dataUrl: 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=' },
  }, 400);
  assert.deepEqual(await writes(), []);

  const { url } = await api('studio/admin/upload', { token, body });
  assert.match(url, /^\/img\/uploads\/\d{14}-studio-photo\.jpg$/);
  assert.deepEqual(await writes(), [{ path: 'source' + url, content: jpeg, branch: 'main' }]);
});

test('只有登录后才能审核、隐藏和删除评论，公开列表与审核状态一致', async () => {
  const token = await login();
  const queue = status => api('studio/admin/comments?status=' + status, { token });
  const publicIds = async () => (await api('community')).recent.map(row => row.id);
  // 先访问队列，让 PageStats 初始化评论表。
  assert.deepEqual((await queue('all')).comments, []);
  const db = await runtime.getDurableObjectStorage('SITE_STATS', { name: 'blog' });
  await db.exec(`
    INSERT INTO comments (id, path, title, name, text, created_at)
    VALUES (42, '/2026/10/30/hello-world/', '测试文章', '读者', '测试留言', ?)
  `, Date.now());
  const body = action => ({ id: 42, action });
  const moderate = action => api('studio/admin/comments', { token, body: body(action) });
  for (const action of ['approve', 'hide', 'delete']) {
    await api('studio/admin/comments', { body: body(action) }, 401);
  }
  const pending = await queue('pending');
  assert.equal(pending.pending, 1);
  assert.equal(pending.comments[0].id, 42);
  assert.deepEqual(await publicIds(), []);

  await moderate('approve');
  const approved = await queue('approved');
  assert.equal(approved.pending, 0);
  assert.equal(approved.total, 1);
  assert.equal(approved.comments[0].id, 42);
  assert.equal(approved.comments[0].status, 'approved');
  assert.deepEqual(await publicIds(), [42]);

  await moderate('hide');
  assert.deepEqual((await queue('approved')).comments, []);
  assert.equal((await queue('pending')).comments[0].status, 'pending');
  assert.deepEqual(await publicIds(), []);

  await moderate('delete');
  const all = await queue('all');
  assert.deepEqual(all.comments, []);
  assert.equal(all.pending, 0);
  assert.equal(all.total, 0);
  assert.deepEqual(await publicIds(), []);
});
