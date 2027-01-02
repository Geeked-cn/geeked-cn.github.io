// 仅运行本地的 Worker、SQLite 和 WebView 页面脚本，不发外网请求。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { createTestHarness, experimental_readRawConfig } from 'wrangler';

const base = new URL('../app/src/main/assets/web/', import.meta.url);
const asset = file => readFile(new URL(file, base), 'utf8');
const origin = 'https://www.xhxh.eu.cc';
const seed = JSON.parse(await asset('seed.json'));
const config = experimental_readRawConfig({ config: './wrangler.jsonc' }).rawConfig;
const password = crypto.randomUUID();

test('域名不可用时只从静态源站同步文章，不向它发送用户评论或 Cookie', async t => {
  const {window:w} = new JSDOM('', {url:origin+'/__suk_reader__/',runScripts:'outside-only'});
  t.after(()=>w.close());
  Object.defineProperty(w.navigator, 'userAgent', {value:'Android SukReader/1.0'});
  const log=[];
  w.fetch=async (url,options)=>{
    log.push([url,options.method,options.credentials]);
    if (url==='https://geeked-cn.github.io/atom.xml') return new Response('feed');
    throw new Error('offline');
  };
  w.eval(await asset('transport.js'));
  assert.equal(await w.SukTransport.getText('/atom.xml'),'feed');
  await assert.rejects(w.SukTransport.getText('/api/community'));
  await assert.rejects(w.SukTransport.postText('/api/comments',{name:'读者',text:'仅本人可见'}));
  await assert.rejects(w.SukTransport.getText('/api/admin/posts'));
  assert.deepEqual(log,[
    ['/atom.xml','GET','same-origin'],
    ['https://geeked-cn.github.io/atom.xml','GET','omit'],
    ['/api/community','GET','same-origin'],
    ['/api/comments','POST','same-origin']
  ]);
});

async function until(condition) {
  for (let i = 0; i < 180; i++) {
    if (condition()) return;
    await wait(20);
  }
  assert.fail('超时: ' + String(condition));
}

async function updateReader(t, initial=seed) {
  const {window:w} = new JSDOM(await asset('index.html'), {
    url:origin+'/__suk_reader__/index.html',runScripts:'outside-only',pretendToBeVisual:true
  });
  t.after(()=>w.close());
  const q = selector => w.document.querySelector(selector);
  w.matchMedia = () => ({matches:false,addEventListener(){}});
  w.SukTransport = {site:origin,reader:true,getText:async()=>'{}',postText:async()=>'{}'};
  w.SukData = {load:async()=>initial,refresh:async()=>initial,article:async()=>'<p>正文</p>'};
  w.SukComments = {mount(){}};
  const commands = [];
  // 记录原生导航，不让 jsdom 执行自定义协议。
  new w.Function('location',await asset('app.js'))({
    set href(url) { if (!url.startsWith('suk-reader://appearance/')) commands.push(url); }
  });
  await until(()=>q('.hero'));
  const app = w.SukApp;
  const update = (status, fields={})=>app.update({current:'2.3.4',status,version:'',notes:'',
    size:0,progress:0,message:'',manual:false,canInstall:false,...fields});
  return {w,q,app,commands,update};
}

function mockChat(w) {
  let active = false;
  const calls = [];
  w.SukChat = {
    open(...args) { active = true; calls.push(args); },
    isOpen:()=>active,
    back() {
      if (!active) return false;
      active = false;
      w.document.dispatchEvent(new w.Event('sukchat:close'));
      return true;
    }
  };
  return calls;
}

