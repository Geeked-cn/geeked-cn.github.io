import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const root = new URL('../app/src/main/assets/web/', import.meta.url);
const script = await readFile(new URL('data.js', root), 'utf8');
const seed = JSON.parse(await readFile(new URL('seed.json', root), 'utf8'));
const site = 'https://www.xhxh.eu.cc';

function reader(t, getText = async () => { throw new Error('offline'); }) {
  const { window } = new JSDOM('<!doctype html>', { url: 'https://reader.test/', runScripts: 'outside-only' });
  t.after(() => window.close());
  window.SukTransport = { getText };
  window.fetch = async url => {
    assert.equal(url, './seed.json');
    return { ok: true, json: async () => structuredClone(seed) };
  };
  window.eval(script);
  return window;
}

test('内置文章无需网络即可阅读，代码块、表格与中文链接保留', async t => {
  let attempts = 0;
  const { SukData } = reader(t, async () => { attempts++; throw new Error('offline'); });
  const data = await SukData.load();
  assert.equal(data.updatedAt, 0);
  assert.ok(data.posts.length > 0);
  for (const post of data.posts) {
    assert.match(post.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(new URL(post.path, site).pathname, post.path);
    assert.ok((await SukData.article(post)).length > 0);
    if (post.path.endsWith('/markdown-cheatsheet/')) {
      assert.match(post.html, /<table>/);
      assert.match(post.html, /<pre><code>/);
      assert.match(post.html, /href="https:\/\/hexo.io\/"/);
    }
    if (decodeURI(post.path).includes('元旦，新的起点')) assert.equal(post.date, '2026-12-31');
  }
  assert.equal(attempts, 0);
});

test('合并同步请求，按原始地址配对，离线重开能读取上次缓存', async t => {
  const row = { url: '/2026/12/31/新年/', title: '跨年', text: '新年好', comments: false, labels: ['日常', '日常'] };
  const calls = [];
  const mock = async path => {
    calls.push(path);
    if (path === '/search-index.json') return JSON.stringify([row]);
    if (path === '/atom.xml') return '<feed xmlns="http://www.w3.org/2005/Atom"><entry>' +
      '<link href="' + site + encodeURI(row.url) + '"/><published>2026-12-31T18:00:00Z</published>' +
      '<content><![CDATA[<p>新年好</p>]]></content></entry></feed>';
    throw new Error('optional home unavailable');
  };
  const first = reader(t, mock);
  const [a, b] = await Promise.all([first.SukData.refresh(), first.SukData.refresh()]);
  assert.equal(a, b);
  assert.equal(calls.filter(p => p === '/search-index.json').length, 1);
  const [post] = a.posts;
  assert.equal(post.date, '2027-01-01');
  assert.equal(post.path, encodeURI(row.url));
  assert.equal(post.labels.length, 1);
  assert.equal(post.comments, false);
  assert.equal(post.html, '<p>新年好</p>');
  const second = reader(t);
  second.localStorage.setItem('suk:reader:v1', first.localStorage.getItem('suk:reader:v1'));
  const fromCache = await second.SukData.load();
  assert.equal(fromCache.updatedAt, a.updatedAt);
  assert.equal(fromCache.posts[0].html, post.html);
  await assert.rejects(second.SukData.refresh(), /offline/);
  assert.equal(await second.SukData.load(), fromCache);
});

test('超过 Atom 数量的旧文按需补齐，拒绝错版，断网时全文按纯文本转义', async t => {
  const rows = Array.from({ length: 26 }, (_, i) => ({
    title: String(i), text: '内文 ' + i, url: '/2026/12/30/' + i + '/',
  }));
  rows[24].text = '文章 <b>示例</b>';
  const { SukData } = reader(t, async path => {
    if (path === '/search-index.json') return JSON.stringify(rows);
    if (path === '/atom.xml') return '<feed><entry><link href="' + rows[0].url +
      '"/><content><![CDATA[<p>过时内容</p>]]></content></entry></feed>';
    if (path === rows[25].url) return '<article><div class="prose"><p><strong>内文 25</strong></p></div></article>';
    throw new Error('offline');
  });
  const { posts } = await SukData.refresh();
  assert.equal(posts.length, 26);
  assert.equal(await SukData.article(posts[0]), '<p>内文 0</p>');
  assert.equal(await SukData.article(posts[24]), '<p>文章 &lt;b&gt;示例&lt;/b&gt;</p>');
  assert.equal(await SukData.article(posts[25]), '<p><strong>内文 25</strong></p>');
  assert.ok(posts[25].html);
});

test('文章只允许阅读排版和 HTTPS 资源，拒绝脚本及非本站文章路径', async t => {
  const { SukData } = reader(t);
  const path = '/2026/10/26/post/';
  const html = await SukData.article({ path, html:
    '<p class="test" onclick="forbidden()" style="font-size:999px">标题</p>' +
    '<script>forbidden()</script><svg><text>forbidden</text></svg><iframe src="https://example.test"></iframe>' +
    '<img src="file:///forbidden"><a href="javascript:forbidden()">文本</a>' +
    '<img src="/img/test.webp" alt="示意图" onerror="forbidden()">' +
    '<a href="../related/">下一篇</a>'
  });
  assert.doesNotMatch(html, /forbidden|onclick|onerror|class=|style=|<svg|<iframe|<script|javascript:|file:/i);
  assert.ok(html.includes('src="' + site + '/img/test.webp"'));
  assert.ok(html.includes('href="' + site + '/2026/10/26/related/"'));
  await assert.rejects(SukData.article({ path: '//example.test/', html }));
  await assert.rejects(SukData.article({ path: '/api/admin/posts', html }));
});
