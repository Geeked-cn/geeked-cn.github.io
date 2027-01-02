import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as flush } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

const script = await readFile(new URL('../android/app/src/main/assets/web/ai-chat.js', import.meta.url), 'utf8');
const user = content => ({ role: 'user', content });
const assistant = content => ({ role: 'assistant', content });
const online = { ok: true, enabled: true };
const demo = { ok: true, enabled: false };
const answer = reply => ({ ok: true, reply });

function page(t, reader = false) {
  const url = reader ? 'https://blog.test/__suk_reader__/index.html' : 'https://blog.test/';
  const { window: w } = new JSDOM('<button id="entry">聊天</button>', { url, runScripts: 'outside-only' });
  const queue = [], requests = [], posts = [];
  // 所有响应由用例指定。延迟响应即使收到取消信号仍会回送，检验过期结果不会写入新对话。
  w.fetch = async (path, init = {}) => {
    requests.push({ path, init, expected: queue.length > 0 });
    if (init.method === 'POST') posts.push(JSON.parse(init.body));
    const data = await queue.shift();
    if (data instanceof Error) throw data;
    const status = data?.code === 'rate_limited' ? 429 : data?.ok ? 200 : 503;
    return Response.json(data, { status });
  };
  t.after(() => {
    w.close();
    for (const { path, init, expected } of requests) {
      assert.ok(expected, '多余的请求 ' + path);
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      assert.equal(init.cache, 'no-store');
      if (path === '/api/ai/status') {
        assert.equal(init.method ?? 'GET', 'GET');
        assert.equal(init.body, undefined);
      } else {
        assert.equal(path, '/api/ai/chat');
        assert.equal(init.method, 'POST');
        assert.equal(new Headers(init.headers).get('Content-Type'), 'application/json');
      }
    }
    assert.equal(queue.length, 0, '所有预期请求均已发出');
  });
  w.eval(script);
  const q = selector => w.document.querySelector(selector);
  const dialog = q('#suk-chat'), input = q('textarea'), chat = w.SukChat;
  const button = action => q('[data-chat="' + action + '"]');
  const click = action => button(action).click();
  function type(text) {
    input.value = text;
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
  }
  function send(text) {
    type(text);
    click('send');
  }
  async function open(status = online, article) {
    queue.push(status);
    chat.open(article);
    await flush();
  }
  return { w, q, dialog, input, chat, button, click, type, send, open, queue, requests, posts };
}

test('未配置时仅点选预设试聊，文章和通用话题都不发 POST，切回在线后不转发预设记录', async t => {
  const { q, dialog, input, chat, click, send, open, queue, requests, posts } = page(t, true);
  assert.equal(requests.length, 0);
  await open(demo);
  assert.equal(dialog.dataset.state, 'demo');
  assert.equal(q('.peach-art img').getAttribute('src'), './ai-face.svg');
  assert.ok(input.disabled);
  assert.match(q('.peach-note').textContent, /预设/);
  const prompt = q('.peach-questions span').textContent;
  click('prompt');
  assert.equal(q('.peach-user').textContent, prompt);
  assert.ok(q('.peach-assistant').textContent);
  chat.back();
  await open(demo, { title: '小记', text: '院子里的桃花开了。' });
  click('prompt');
  assert.match(q('.peach-assistant').textContent, /桃花/);
  assert.equal(requests.length, 2);
  assert.deepEqual(posts, []);
  queue.push(online);
  click('detach');
  await flush();
  assert.equal(q('.peach-log').childElementCount, 0);
  queue.push(answer('你好呀'));
  send('你好');
  await flush();
  assert.deepEqual(posts, [{ messages: [user('你好')] }]);
});

