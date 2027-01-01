import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHarness, experimental_readRawConfig } from 'wrangler';

// 所有请求都由 Wrangler 的本地 Worker 接收，文章索引也完全由测试提供。
const origin = 'https://blog.test';
const article = '/202612/03/21/元旦，新的起点/';
const other = '/2026/11/01/blog/';
const closed = '/2026/10/30/closed/';
const fixture = {
  TEST_PASSWORD: crypto.randomUUID(),
  TEST_SIGNING_KEY: crypto.randomUUID(),
  POST_INDEX: [
    { url: encodeURI(article), title: '元旦，新的起点', comments: true },
    { url: other, title: '博客', comments: true },
    { url: closed, title: '关闭评论的文章', comments: false },
  ],
};
const { rawConfig } = experimental_readRawConfig({ config: './wrangler.jsonc' });
const server = createTestHarness({ workers: [{ config: {
  name: 'community-test',
  main: 'tools/fixtures/community-worker.mjs',
  compatibility_date: rawConfig.compatibility_date,
  durable_objects: rawConfig.durable_objects,
  migrations: rawConfig.migrations,
  ratelimits: rawConfig.ratelimits,
  vars: fixture,
} }] });
let runtime, admin;

before(() => server.listen());
beforeEach(async () => {
  if (runtime) await server.reset();
  runtime = server.getWorker();
  const login = await api('login', { password: fixture.TEST_PASSWORD });
  assert.equal(login.status, 200);
  admin = login.cookie;
});
after(() => server.close());

async function api(path, body, cookie = '', headers = {}) {
  const res = await runtime.fetch(origin + '/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { origin, 'content-type': 'application/json', cookie, ...headers },
    body: JSON.stringify(body),
  });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  return {
    status: res.status,
    data: await res.json(),
    cookie: res.headers.getSetCookie()[0]?.split(';')[0] || '',
  };
}

async function read(path, cookie) {
  const { status, data } = await api(path, undefined, cookie);
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  return data;
}
const community = (path = article, before) => read('community?' + new URLSearchParams({
  path, ...(before ? { before } : {}),
}));
const queue = (query = '') => read('admin/comments' + query, admin);
const stats = () => read('admin/stats', admin);
const submit = (overrides = {}, number = 1) => api('comments', {
  path: encodeURI(article), name: '访客', text: '新年好', parentId: null, ...overrides,
}, '', { 'cf-connecting-ip': '192.0.2.' + number });

async function moderate(id, action) {
  const { status, data } = await api('admin/comments', { id, action }, admin);
  assert.equal(status, 200);
  assert.equal(data.ok, true);
}

function rejected({ status, data }) {
  assert.ok(status >= 400 && status < 500 && status !== 429, '预期请求被校验拦截，实际状态码 ' + status);
  assert.equal(data.ok, false);
  assert.ok(data.error);
}

test('同一浏览器多次心跳只计一次，100 秒后过期，后台和前台显示一致', async () => {
  assert.equal((await read('community')).online, 0);
  const first = await api('online', {});
  assert.equal(first.status, 200);
  assert.equal(first.data.online, 1);
  assert.ok(first.cookie);
  assert.equal((await api('admin/comments', undefined, first.cookie)).status, 401);
  const tabs = await Promise.all([api('online', {}, first.cookie), api('online', {}, first.cookie)]);
  assert.deepEqual(tabs.map(r => r.data.online), [1, 1]);
  const second = await api('online', {});
  assert.equal(second.data.online, 2);
  assert.equal((await queue()).online, 2);
  assert.equal((await stats()).online, 2);
  const db = await runtime.getDurableObjectStorage('SITE_STATS', { name: 'blog' });
  await db.exec('UPDATE presence SET last_seen = ?', Date.now() - 90_000);
  assert.equal((await stats()).online, 2);
  await db.exec('UPDATE presence SET last_seen = ?', Date.now() - 101_000);
  await runtime.evictDurableObject('SITE_STATS', { name: 'blog' });
  assert.equal((await read('community')).online, 0);
  assert.equal((await stats()).online, 0);
  assert.equal((await api('online', {}, second.cookie)).data.online, 1);
  assert.equal((await stats()).total, 0, '心跳和管理请求不能增加浏览量');
});

test('公开前须审核，中文路径统一归档，客户端不能指定状态或文章标题', async () => {
  const text = '你好！\n这是我的第二行。';
  const result = await submit({ name: '  读者  ', text, title: '自定义标题', status: 'approved' });
  assert.equal(result.status, 202);
  assert.equal(result.data.pending, true);
  const pending = await queue();
  assert.equal(pending.pending, 1);
  assert.equal(pending.total, 0);
  const [row] = pending.comments;
  assert.equal(row.status, 'pending');
  assert.equal(row.path, article);
  assert.equal(row.title, '元旦，新的起点');
  assert.equal(row.name, '读者');
  assert.equal(row.text, text);
  assert.ok(Number.isSafeInteger(row.id) && row.id > 0);
  assert.ok(Math.abs(Date.now() - row.createdAt) < 60_000);
  assert.deepEqual((await queue('?status=approved')).comments, []);
  const hidden = await community();
  assert.deepEqual([hidden.total, hidden.comments, hidden.recent], [0, [], []]);
  assert.equal((await stats()).pending, 1);

  await moderate(row.id, 'approve');
  await runtime.evictDurableObject('SITE_STATS', { name: 'blog' });
  const visible = await community(encodeURI(article));
  assert.equal(visible.total, 1);
  assert.equal(visible.counts[article], 1);
  assert.equal(visible.comments[0].text, text);
  assert.ok(!('status' in visible.comments[0]));
  assert.ok(!('sender' in visible.comments[0]));
  assert.equal(visible.recent[0].id, row.id);
  assert.equal(visible.nextCursor, null);
  assert.equal((await read('community')).recent[0].path, article);
  assert.deepEqual((await community(other)).comments, []);
  assert.deepEqual((await queue()).comments, []);
  assert.equal((await queue('?status=approved')).comments[0].id, row.id);
  const summary = await stats();
  assert.deepEqual([summary.pending, summary.comments], [0, 1]);
});