test('居中的 AI 聊天入口独立于导航，返回优先关闭聊天，随后只提示一次更新', async t => {
  const {w,q,app,commands,update} = await updateReader(t);
  const calls = mockChat(w);
  assert.ok(q('link[rel="stylesheet"][href="./ai-chat.css"]'));
  assert.ok(q('script[defer][src="./ai-chat.js"] ~ script[defer][src="./app.js"]'));
  const chat = q('#tabs button:nth-child(3)');
  assert.equal(chat.textContent.trim(),'AI 聊天');
  chat.click();
  assert.deepEqual(calls,[[]]);
  q('#tabs [data-value="me"]').click();
  q('.hero').click();
  assert.equal(q('#app').dataset.page,'home');
  app.visibility(false);
  update('ready',{version:'2.4.0'});
  app.visibility(true);
  w.document.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape'}));
  assert.ok(w.SukChat.isOpen());
  assert.ok(q('#modal').hidden);
  assert.equal(app.back(),true);
  assert.ok(!w.SukChat.isOpen());
  assert.ok(!q('#modal').hidden);
  assert.equal(q('#update-version').textContent,'新版本 2.4.0');
  assert.equal(app.back(),true);
  chat.click();
  assert.equal(app.back(),true);
  assert.ok(q('#modal').hidden);
  assert.equal(app.back(),false);
  assert.deepEqual(commands,[]);
});

test('聊天期间推迟首页重绘和重新联网的同步，关闭后保留滚动位置', async t => {
  const {w,q,app} = await updateReader(t);
  mockChat(w);
  const fresh = structuredClone(seed);
  fresh.posts[0].title = '刚更新的文章';
  const {promise,resolve} = Promise.withResolvers();
  let syncs = 0;
  w.SukData.refresh = ()=>{ syncs++; return promise; };
  const home = q('.hero');
  q('#scroll').scrollTop = 115;
  w.dispatchEvent(new w.Event('online'));
  q('#tabs [data-action="chat"]').click();
  resolve(fresh);
  await wait(0);
  w.dispatchEvent(new w.Event('online'));
  assert.equal(syncs,1);
  assert.equal(q('.hero'),home);
  assert.equal(app.back(),true);
  assert.equal(syncs,2);
  assert.equal(q('.hero strong').textContent,fresh.posts[0].title);
  assert.equal(q('#scroll').scrollTop,115);
});

test('问小桃只传当前文章标题及最多 6000 个 UTF-16 码元的纯文本，截断避开半个表情', async t => {
  const data = structuredClone(seed);
  const post = data.posts[0];
  post.text = '文'.repeat(5999) + '🍑结尾';
  const {w,q,app,update} = await updateReader(t,data);
  const calls = mockChat(w);
  q('.hero').click();
  await until(()=>!q('#body').hasAttribute('aria-busy'));
  const ask = q('#top [data-action="chat"]');
  assert.equal(ask.textContent.trim(),'问小桃');
  q('#comments').textContent = '评论和昵称';
  ask.click();
  assert.deepEqual({...calls[0][0]},{title:post.title,text:'文'.repeat(5999)});
  q('[data-action="preferences"]').click();
  update('ready',{version:'2.4.0'});
  assert.ok(q('#modal').hidden);
  assert.equal(app.back(),true);
  assert.equal(q('#app').dataset.page,'article');
  assert.ok(q('#modal').hidden);
  assert.equal(app.back(),true);
  assert.ok(!q('#modal').hidden);
});

test('手动检查应用版本、重试和下载进度均由原生状态驱动', async t => {
  const {q,app,commands,update} = await updateReader(t);
  update('error',{message:'离线'});
  assert.ok(q('#modal').hidden);
  update('idle');
  q('#tabs [data-value="me"]').click();
  assert.equal(q('[data-app-version]').textContent,'2.3.4');
  q('[data-action="about"]').click();
  assert.match(q('.about').textContent,/版本 2\.3\.4/);
  app.back();
  q('[data-action="update"]').click();
  update('checking',{manual:true});
  assert.match(q('#update-status').textContent,/检查/);
  update('error',{manual:true,message:'请稍后重试'});
  assert.equal(q('#update-message').textContent,'请稍后重试');
  assert.ok(!q('[data-action="retry-update"]').hidden);
  q('[data-action="retry-update"]').click();
  update('latest',{manual:true});
  assert.equal(q('#update-status').textContent,'已是最新版本');
  app.back();
  q('[data-action="update"]').click();
  const download = {version:'2.4.0',manual:true,size:1572864,notes:'改进阅读\n<b>纯文本</b>'};
  update('downloading',{...download,progress:37});
  assert.equal(q('#update-panel progress').value,37);
  assert.match(q('#update-label').textContent,/37%/);
  assert.match(q('#update-meta').textContent,/2\.3\.4 · 1\.5 MB/);
  assert.equal(q('.update-notes p').textContent,download.notes);
  assert.equal(q('.update-notes b'),null);
  app.back();
  update('downloading',{...download,progress:80});
  assert.ok(q('#modal').hidden);
  q('[data-action="update"]').click();
  assert.equal(q('#update-panel progress').value,80);
  update('verifying',download);
  assert.ok(q('#update-panel progress').hidden);
  assert.ok(q('[data-action="install-update"]').hidden);
  assert.deepEqual(commands,Array(3).fill('suk-reader://update/check'));
});