test('在线聊天支持中文输入法，Enter 发送纯文本，用户输入与回答都不能变成 HTML', async t => {
  const { w, q, input, button, type, open, queue, posts } = page(t);
  await open();
  assert.equal(q('.peach-art img').getAttribute('src'), '/suk/ai-face.svg');
  assert.ok(!input.disabled && button('send').disabled);
  const message = '<b>试试</b>', reply = '<a href="/test">第一行</a>\n<img src="x">';
  type('  ' + message + ' ');
  const enter = options => input.dispatchEvent(new w.KeyboardEvent('keydown', {
    key: 'Enter', bubbles: true, cancelable: true, ...options
  }));
  enter({ isComposing: true });
  enter({ shiftKey: true });
  assert.equal(posts.length, 0);
  queue.push(answer(reply));
  assert.equal(enter(), false);
  await flush();
  assert.deepEqual(posts, [{ messages: [user(message)] }]);
  assert.equal(q('.peach-user').textContent, message);
  assert.equal(q('.peach-assistant').textContent, reply);
  assert.equal(q('.peach-log b, .peach-log a, .peach-log img[src="x"]'), null);
  assert.equal(input.value, '');
  assert.equal(w.localStorage.length, 0);
  assert.equal(w.sessionStorage.length, 0);
});

test('文章只在发送时附加，截断保留完整字符，解除或更换文章时隔离上下文和草稿', async t => {
  const { q, input, chat, type, click, send, open, queue, posts } = page(t, true);
  await open();
  type('普通草稿');
  chat.back();
  const title = '题'.repeat(199), text = '文'.repeat(5999);
  const article = { title: title + '🍑', text: text + '🍑', comments: ['评论'], author: '昵称' };
  await open(online, article);
  assert.equal(q('.peach-source span').textContent, title);
  assert.equal(input.value, '');
  assert.deepEqual(posts, []);
  const question = q('.peach-questions span').textContent;
  queue.push(answer('文章回答'));
  click('prompt');
  await flush();
  assert.deepEqual(posts[0], { messages: [user(question)], article: { title, text } });
  queue.push(online);
  click('detach');
  await flush();
  assert.ok(q('.peach-source').hidden);
  assert.equal(input.value, '普通草稿');
  queue.push(answer('闲聊回答'));
  send('普通问题');
  await flush();
  assert.deepEqual(posts[1], { messages: [user('普通问题')] });
  chat.back();
  await open(online, article);
  assert.equal(q('.peach-assistant').textContent, '文章回答');
  chat.back();
  await open(online, { title, text: '另一篇' });
  assert.equal(q('.peach-log').childElementCount, 0);
  chat.back();
  await open(online, { title, text: '   ' });
  assert.ok(q('.peach-source').hidden);
  assert.equal(q('.peach-assistant').textContent, '闲聊回答');
});

test('请求只带最近五轮完整问答，页面最多保留二十轮，单次请求合计不超过 16000 个码元', async t => {
  const { q, open, send, queue, posts } = page(t);
  await open();
  const history = [];
  for (let i = 1; i <= 21; i++) {
    const prompt = '问' + i, reply = '答' + i;
    queue.push(answer(reply));
    send(prompt);
    await flush();
    assert.deepEqual(posts.at(-1).messages, [...history.slice(-10), user(prompt)]);
    history.push(user(prompt), assistant(reply));
  }
  assert.equal(q('.peach-log').childElementCount, 40);
  assert.equal(q('.peach-user').textContent, '问2');
  const long = '答'.repeat(6000);
  for (const text of ['甲', '乙', '丙']) {
    queue.push(answer(long));
    send(text.repeat(1500));
    await flush();
  }
  assert.deepEqual(posts.at(-1).messages, [user('乙'.repeat(1500)), assistant(long), user('丙'.repeat(1500))]);
});

test('状态失败可重新检查，限流后保留问题并重试，不重复记入历史', async t => {
  const { q, dialog, input, click, send, open, queue, posts } = page(t);
  await open(new Error('offline'));
  assert.equal(dialog.dataset.state, 'offline');
  assert.ok(input.disabled);
  queue.push(online);
  click('refresh');
  await flush();
  queue.push({ ok: false, code: 'rate_limited', error: 'upstream details' });
  send('还好吗');
  await flush();
  assert.match(q('.peach-note').textContent, /稍等/);
  assert.equal(input.value, '还好吗');
  assert.equal(q('.peach-log').childElementCount, 0);
  queue.push(answer('很好'));
  click('refresh');
  await flush();
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], posts[0]);
  assert.equal(q('.peach-assistant').textContent, '很好');
  assert.ok(q('.peach-note').hidden);
  queue.push(answer('好呀'));
  send('继续');
  await flush();
  assert.deepEqual(posts[2].messages, [user('还好吗'), assistant('很好'), user('继续')]);
});