test('回复限同篇已公开评论，隐藏或删除父评论保留回复，不再公开原昵称', async () => {
  assert.equal((await submit({ name: '原作者' })).status, 202);
  const parentId = (await queue()).comments[0].id;
  const reply = { name: '读者', text: '回复内容', parentId };
  rejected(await submit(reply, 2));
  await moderate(parentId, 'approve');
  rejected(await submit({ ...reply, path: other }, 3));
  assert.equal((await submit(reply, 4)).status, 202);
  const childId = (await queue()).comments[0].id;
  assert.equal((await community()).total, 1);
  await moderate(childId, 'approve');
  const visible = await community();
  assert.deepEqual(visible.comments.map(r => r.id), [childId, parentId]);
  assert.equal(visible.comments[0].parentName, '原作者');
  for (const action of ['hide', 'delete']) {
    await moderate(parentId, action);
    const page = await community();
    assert.equal(page.total, 1);
    assert.equal(page.counts[article], 1);
    assert.deepEqual(page.comments.map(r => r.id), [childId]);
    assert.equal(page.comments[0].parentName, null);
    assert.ok(!JSON.stringify(page).includes('原作者'));
    assert.equal((await queue()).pending, action === 'hide' ? 1 : 0);
  }
  await moderate(childId, 'delete');
  assert.equal((await community()).total, 0);
  assert.deepEqual((await queue('?status=all')).comments, []);
});

test('管理接口需要登录，评论校验文章、昵称、正文、回复编号和来源', async () => {
  assert.equal((await api('admin/comments')).status, 401);
  assert.equal((await api('admin/comments', { id: 1, action: 'approve' })).status, 401);
  rejected(await api('admin/comments', { id: 1, action: 'unknown' }, admin));
  rejected(await api('admin/comments', { id: -1, action: 'delete' }, admin));
  rejected(await api('admin/comments?status=unknown', undefined, admin));
  rejected(await api('community?before=-1'));
  for (const endpoint of ['comments', 'online']) {
    assert.equal((await api(endpoint, {}, '', { origin: 'https://other.test' })).status, 403);
    assert.equal((await api(endpoint, {}, '', { 'content-type': 'text/plain' })).status, 415);
  }
  const invalid = [
    { path: closed }, { path: '/2026/11/01/missing/' }, { path: 'https://example.test/blog/' },
    { name: ' ' }, { name: '名'.repeat(25) }, { text: '\n' }, { text: '字'.repeat(1001) },
    { name: '两行\n昵称' }, { parentId: -1 }, { parentId: 9999 }, { title: '过长'.repeat(3000) },
  ];
  for (const [i, input] of invalid.entries()) rejected(await submit(input, i + 1));
  assert.deepEqual((await queue('?status=all')).comments, []);
  assert.equal((await submit({ name: '名'.repeat(24), text: '字'.repeat(1000) }, 30)).status, 202);
});

test('按 IP 限制并发提交、20 秒冷却和每小时留言数量', async () => {
  const results = await Promise.all([submit({ text: '第一条' }), submit({ text: '第二条' })]);
  assert.deepEqual(results.map(r => r.status).sort(), [202, 429]);
  assert.equal((await queue()).pending, 1);
  assert.equal((await submit({ text: '第三条' })).status, 429);
  const db = await runtime.getDurableObjectStorage('SITE_STATS', { name: 'blog' });
  await db.exec('UPDATE comment_limits SET last_sent = ?', Date.now() - 21_000);
  assert.equal((await submit({ text: '间隔后留言' })).status, 202);
  assert.equal((await queue()).pending, 2);
  await db.exec('UPDATE comment_limits SET hits=10, last_sent=?', Date.now() - 21_000);
  assert.equal((await submit({ text: '超出本小时限额' })).status, 429);
  await db.exec('UPDATE comment_limits SET window_start=?', Date.now() - 3_601_000);
  assert.equal((await submit({ text: '下一小时' })).status, 202);
});

test('后台和文章页游标分页均按新到旧返回，无重复和遗漏', async () => {
  for (let i = 1; i <= 51; i++) {
    assert.equal((await submit({ text: '分页测试 ' + i }, i)).status, 202);
  }
  const page = await queue();
  assert.equal(page.pending, 51);
  assert.equal(page.comments.length, 50);
  assert.ok(page.nextCursor);
  const last = await queue('?status=pending&before=' + page.nextCursor);
  assert.equal(last.nextCursor, null);
  assert.equal(last.comments.length, 1);
  const rows = page.comments.concat(last.comments);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.text, '分页测试 ' + (51 - i));
    await moderate(row.id, 'approve');
  }

  const ids = [];
  const sizes = [];
  let before;
  do {
    const part = await community(article, before);
    assert.equal(part.total, 51);
    assert.equal(part.recent.length, 5);
    assert.ok(part.comments.length > 0);
    sizes.push(part.comments.length);
    ids.push(...part.comments.map(r => r.id));
    assert.ok(ids.length <= 51);
    before = part.nextCursor;
  } while (before);
  assert.deepEqual(sizes, [20, 20, 11]);
  assert.deepEqual(ids, rows.map(r => r.id));
});
