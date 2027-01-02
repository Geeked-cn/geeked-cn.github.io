(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const gate = $('#gate'), workspace = $('#workspace'), page = $('#page'), bar = $('#bar'), nav = $('#nav');
  const modal = $('#modal'), sheet = $('#sheet'), bridge = window.Studio;
  const esc = val => String(val ?? '').replace(/[&<>"']/g, s => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[s]);
  const icon = name => `<svg class="icon" aria-hidden="true"><use href="./icons.svg#${name}"></use></svg>`;
  const tool = (name, label, action, value='') =>
    `<button type="button" class="tool" aria-label="${esc(label)}" data-act="${action}" data-value="${esc(value)}">${icon(name)}</button>`;
  const action = (text, act, type='primary', value='') =>
    `<button type="button" class="${type}" data-act="${act}" data-value="${esc(value)}">${esc(text)}</button>`;
  const toNum = val => Math.max(0, Number(val) || 0);
  const num = val => toNum(val).toLocaleString('zh-CN');
  const compact = val => val >= 100000 ? (toNum(val) / 10000).toFixed(1) + ' 万' : num(val);
  const formatDate = time => new Date(time).toLocaleString('zh-CN', {
    month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false
  });
  let owner, busy = false, revision = 0, view = '', access = 0;
  let posts = [], havePosts = false, stats, queue = [], cursor = null, status = 'pending';
  let moreBusy = false;
  let filter = 'online', query = '', trendDays = 7, editor, lastPage = 'posts';
  let noticeTimer, statsTimer, focusBefore, mode;
  let drafts = [], picked = new Map();
  const system = matchMedia('(prefers-color-scheme: dark)');
  const tabs = [
    ['dashboard','概览','grid'], ['posts','文章','file-text'],
    ['compose','写文章','plus'], ['comments','评论','message-square'], ['me','我的','user']
  ];
  const themeModes = [['system','跟随系统','monitor'],['light','浅色','sun'],['dark','深色','moon']];
  try { mode = localStorage.getItem('studio:mode') || 'system'; } catch { mode = 'system'; }
  function applyTheme() {
    const dark = mode === 'dark' || (mode !== 'light' && system.matches);
    document.documentElement.dataset.mode = dark ? 'dark' : 'light';
    try { bridge.bars(dark); } catch {}
  }
  system.addEventListener('change', applyTheme);
  applyTheme();

  function notify(txt) {
    clearTimeout(noticeTimer);
    const toast = $('#toast');
    toast.textContent = txt;
    toast.hidden = false;
    noticeTimer = setTimeout(() => { toast.hidden = true; }, 3200);
  }
  function message(err) {
    if (err?.status === 409 || err?.status === 422) return '文件已变化或同名。请先备份草稿，重新加载后再试。';
    if (err?.status === 401) return '登录已过期，请重新登录。';
    if (err?.status === 403) return '当前账号没有权限，请确认使用 Geeked-cn。';
    if (err?.status === 429) return '请求太频繁，请稍后重试。';
    if (err?.status === 413) return '上传内容过大，请缩小后再试。';
    // 不把后端的详细响应、地址或鉴权参数复制到提示中。
    const detail = String(err?.message || '');
    if (detail.length <= 100 && /[\u4e00-\u9fff]/.test(detail) &&
        !/https?:|bearer|token|github_pat|gh[opsu]_|[a-z\d_-]{36}/i.test(detail)) return detail;
    return '暂时无法连接，请检查网络再试。';
  }
  function panel(title, html, extra='') {
    if (modal.hidden) focusBefore = document.activeElement;
    sheet.className = extra;
    sheet.innerHTML = `<div class="sheet-head"><h2 id="sheet-title">${esc(title)}</h2>${tool('x','关闭','dismiss')}</div>${html}`;
    modal.hidden = false;
    workspace.setAttribute('aria-hidden','true');
    sheet.scrollTop = 0;
    $('.tool', sheet)?.focus({preventScroll:true});
  }
  function dismiss() {
    modal.hidden = true;
    sheet.replaceChildren();
    workspace.removeAttribute('aria-hidden');
    if (focusBefore?.isConnected && !focusBefore.matches('input,textarea')) focusBefore.focus({preventScroll:true});
    focusBefore = null;
  }
  function confirm(title, text, label, act, value='', danger=false) {
    panel(title,`<p class="hint">${esc(text)}</p><div class="buttons">
      ${action('取消','dismiss','soft')}${action(label,act,danger?'danger':'primary',value)}</div>`);
  }
  function lock(on) {
    busy = on;
    for (const el of [workspace,sheet]) {
      el.classList.toggle('busy',on);
      el.setAttribute('aria-busy',String(on));
    }
  }
  function empty(symbol, title, hint='', button='') {
    return `<div class="empty"><span>${icon(symbol)}</span><h3>${esc(title)}</h3><p>${esc(hint)}</p>${button}</div>`;
  }
  function failure(err) {
    return empty('cloud-off','加载失败',message(err),action('重试','refresh','soft'));
  }

  // 认证与浏览器跳转均由 Android 层完成，页面只获取当前账号和管理数据。
  async function api(path, body) {
    if (!owner) throw new Error('请先登录。');
    const session = access;
    try {
      const res = await bridge.api('/api/admin/' + path,body);
      if (session !== access) throw new Error('会话已变化。');
      if (!res || res.ok === false) throw new Error(res?.error || '请求失败。');
      return res;
    } catch (err) {
      if (err?.status === 401 && session === access) showGate(message(err));
      throw err;
    }
  }
  function showGate(hint='') {
    if (owner && editor) keepDraft(false);
    ++access;
    ++revision;
    clearTimeout(statsTimer);
    clearTimeout(noticeTimer);
    $('#toast').hidden = true;
    lock(false);
    owner = editor = stats = cursor = picture = null;
    posts = []; queue = []; drafts = []; picked.clear();
    havePosts = false;
    query = '';
    filter = 'online';
    status = 'pending';
    view = '';
    dismiss();
    bar.replaceChildren(); page.replaceChildren(); nav.replaceChildren();
    workspace.hidden = true;
    gate.hidden = false;
    $('#login').disabled = false;
    $('#login-label').textContent = '使用 GitHub 登录';
    $('#login-status').textContent = hint;
  }
  async function authenticate(resume) {
    const session = ++access;
    $('#login').disabled = true;
    $('#login-label').textContent = resume ? '正在检查登录状态…' : '等待 GitHub 授权…';
    $('#login-status').textContent = resume ? '' : '请在系统浏览器中确认授权，然后返回应用。';
    try {
      const profile = resume ? await bridge.me() : await bridge.login();
      if (session !== access) return;
      if (!profile) return showGate(resume ? '' : '授权未完成，可重新尝试。');
      if (String(profile.login || '').toLowerCase() !== 'geeked-cn' || !profile.id) {
        await bridge.logout().catch(()=>{});
        return showGate('请切换至 Geeked-cn 账号后再试。');
      }
      owner = { id:String(profile.id),login:profile.login };
      gate.hidden = true;
      workspace.hidden = false;
      loadDrafts();
      go('dashboard');
    } catch (err) {
      if (access === session) showGate(message(err));
    }
  }
  function header(title, end='', leading='') {
    bar.innerHTML = `${leading}<h1>${esc(title)}</h1><div class="end">${end}</div>`;
  }
  function navigation() {
    nav.hidden = view === 'editor';
    nav.innerHTML = tabs.map(([key,label,symbol]) =>
      `<button class="tab tab-${key}" aria-label="${label}" data-act="${key==='compose'?'new':'tab'}" data-value="${key}"
       ${view===key?'aria-current="page"':''}><span>${icon(symbol)}${key==='comments' && stats?.pending ? '<i></i>':''}</span>
       ${key==='compose'?'':label}</button>`).join('');
  }
  function go(next) {
    if (!owner || busy) return;
    if (!modal.hidden) dismiss();
    if (editor && view === 'editor' && next !== 'editor') {
      if (!keepDraft(false)) return;
      editor = null;
      picked.clear();
    }
    view = next;
    workspace.dataset.view = view;
    const id = ++revision;
    clearTimeout(statsTimer);
    navigation();
    page.scrollTop = 0;
    if (view === 'dashboard') dashboard(id);
    else if (view === 'posts') listPosts(id);
    else if (view === 'comments') loadComments(id);
    else if (view === 'me') profile();
    else if (view === 'editor') compose();
  }
  function quick(label,symbol,act,text='') {
    return `<button class="quick" data-act="${act}"><span class="swatch">${icon(symbol)}</span>
      <span><b>${label}</b>${text?`<small>${text}</small>`:''}</span>${icon('chevron-right')}</button>`;
  }
  function dashboard(id) {
    header('Suk 管理', tool('external-link','访问博客','site')+tool('refresh-cw','刷新概览','refresh'),
      '<img class="brand" alt="" src="./mark.svg">');
    page.innerHTML = `<div id="numbers"></div>
      <div class="shortcuts">${quick('写文章','edit-3','new')}${quick('草稿箱','archive','drafts',drafts.length ? drafts.length+' 篇本地草稿' : '')}</div>
      <section id="overview"></section>`;
    if (stats) renderStats();
    else $('#numbers').innerHTML='<div class="skeleton"><div class="online">正在读取站点数据…</div></div>';
    loadStats(id);
  }
  async function loadStats(id) {
    clearTimeout(statsTimer);
    try {
      const response = await api('stats');
      if (id !== revision) return;
      stats = response;
      renderStats();
      navigation();
    } catch (err) {
      if (id !== revision) return;
      if (!stats) $('#numbers').innerHTML = failure(err);
      else notify(message(err));
    } finally {
      if (id === revision && !document.hidden) statsTimer = setTimeout(()=>loadStats(id),45000);
    }
  }
  function renderStats() {
    const s = stats;
    $('#numbers').innerHTML = `<section class="metrics">
      <div class="headline"><span>今日访问量</span><div class="online"><i></i>${num(s.online)} 人在线</div></div>
      <div class="today">${compact(s.today)} <small>PV</small></div>
      <div class="totals"><div><span>近 7 天</span><b>${compact(s.week)}</b></div>
        <div><span>累计访问</span><b>${compact(s.total)}</b></div>
        <button data-act="approved"><span>公开评论</span><b>${compact(s.comments)}</b></button></div>
    </section>`;
    $('#overview').innerHTML = `<button class="pending" data-act="pending">
      <span class="swatch">${icon('message-circle')}</span><span>待审核评论</span>
      <b>${num(s.pending)}</b>${icon('chevron-right')}</button>
      <div class="card chart"><div class="split"><h2>访问趋势</h2><div class="period">
      ${[7,30].map(n=>`<button data-act="period" data-value="${n}" aria-pressed="${trendDays===n}">${n} 天</button>`).join('')}</div></div>
      ${chart(s.trend || [])}<small class="muted">按 UTC 日期统计</small></div>
      <section class="card ranking"><h2>热门页面</h2>${(s.top || []).slice(0,5).map((row,i)=>{
        let path = String(row.path);
        try { path = decodeURIComponent(path); } catch {}
        return `<div><span>${String(i+1).padStart(2,'0')}</span><b>${esc(path==='/'?'首页':path)}</b><strong>${num(row.count)}</strong></div>`;
      }).join('') || '<p class="muted">暂无访问数据</p>'}</section>`;
  }
  function chart(data) {
    const last = new Date();
    const rows = new Map(data.map(item => [item.date,toNum(item.n)]));
    const ticks = Array.from({length:trendDays},(_,i)=>
      new Date(last.getTime()-(trendDays-i-1)*86400000).toISOString().slice(0,10));
    const values = ticks.map(t=>rows.get(t)||0);
    const high = Math.max(1,...values);
    const points = values.map((n,i) => [i/(trendDays-1)*300,100-87*n/high]);
    const path = 'M' + points.map(p=>p.join(' ')).join(' L');
    const top = values.indexOf(high);
    const title = `近 ${trendDays} 天最高访问量 ${num(Math.max(...values))}`;
    return `<div class="graph" role="img" aria-label="${title}">
      <svg viewBox="0 0 308 112" preserveAspectRatio="none">
        <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="currentColor" stop-opacity=".23"/>
        <stop offset="100%" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
        <g transform="translate(4 0)">
          <path d="M0 13H300 M0 56H300 M0 100H300" stroke="currentColor" stroke-opacity=".16" stroke-dasharray="4 4"/>
          <path d="${path} L300 104H0Z" fill="url(#area)"/>
          <path d="${path}" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
          ${points.map(([x,y],i)=>trendDays===7||i===top?`<circle cx="${x}" cy="${y}" r="3.2" fill="currentColor"/>`:'').join('')}
        </g>
      </svg>
      <div class="axis">${[0,1,2,3].map(i=>`<small>${ticks[Math.round(i*(trendDays-1)/3)].slice(5).replace('-','/')}</small>`).join('')}</div>
      <span>${title}</span></div>`;
  }


  function draftKey() { return 'studio:drafts:v1:' + owner.id; }
  function loadDrafts() {
    try {
      const data = JSON.parse(localStorage.getItem(draftKey()));
      if (Array.isArray(data)) drafts=data.filter(d=>d && typeof d.id==='string' && typeof d.text==='string');
    } catch { notify('无法读取本机草稿。'); }
  }
  function storeDrafts(next) {
    try {
      localStorage.setItem(draftKey(), JSON.stringify(next));
      drafts = next;
      return true;
    } catch {
      notify('草稿保存失败，请先复制正文或清理本机空间。');
      return false;
    }
  }
  function keepDraft(manual) {
    if (!owner || !editor || !$('#body') || (!manual && !editor.dirty)) return true;
    const d = currentDoc();
    const stamp = Date.now();
    const next = { ...d, source:editor.source, sha:editor.sha, original:editor.original,
      id:editor.id, updated:stamp };
    const result = storeDrafts([next,...drafts.filter(item=>item.id!==editor.id)]);
    $('#draft-state').textContent = result ? '本机已保存' : '尚未保存';
    if (result) {
      editor.dirty = false;
      if (manual) notify('已保存到本机草稿箱。');
    }
    return result;
  }
  function dropDraft(id) {
    return !drafts.some(d=>d.id===id) || storeDrafts(drafts.filter(d=>d.id!==id));
  }
  let autosave;
  function changed() {
    if (!editor) return;
    editor.dirty = true;
    $('#draft-state').textContent = '正在编辑';
    $('#char-count').textContent = num($('#body').value.replace(/\s/g,'').length) + ' 字';
    clearTimeout(autosave);
    const id = editor.id;
    autosave = setTimeout(()=>{ if (editor?.id===id) keepDraft(false); },620);
  }
  function listPosts(id) {
    header('文章', tool('refresh-cw','刷新列表','refresh') + tool('plus','新建文章','new'));
    page.innerHTML = `<label class="search">${icon('search')}<input id="search" type="search"
      placeholder="搜索文件名或草稿标题" aria-label="搜索文章" autocomplete="off" value="${esc(query)}"></label>
      <div class="filters" id="post-filters"></div><section id="post-list"></section>`;
    $('#search').oninput = e => { query=e.target.value; renderPosts(); };
    renderPosts();
    if (filter==='online') fetchPosts(id);
  }
  async function fetchPosts(id) {
    if (!havePosts) $('#post-list').innerHTML='<div class="loading" role="status">正在读取文章…</div>';
    try {
      const data = await api('posts');
      if (id!==revision) return;
      posts = data.posts; havePosts=true;
      renderPosts();
    } catch (err) {
      if (id!==revision) return;
      if (havePosts) notify(message(err));
      else $('#post-list').innerHTML=failure(err);
    }
  }
  function renderPosts() {
    const local = filter==='drafts';
    $('#post-filters').innerHTML =
      `<button data-act="online-posts" aria-pressed="${!local}">已发布${havePosts?' '+num(posts.length):''}</button>
       <button data-act="drafts" aria-pressed="${local}">本机草稿 ${num(drafts.length)}</button>`;
    const items = (local?drafts:posts).filter(p=>(local?(p.title+' '+p.file):p.name)
      .toLowerCase().includes(query.trim().toLowerCase()));
    $('#post-list').innerHTML = items.length ? `<div class="card entries">${items.map(p=>{
      const title = local ? (p.title || '未命名草稿') : p.name.slice(0,-3);
      const hasDraft = !local && drafts.some(d=>d.original===p.name);
      const size = p.size >= 1024 ? Math.round(p.size / 102.4)/10 + ' KB' : num(p.size)+' B';
      const subtitle = local ? formatDate(p.updated) + (p.original?' · 编辑中':' · 未发布') : 'Markdown · ' + size;
      return `<article>
        <button class="entry" data-act="${local?'open-draft':'edit'}" data-value="${esc(local?p.id:p.name)}">
          <span class="swatch">${icon(local?'edit-3':'file-text')}</span>
          <span><b>${esc(title)}</b><small>${esc(subtitle)}${hasDraft?' · 有草稿':''}</small></span>
        </button>
        ${tool(local?'trash-2':'more-horizontal',local?'删除草稿':'文章操作',local?'discard':'manage',local?p.id:p.name)}
      </article>`;
    }).join('')}</div>` : query ? empty('search','没有匹配的文章','试试其他关键词。') :
      empty(local?'archive':'feather',local?'草稿箱是空的':'还没有文章',local?'编辑内容会自动保存在这台设备。':'写下第一篇文章。',action('写文章','new','soft'));
  }
  function openDraft(d) {
    if (!d) return;
    lastPage = view;
    editor = { ...d, dirty:false };
    go('editor');
  }
  function newDoc() {
    const id = 'new-'+Date.now()+'-'+Math.random().toString(36).slice(2,9);
    openDraft({id,sha:'',source:'',original:'',title:'',text:'',tags:'',categories:'',date:now(),file:''});
  }
  function manage(file) {
    const post=posts.find(row=>row.name===file);
    if (!post) return;
    panel('文章操作', `<p class="hint filename">${esc(file)}</p>
      <div class="buttons">${action('编辑','edit','soft',file)}${action('删除文章','delete-post','danger',file)}</div>`);
  }
  async function edit(file) {
    const existing = drafts.find(d=>d.original===file);
    if (existing) return openDraft(existing);
    const id = revision;
    try {
      lock(true);
      $('#bar').classList.add('retrieving');
      const post = await api('post?file='+encodeURIComponent(file));
      if (id!==revision) return;
      const parsed = parsePost(post.text,post.file);
      lock(false);
      openDraft({ ...parsed, id:'edit:'+post.file, file:post.file,
        original:post.file, sha:post.sha, source:post.text });
    } catch (err) {
      if (id===revision) notify(message(err));
    } finally {
      $('#bar').classList.remove('retrieving');
      lock(false);
    }
  }
  async function deletePost(file) {
    const row = posts.find(p=>p.name===file);
    if (!row?.sha) return notify('请刷新列表后再试。');
    try {
      lock(true);
      await api('delete',{file,sha:row.sha});
      if (!owner) return;
      const detached = drafts.map(d=>d.original===file ?
        {...d,original:'',sha:'',id:'copy-'+Date.now()} : d);
      if (detached.some((d,i)=>d!==drafts[i])) storeDrafts(detached);
      posts = posts.filter(p=>p.name!==file);
      dismiss(); renderPosts();
      notify('已提交删除，网站构建后生效。');
    } catch (err) { if (owner) notify(message(err)); }
    finally {lock(false);}
  }

  // 保留锁定字段和备注的原文。只对用户实际改动的顶层键做最小替换。
  function now() {
    return new Date(Date.now()+8*3600000).toISOString().slice(0,16);
  }
  function splitPost(source) {
    const match = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(^---[ \t]*(?:\r?\n|$))/m.exec(source);
    if (match?.index===0) return { raw:match[2],body:source.slice(match[0].length),
      start:match[1],end:match[3],nl:match[1].endsWith('\r\n')?'\r\n':'\n' };
    if (/^\uFEFF?---\s/.test(source)) throw new Error('文章的前言没有结束标记，请先在仓库中修复。');
    if (/^\uFEFF?;;;\s/.test(source)) throw new Error('这篇文章使用 JSON 前言，请在仓库中编辑。');
    return { raw:'',body:source,start:'---\n',end:'---\n',nl:'\n' };
  }
  function yaml(text) {
    try {
      const value = jsyaml.load(text, {schema:jsyaml.JSON_SCHEMA});
      if (value == null) return {};
      if (!Array.isArray(value) && typeof value === 'object') return value;
    } catch {}
    throw new Error('无法解析原文章的前言，请在仓库中确认 YAML 格式。');
  }
  function parsePost(source,file) {
    const {raw,body} = splitPost(source);
    const fields = yaml(raw);
    const names = value => (Array.isArray(value)?value:[value]).filter(v=>v!=null).map(v=>
      Array.isArray(v) ? v.join(' / ') : String(v)).join(', ');
    const date = String(fields.date || '').trim();
    let originalDate = '';
    if (/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d)?/.test(date)) {
      originalDate = date.length===10 ? date+'T00:00' : date.slice(0,16).replace(' ','T');
    }
    return {
      title:String(fields.title ?? file.replace(/\.md$/i,'')), text:body,
      date:originalDate, tags:names(fields.tags), categories:names(fields.categories)
    };
  }
  function createContent(d) {
    const original = parsePost(editor.source,editor.original);
    const {raw,nl,start,end} = splitPost(editor.source);
    const keys = ['title','date','tags','categories'];
    const changed = keys.filter(k=>editor.original ? d[k]!==original[k] : (d[k] || k==='title'));
    let newRaw = raw;
    for (const k of changed) {
      let value = d[k].trim();
      if (k==='date') value = value ? value.replace('T',' ') + ':00' : null;
      if (k==='tags'||k==='categories') value = [...new Set(value.split(/[,，]/).map(v=>v.trim()).filter(Boolean))];
      const line = k + ': ' + JSON.stringify(value) + nl;
      const fields = [...newRaw.matchAll(/^([^\s#-][^:\r\n]*?):(?=[\s]|$)/gm)];
      const index = fields.findIndex(m=>m[1].trim()===k);
      if (index<0) {
        if (Object.prototype.hasOwnProperty.call(yaml(newRaw),k)) {
          throw new Error('原文使用特殊前言格式，无法安全改动此字段。');
        }
        newRaw += line;
      } else {
        const pos = fields[index].index;
        const next = fields[index+1]?.index ?? newRaw.length;
        const keep = (newRaw.slice(pos,next).match(/^#[^\r\n]*/gm)||[]).map(s=>s+nl).join('');
        newRaw = newRaw.slice(0,pos)+line+keep+newRaw.slice(next);
      }
    }
    yaml(newRaw);
    const body = d.text.replace(/\r?\n/g,nl);
    return start+newRaw+end+(!end.endsWith('\n')?nl:'')+body+(editor.original||body.endsWith(nl)?'':nl);
  }
  function slug(title) {
    return title.normalize('NFKC').trim().replace(/[\\/:*?"<>|#%\s]+/g,'-').replace(/^[.-]+|[.-]+$/g,'')
      .slice(0,64).toLowerCase() || 'post-'+Date.now();
  }
  function currentDoc() {
    return Object.fromEntries(['title','file','date','tags','categories','body'].map(k=>[k==='body'?'text':k,$('#'+k).value]));
  }


  function compose() {
    const e = editor;
    header(e.original ? '编辑文章':'新文章',
      action('预览','preview','plain')+action(e.original?'更新':'发布','publish','primary'),
      tool('arrow-left','返回','back'));
    const warning = e.original && !e.date ? '<small>保留原始发布时间，选择新时间将改变文章地址。</small>' : '';
    page.innerHTML = `<section class="editor">
      <div class="edit-info"><span id="draft-state">本机自动存稿</span>
        <span id="char-count">0 字</span><button data-act="save-draft">${icon('save')} 存草稿</button></div>
      <label class="post-title">
        <input id="title" aria-label="文章标题" autocomplete="off" placeholder="文章标题" value="${esc(e.title)}">
      </label>
      <details id="metadata">
        <summary>${icon('settings')}文章设置 <small>日期、分类和标签</small>${icon('chevron-down')}</summary>
        <div class="fields">
          <label>文件名<input id="file" autocomplete="off" type="text" autocapitalize="off" spellcheck="false"
            ${e.original?'readonly':''} value="${esc(e.file)}" placeholder="留空则根据标题生成 .md 文件"></label>
          <label>发布时间（北京时间）<input id="date" type="datetime-local" value="${esc(e.date)}">${warning}</label>
          <label>分类<input id="categories" value="${esc(e.categories)}" placeholder="多个分类用逗号分隔"></label>
          <label>标签<input id="tags" value="${esc(e.tags)}" placeholder="多个标签用逗号分隔"></label>
        </div>
      </details>
      <div class="format" role="group" aria-label="Markdown 编辑">
        <button class="tool" data-act="format" data-value="h2" aria-label="标题">H₂</button>
        ${tool('bold','粗体','format','bold')}${tool('list','列表','format','list')}
        ${tool('link','插入链接','format','link')}${tool('code','代码块','format','code')}
        ${tool('image','上传图片','add-image')}${tool('more-horizontal','摘要分隔符','format','excerpt')}
      </div>
      <textarea id="body" autocomplete="off" spellcheck="false" aria-label="Markdown 正文" placeholder="用 Markdown 记录此刻…"></textarea>
    </section>`;
    const body = $('#body');
    body.value = e.text;
    $('#char-count').textContent=num(e.text.replace(/\s/g,'').length)+' 字';
    $$('.editor input,.editor textarea').forEach(el=>el.oninput=changed);
    $('.format').onmousedown = event=>event.preventDefault();
    if (!e.original && !e.title) $('#title').focus();
  }
  function addMarkdown(type, url, range) {
    const body = $('#body');
    if (!body) return;
    const start = range?.start ?? body.selectionStart, end=range?.end ?? body.selectionEnd;
    const text = body.value.slice(start,end);
    const newline = start>0 && body.value[start-1]!=='\n' ? '\n' : '';
    const [prefix,sample,suffix] = ({
      h2:[newline+'## ','小标题','\n'],bold:['**','加粗文字','**'],list:[newline+'- ','列表项','\n'],
      link:['[','链接文字','](https://)'],code:[newline+'```\n','代码','\n```\n'],
      excerpt:[newline+'<!-- more -->\n','',''],image:[newline+'![','图片',']('+url+')\n']
    })[type];
    const content = text || sample;
    body.setRangeText(prefix+content+suffix,start,end,'end');
    body.focus();
    const at = start+prefix.length;
    if (type==='link' && text) body.setSelectionRange(at+text.length+2,at+text.length+10);
    else body.setSelectionRange(at,at+content.length);
    changed();
  }
  let picture, insertion;
  async function choosePicture() {
    const id = revision;
    const area=$('#body');
    if (!area) return;
    insertion = {start:area.selectionStart,end:area.selectionEnd};
    try {
      const pic = await bridge.pickImage();
      if (id!==revision || !pic) return;
      if (!/^data:image\/(?:jpeg|png|webp);base64,[\w+/]+=*$/.test(pic.dataUrl) ||
          pic.dataUrl.length > 2800000) throw new Error('仅支持 2 MB 以内的 JPG、PNG 或 WebP 图片。');
      picture = pic;
      panel('上传图片', `<img class="picked" alt="所选照片"><p class="hint">图片会上传到 GitHub 仓库并公开访问。删除草稿不会移除图片。</p>
        <div class="buttons">${action('取消','dismiss','soft')}${action('上传并插入','upload')}</div>`);
      $('.picked').src = picture.dataUrl;
    } catch (err) { if (owner) notify(message(err)); }
  }
  async function upload() {
    const id = revision;
    if (!picture || !editor) return;
    lock(true);
    const button=$('[data-act="upload"]');
    button.textContent='正在上传…';
    try {
      const res = await api('upload',{name:picture.name,dataUrl:picture.dataUrl});
      if (id!==revision) return;
      if (!/^\/img\/uploads\/[A-Za-z0-9_\u4e00-\u9fff.-]+$/.test(res.url)) throw new Error('图片地址不正确。');
      picked.set(res.url,picture.dataUrl);
      picture=null;
      dismiss();
      addMarkdown('image',res.url,insertion);
      keepDraft(false);
    } catch(err) { if (owner) notify(message(err)); }
    finally { button.textContent='上传并插入'; lock(false); }
  }
  function preview() {
    keepDraft(false);
    const doc = currentDoc();
    const md = marked.parse(doc.text,{gfm:true,async:false});
    const safe = DOMPurify.sanitize(md, {
      ALLOWED_TAGS:['p','h1','h2','h3','h4','h5','h6','br','hr','strong','a','em','blockquote','img','ul','ol','li','table','thead','tr','th','td','tbody','code','pre','del','s','b','i','mark'],
      ALLOWED_ATTR:['alt','src','start'],ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false,RETURN_DOM_FRAGMENT:true
    });
    for (const img of safe.querySelectorAll('img')) {
      const data = picked.get(img.getAttribute('src'));
      if (data) img.src=data;
      else {
        const placeholder = document.createElement('span');
        placeholder.className='image-alt';
        placeholder.textContent = '图片 · ' + (img.getAttribute('alt')||'未命名');
        img.replaceWith(placeholder);
      }
    }
    panel('文章预览',`<div class="preview"><h1>${esc(doc.title || '未命名')}</h1><div id="rendered"></div></div>
      <p class="hint">本地预览不加载网络图片，链接已停用。</p>`,'expanded');
    $('#rendered').append(safe);
  }
  function prepare() {
    const d = currentDoc();
    d.title = d.title.trim();
    if (!d.title) { $('#title').focus(); throw new Error('请填写文章标题。'); }
    if (!d.text.trim()) { $('#body').focus(); throw new Error('请先写正文。'); }
    let file = editor.original || d.file.trim() || slug(d.title);
    if (!file.endsWith('.md')) file+='.md';
    if (file.includes('..') || file.startsWith('.') || /[\\/:*?"<>|#%\u0000-\u001f]/.test(file)) {
      $('#metadata').open = true;
      throw new Error('文件名包含不支持的字符，请重新填写。');
    }
    if (!editor.original && posts.some(row=>row.name===file)) {
      $('#metadata').open = true;
      throw new Error('同名文章已存在，请更改文件名。');
    }
    if (editor.original && !editor.sha) throw new Error('缺少版本信息，请重新读取文章。');
    const content = createContent(d);
    return { file,content,sha:editor.sha || undefined, createOnly:!editor.original,
      message: (editor.original?'post: update ':'post: ') + d.title };
  }
  function askPublish() {
    try {
      const payload = prepare();
      if (payload.content===editor.source) return notify('还没有修改内容。');
      keepDraft(false);
      const dateChanged = editor.original && currentDoc().date!==parsePost(editor.source,editor.original).date;
      confirm(editor.original?'提交更新？':'发布文章？',
        '将提交 '+payload.file+' 至 GitHub。'+(dateChanged?'修改日期可能导致旧链接失效。':'构建完成后访客即可看到更新。'),
        editor.original?'确认更新':'确认发布','submit');
    } catch(err) {notify(message(err));}
  }
  async function reloadConflict() {
    // 先将当前编辑内容另存为新文件草稿，旧版本无法直接覆盖更新后的文件。
    if (!editor?.original || !keepDraft(true)) return;
    const file = editor.original;
    const copyName = file.replace(/\.md$/i,'')+'-副本.md';
    const copy = { ...currentDoc(), id:'copy-'+Date.now(), file:copyName, original:'', sha:'',
      source:editor.source, updated:Date.now() };
    if (!storeDrafts([copy,...drafts.filter(d=>d.id!==editor.id)])) return;
    editor = null; picked.clear();
    dismiss();go('posts');
    notify('当前内容已保留在本机草稿箱。');
    await edit(file);
  }
  async function publish() {
    const btn=$('[data-act="submit"]');
    const label=btn.textContent;
    const id=revision;
    try {
      const body = prepare();
      lock(true);
      btn.textContent='正在提交…';
      await api('publish',body);
      if (id!==revision) return;
      dropDraft(editor.id);
      editor=null;
      picked.clear();
      query='';filter='online';
      lock(false);dismiss();go('posts');
      notify('已提交，网站构建后生效。');
    } catch(err) {
      if (owner) {
        dismiss();
        if (editor?.original && [409,422].includes(err.status)) {
          confirm('仓库版本已变化','可将本次编辑另存为副本，再读取仓库中的最新文章。','另存并读取','reload-conflict');
        } else notify(message(err));
      }
    } finally {
      lock(false);btn.textContent=label;
    }
  }
  async function loadComments(id, append=false) {
    if (append && moreBusy) return;
    moreBusy = append;
    if (!append) {
      header('评论',tool('refresh-cw','刷新评论','refresh'));
      page.innerHTML = '<div id="comment-filters" class="filters"></div><section id="queue"></section><div id="more"></div>';
      cursor=null;queue=[];
      commentTabs();
      $('#queue').innerHTML='<p class="loading">正在读取评论…</p>';
    } else $('#more').innerHTML='<p class="loading">加载中…</p>';
    try {
      const res = await api('comments?status='+status+(cursor?'&before='+cursor:''));
      if (id!==revision) return;
      if (stats) { stats.pending = res.pending; stats.comments = res.total; stats.online = res.online; }
      queue = append ? queue.concat(res.comments) : res.comments;
      cursor = res.nextCursor;
      commentTabs(res);
      renderComments();
      navigation();
    } catch (err) {
      if (id!==revision) return;
      if (!append) $('#queue').innerHTML=failure(err);
      else {
        $('#more').innerHTML=action('重新加载','more-comments','soft');
        notify(message(err));
      }
    } finally { if (id === revision) moreBusy = false; }
  }
  function commentTabs(summary) {
    const values = [['pending','待审核',summary?.pending ?? stats?.pending],['approved','已公开',summary?.total ?? stats?.comments],['all','全部',null]];
    $('#comment-filters').innerHTML = values.map(([k,title,n])=>
      `<button data-act="filter" data-value="${k}" aria-pressed="${status===k}">${title}${n!=null?' '+num(n):''}</button>`).join('');
  }
  function renderComments() {
    $('#queue').innerHTML = queue.length ? queue.map(c=>{
      const approved = c.status==='approved';
      const reply = c.parentId?`<p class="reply">回复 ${esc(c.parentName || '已删除的评论')}</p>`:'';
      return `<article class="comment card">
        <div class="split"><div class="author"><bdi>${esc(c.name)}</bdi>
        <time>${esc(formatDate(c.createdAt))}</time></div><span class="badge ${approved?'published':''}">${approved?'已公开':'待审核'}</span></div>
        ${reply}<p class="comment-body" dir="auto">${esc(c.text)}</p>
        <div class="source">${icon('file-text')}${esc(c.title || c.path)}</div>
        <div class="comment-actions">${action('删除','ask-remove','remove',c.id)}
          ${action(approved?'隐藏':'通过审核',approved?'hide':'approve',approved?'soft':'primary',c.id)}
        </div></article>`;
    }).join('') : empty('check-circle',status==='pending'?'所有评论已处理':'这里还没有评论');
    $('#more').innerHTML=cursor?action('加载更多','more-comments','soft'):'';
  }
  async function moderate(act,value) {
    const id = Number(value);
    const previous = queue.find(c=>c.id===id);
    if (!previous) return;
    lock(true);
    try {
      await api('comments',{id,action:act});
      if(!owner) return;
      dismiss();
      const approved = previous.status==='approved';
      const delta = act==='delete'?0:act==='approve'?1:-1;
      if (stats) {
        stats.pending=Math.max(0,stats.pending-delta-(act==='delete' && !approved?1:0));
        stats.comments=Math.max(0,stats.comments+delta-(act==='delete' && approved?1:0));
      }
      const scroll=page.scrollTop;
      if (status==='all' && act!=='delete') previous.status=act==='approve'?'approved':'pending';
      else queue=queue.filter(c=>c.id!==id);
      commentTabs();
      renderComments();
      navigation();
      page.scrollTop=scroll;
      if (!queue.length && cursor) await loadComments(revision,true);
      notify(act==='approve'?'评论已公开':act==='hide'?'已移回待审核列表':'评论已删除');
    } catch(err) {
      if(owner){dismiss();notify(message(err));}
    } finally {lock(false);}
  }


  function profile() {
    header('我的');
    page.innerHTML=`<section class="profile"><div class="avatar">${icon('github')}</div>
      <div><h2>${esc(owner.login)}</h2><p>${icon('shield')} 已通过 GitHub 认证</p></div></section>
      <div class="group-title">外观</div>
      <div class="themes">${themeModes.map(([value,text,glyph])=>
        `<button data-act="theme" data-value="${value}" aria-pressed="${mode===value}">${icon(glyph)}${text}</button>`).join('')}</div>
      <div class="card menu">
        ${quick('访问博客','external-link','site','www.xhxh.eu.cc')}
        ${quick('草稿箱','archive','drafts',num(drafts.length)+' 篇本机草稿')}
        ${quick('关于应用','info','about')}
      </div>
      <button class="logout" data-act="logout">${icon('log-out')}退出登录</button>`;
  }
  async function logout() {
    lock(true);
    try { await bridge.logout(); showGate(); }
    catch { showGate('已在本机退出，暂时无法确认服务端会话状态。'); }
    finally { lock(false); }
  }
  function back() {
    if (busy) return true;
    if (!modal.hidden) { picture = null; dismiss(); return true; }
    if (!owner) return false;
    if (view==='editor') {
      if ($('#metadata')?.open) $('#metadata').open=false;
      else go(lastPage);
      return true;
    }
    if (view==='posts' && query) {
      query='';$('#search').value='';renderPosts();
      return true;
    }
    if (view !== 'dashboard') { go('dashboard'); return true; }
    return false;
  }
  document.addEventListener('click', event=>{
    const button = event.target.closest('[data-act]');
    if (!button || button.disabled || busy) return;
    const {act,value}=button.dataset;
    if (act==='login') return authenticate(false);
    if (!owner) return;
    switch (act) {
      case 'tab':
        if (value==='posts') {query='';filter='online';}
        if (value==='comments') status='pending';
        go(value);break;
      case 'refresh':go(view);break;
      case 'period':trendDays=Number(value);renderStats();break;
      case 'theme':
        mode=value;
        try { localStorage.setItem('studio:mode',mode); } catch {}
        applyTheme();
        $$('.themes button').forEach(b=>b.setAttribute('aria-pressed',b===button));
        break;
      case 'site':bridge.openSite();break;
      case 'about':
        panel('关于 Suk 管理','<div class="about"><p>这是 Suk 博客的独立管理工具，仅允许站点管理员通过 GitHub 登录。</p><p>文章通过 GitHub 提交，等待站点构建后上线。新评论需要审核才能公开，隐藏会把评论移回待审核。</p><p>草稿只保存在本机，退出登录后仍会保留。清除应用数据或卸载会移除草稿。</p><small>Feather Icons · Marked · DOMPurify · js-yaml</small></div>');
        break;
      case 'logout':confirm('退出登录？','本机草稿会保留，下次管理博客需要重新登录。','确认退出','sign-out', '', true); break;
      case 'sign-out':logout();break;
      case 'dismiss':case 'back':back();break;
      case 'new':newDoc();break;
      case 'drafts':case 'online-posts':
        filter=act==='drafts'?'drafts':'online';query='';go('posts');break;
      case 'discard':confirm('删除草稿？','只会移除此设备上的草稿，不影响已发布的文章。','确认删除','remove-draft',value,true);break;
      case 'remove-draft':if (dropDraft(value)) {dismiss();renderPosts();} break;
      case 'open-draft':openDraft(drafts.find(d=>d.id===value));break;
      case 'edit':dismiss();edit(value);break;
      case 'manage':manage(value);break;
      case 'delete-post':confirm('删除文章？',value+' 将从 GitHub 仓库中删除，站点构建后下线。','确认删除','delete-confirm',value,true);break;
      case 'delete-confirm':deletePost(value);break;
      case 'save-draft':keepDraft(true);break;
      case 'format':addMarkdown(value);break;
      case 'add-image':choosePicture();break;
      case 'upload':upload();break;
      case 'preview':preview();break;
      case 'publish':askPublish();break;
      case 'submit':publish();break;
      case 'reload-conflict':reloadConflict();break;
      case 'approved':case 'pending':case 'filter':status=value || act;go('comments');break;
      case 'more-comments':loadComments(revision,true);break;
      case 'ask-remove':confirm('永久删除评论？','删除后无法恢复。已公开的回复将独立保留。','确认删除','delete',value,true);break;
      case 'delete':case 'approve':case 'hide':moderate(act,value);break;
    }
  });
  document.addEventListener('keydown',ev=>{ if (ev.key==='Escape') back(); });
  document.addEventListener('visibilitychange',()=>{
    if (!owner) return;
    clearTimeout(statsTimer);
    if (document.hidden) keepDraft(false);
    else if (view==='dashboard') loadStats(revision);
  });
  window.addEventListener('pagehide',()=>keepDraft(false));
  window.StudioUI = Object.freeze({back});
  authenticate(true);
})();