test('自动更新不打断阅读或其他弹层，允许稍后安装、授权和取消后再安装', async t => {
  const {q,app,commands,update} = await updateReader(t);
  const release = {version:'2.4.0',progress:100};
  q('.hero').click();
  q('[data-action="preferences"]').click();
  update('ready',release);
  assert.equal(q('#sheet-title').textContent,'阅读设置');
  app.back();
  update('ready',release);
  assert.ok(q('#modal').hidden);
  app.back();
  assert.ok(!q('#modal').hidden);
  assert.match(q('#update-version').textContent,/2\.4\.0/);
  assert.equal(q('.update-actions [data-action="dismiss"]').textContent,'稍后安装');
  q('.update-actions [data-action="dismiss"]').click();
  update('ready',release);
  q('#tabs [data-value="me"]').click();
  assert.ok(q('#modal').hidden);
  assert.ok(q('#update-label.update-ready'));
  assert.deepEqual(commands,[]);
  q('[data-action="update"]').click();
  const install = q('[data-action="install-update"]');
  assert.equal(install.textContent,'去授权');
  assert.ok(!q('#update-permission').hidden);
  install.click();
  update('installing',release);
  assert.ok(install.hidden);
  app.visibility(false);
  update('ready',{...release,canInstall:true,message:'已取消安装'});
  app.visibility(true);
  assert.equal(q('#update-message').textContent,'已取消安装');
  assert.ok(q('#update-permission').hidden);
  assert.equal(install.textContent,'立即安装');
  install.click();
  assert.deepEqual(commands,['suk-reader://update/install','suk-reader://update/install']);
});

test('后台下载完成后回到前台只提示一次，不覆盖正在查看的设置', async t => {
  const {q,app,commands,update} = await updateReader(t);
  app.visibility(false);
  update('ready',{version:'2.4.0'});
  assert.ok(q('#modal').hidden);
  app.visibility(true);
  assert.ok(!q('#modal').hidden);
  app.back();
  app.visibility(false);
  app.visibility(true);
  assert.ok(q('#modal').hidden);
  q('#tabs [data-value="me"]').click();
  q('[data-action="preferences"]').click();
  update('ready',{version:'2.5.0'});
  assert.equal(q('#sheet-title').textContent,'阅读设置');
  app.back();
  q('[data-action="update"]').click();
  assert.equal(q('#update-version').textContent,'新版本 2.5.0');
  assert.deepEqual(commands,[]);
});