test('断网时可手动选择预设试聊，服务中途停用时也不自动重发问题', async t => {
  const { q, dialog, input, button, click, send, open, queue, requests, posts } = page(t);
  await open(new Error('offline'));
  assert.ok(!button('demo').hidden && !button('refresh').hidden);
  click('demo');
  click('prompt');
  assert.equal(dialog.dataset.state, 'demo');
  assert.ok(q('.peach-assistant').textContent);
  assert.equal(requests.length, 1);
  queue.push(online);
  click('refresh');
  await flush();
  queue.push({ ok: false, code: 'not_configured' }, demo);
  send('想聊聊');
  await flush();
  assert.equal(dialog.dataset.state, 'demo');
  assert.ok(input.disabled);
  assert.deepEqual(posts, [{ messages: [user('想聊聊')] }]);
  assert.equal(requests.at(-1).path, '/api/ai/status');
});

test('停止生成和关闭都取消请求，恢复草稿并忽略迟到的回答', async t => {
  const { w, q, dialog, input, chat, click, send, open, queue, requests } = page(t);
  let closed = 0;
  w.document.addEventListener('sukchat:close', () => closed++);
  q('#entry').focus();
  await open();
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  queue.push(first.promise, second.promise);
  send('先等等');
  const stop = requests.at(-1).init.signal;
  assert.ok(q('.peach-typing') && input.readOnly);
  click('send');
  assert.ok(stop.aborted);
  assert.equal(input.value, '先等等');
  send('下次再说');
  const close = requests.at(-1).init.signal;
  click('close');
  assert.ok(close.aborted);
  assert.equal(closed, 1);
  assert.ok(!dialog.open && !chat.isOpen());
  assert.equal(w.document.activeElement, q('#entry'));
  await open();
  first.resolve(answer('第一条'));
  second.resolve(answer('第二条'));
  await flush();
  assert.equal(input.value, '下次再说');
  assert.equal(q('.peach-log').childElementCount, 0);
});

test('清空要确认，Esc 优先取消确认，确认后移除历史和草稿，撤销进行中的请求', async t => {
  const { w, q, input, chat, type, click, send, open, queue, requests, posts } = page(t);
  await open();
  queue.push(answer('你好'));
  send('嗨');
  await flush();
  type('未发出');
  click('clear');
  assert.ok(!q('.peach-confirm').hidden);
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.ok(q('.peach-confirm').hidden && chat.isOpen());
  assert.equal(input.value, '未发出');
  assert.equal(q('.peach-assistant').textContent, '你好');
  const late = Promise.withResolvers();
  queue.push(late.promise);
  click('send');
  const signal = requests.at(-1).init.signal;
  click('clear');
  click('erase');
  assert.ok(signal.aborted);
  late.resolve(answer('过期'));
  await flush();
  assert.equal(input.value, '');
  assert.equal(q('.peach-log').childElementCount, 0);
  queue.push(answer('重新开始'));
  send('新问题');
  await flush();
  assert.deepEqual(posts.at(-1), { messages: [user('新问题')] });
});

test('重新打开时立即清空草稿，不会中断状态检查导致输入框一直不可用', async t => {
  const { dialog, input, chat, type, click, open, queue } = page(t);
  await open();
  type('旧草稿');
  chat.back();
  const status = Promise.withResolvers();
  queue.push(status.promise);
  chat.open();
  click('clear');
  click('erase');
  status.resolve(online);
  await flush();
  assert.equal(dialog.dataset.state, 'online');
  assert.ok(!input.disabled);
  assert.equal(input.value, '');
});