test('客户端与本地 Worker 联调，覆盖同步、在线、搜索、收藏、草稿和审核回复', async t => {
  const server = createTestHarness({ workers: [{ config: {
    name:'android-qa', main:'tools/fixtures/community-worker.mjs',
    compatibility_date:config.compatibility_date, durable_objects:config.durable_objects,
    migrations:config.migrations, ratelimits:config.ratelimits,
    vars:{TEST_PASSWORD:password, TEST_SIGNING_KEY:crypto.randomUUID(),
      POST_INDEX:seed.posts.map(p=>({url:p.path,title:p.title,comments:p.comments}))}
  }}]});
  await server.listen();
  t.after(()=>server.close());
  const api = server.getWorker();
  const { window:w } = new JSDOM(await asset('index.html'), {
    url: origin + '/__suk_reader__/index.html', runScripts:'outside-only', pretendToBeVisual:true
  });
  t.after(()=>w.close());
  const q = selector => w.document.querySelector(selector);
  w.matchMedia = () => ({matches:false,addEventListener(){}});
  w.HTMLElement.prototype.scrollIntoView = ()=>{};
  w.HTMLElement.prototype.scrollTo = ()=>{};
  const posts = JSON.parse(JSON.stringify(seed.posts));
  let offline = false, visitor = '';
  let ip = '192.0.2.1';
  w.fetch = async (path, init = {})=>{
    if (path === './seed.json') return Response.json(seed);
    if (offline) throw new Error('offline');
    if (path === '/search-index.json') return Response.json(posts.map(p=>({...p,url:p.path})));
    if (path === '/atom.xml' || path === '/') return new Response('');
    assert.ok(path.startsWith('/api/'));
    const res = await api.fetch(origin + path,{ method:init.method, body:init.body,
      headers:{origin,cookie:visitor,'cf-connecting-ip':ip,...init.headers}});
    if (path === '/api/online') visitor = res.headers.get('set-cookie').split(';')[0];
    return res;
  };
  const admin = await api.fetch(origin+'/api/login',{method:'POST',body:JSON.stringify({password}),
    headers:{origin,'content-type':'application/json'}});
  assert.equal(admin.status,200);
  const cookie = admin.headers.get('set-cookie').split(';')[0];
  async function review(body) {
    const res = await api.fetch(origin+'/api/admin/comments',{
      method:body?'POST':'GET',body:JSON.stringify(body),headers:{cookie,origin,'content-type':'application/json'}
    });
    assert.equal(res.status,200);
    return res.json();
  }
  for (const file of ['transport.js','data.js','comments.js','app.js']) w.eval(await asset(file));
  await until(()=>q('.live')?.textContent.includes('1 在线'));
  assert.equal((await review()).online,1);
  q('.search-btn').click();
  q('#keyword').value = posts[0].title;
  q('#keyword').dispatchEvent(new w.Event('input'));
  q('.row').click();
  await until(()=>q('.sc-submit'));
  q('.mark').click();
  assert.equal(q('.mark').getAttribute('aria-pressed'),'true');
  q('.sc-name').value = '读者';
  q('.sc-text').value = '一段草稿';
  q('.sc-text').dispatchEvent(new w.Event('input',{bubbles:true}));
  const calls = mockChat(w);
  q('#top [data-action="chat"]').click();
  assert.deepEqual({...calls[0][0]},{title:posts[0].title,text:posts[0].text.slice(0,6000)});
  assert.equal(w.SukApp.back(),true);
  assert.equal(q('.sc-name').value,'读者');
  assert.equal(q('.sc-text').value,'一段草稿');
  w.SukApp.back();
  q('.row').click();
  await until(()=>q('.sc-submit'));
  assert.equal(q('.sc-text').value,'一段草稿');
  offline=true;
  q('.sc-submit').click();
  await until(()=>!q('.sc-submit').disabled);
  assert.equal(q('.sc-text').value,'一段草稿');
  assert.equal((await review()).pending,0);
  offline=false;
  q('.sc-submit').click();
  await until(()=>q('.sc-text').value==='');
  const queue=await review();
  assert.equal(queue.pending,1);
  assert.equal(queue.total,0);
  assert.equal(queue.comments[0].text,'一段草稿');
  const id = queue.comments[0].id;
  await review({id,action:'approve'});
  q('.sc-refresh').click();
  await until(()=>q('.sc-reply'));
  ip='192.0.2.2';
  q('.sc-reply').click();
  q('.sc-text').value='收到啦';
  q('.sc-submit').click();
  await until(()=>q('.sc-text').value==='');
  const after=await review();
  assert.equal(after.comments[0].parentId,id);
  assert.equal(after.total,1);
  w.SukApp.back();
  w.SukApp.back();
  q('#tabs [data-value="saved"]').click();
  assert.equal(q('.row strong').textContent,posts[0].title);
  q('#tabs [data-value="me"]').click();
  q('[data-action="preferences"]').click();
  q('[data-value="dark"]').click();
  assert.equal(w.document.documentElement.dataset.mode,'dark');
});
