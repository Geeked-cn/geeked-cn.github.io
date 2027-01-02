(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const { site, reader, getText, postText } = window.SukTransport;
  const app = $('#app'), top = $('#top'), main = $('#scroll'), content = $('#content');
  const tabs = $('#tabs'), modal = $('#modal'), sheet = $('#sheet');
  const esc = v => String(v ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
  const ico = (id, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="./img/icons.svg#${id}"></use></svg>`;
  const sparkles = `<svg class="sparkles" viewBox="0 0 28 28" fill="currentColor" aria-hidden="true">
    <path d="M11 4c1.5 7.5 3 9 10 11-7 1.8-8.5 3.5-10 11C9.4 18.5 8 16.8 1 15 8 13 9.4 11.5 11 4Z"/>
    <path fill="var(--gold)" d="M21 1c.8 4.2 1.7 5.2 5.8 6.2C22.7 8.3 21.8 9.3 21 13.5c-.9-4.2-1.8-5.2-5.9-6.3C19.2 6.2 20.1 5.2 21 1Z"/>
    <circle cx="22" cy="22" r="1.8"/>
  </svg>`;
  const chatOpen = () => window.SukChat?.isOpen();
  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem('suk:app:' + key)) ?? fallback; }
    catch { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem('suk:app:' + key, JSON.stringify(value)); }
    catch { alertUser('本机存储空间不足'); }
  }
  let notifyTimer;
  function alertUser(text) {
    if (chatOpen()) return;
    clearTimeout(notifyTimer);
    const n = $('#notice');
    n.textContent = text;
    n.hidden = false;
    notifyTimer = setTimeout(() => { n.hidden = true; }, 2300);
  }
  let articles = [], updated = 0, loading = false, online = null, counts = {}, total = null;
  let visible = true, heartbeatTimer, beatBusy = false, lastSync = 0;
  let syncPending = false, redrawPending = false;
  let route = { view:'home', slide:0, tag:'', scroll:0 };
  const history = [];
  const saved = new Set(read('saved', []));
  let recents = read('recents', []);
  const reading = read('reading', {});
  const prefs = { mode:'system', size:18, ...read('prefs', {}) };
  const appearance = matchMedia('(prefers-color-scheme: dark)');
  let systemDark = appearance.matches;
  let cleanComments, previousFocus, screenId = 0, lastProgress = 0;
  let release = { current:'', status:'idle' }, promptedVersion = '';
  const navItems = [
    ['home','home','首页'],['archive','archive','归档'],
    ['chat',null,'AI 聊天'],
    ['saved','bookmark','收藏'],['me','user','我的']
  ];
  const modeLabels = { system:'跟随系统', light:'浅色', dark:'深色' };
  function theme() {
    const dark = prefs.mode === 'system' ? systemDark : prefs.mode === 'dark';
    const mode = dark ? 'dark' : 'light';
    if (document.documentElement.dataset.mode !== mode) {
      document.documentElement.dataset.mode = mode;
      $('meta[name="theme-color"]').content = dark ? '#141a19' : '#f9faf7';
      if (reader) location.href = 'suk-reader://appearance/' + mode;
    }
    document.documentElement.style.setProperty('--text-size', prefs.size + 'px');
  }
  appearance.addEventListener('change', e => { systemDark = e.matches; theme(); });
  const getPost = path => articles.find(item => item.path === path);
  const pathKey = path => { try { return decodeURIComponent(path); } catch { return path; } };
  const commentCount = post => counts[pathKey(post.path)] || 0;
  function nav() {
    tabs.hidden = !navItems.some(n => n[0] === route.view);
    if (tabs.hidden) return;
    tabs.innerHTML = navItems.map(([key, icon, label]) => {
      if (key === 'chat') return `<button data-action="chat" aria-haspopup="dialog"><span>${sparkles}</span>${label}</button>`;
      return `<button data-action="tab" data-value="${key}" ${route.view === key ? 'aria-current="page"' : ''}>
        <span>${ico(icon)}</span>${label}</button>`;
    }).join('');
  }
  function button(icon, label, action, cls = '', value = '') {
    return `<button class="tool ${cls}" data-action="${action}" aria-label="${esc(label)}" data-value="${esc(value)}">${ico(icon)}</button>`;
  }
  function syncButton() {
    return button('refresh-cw', '同步文章', 'sync', loading ? 'rotating' : '');
  }
  const status = () => `<span class="live ${online === null ? 'off' : ''}"><i></i>${online === null ? (updated && navigator.onLine ? '已缓存' : '离线') : online + ' 在线'}</span>`;
  function bookmark(post, cls = '') {
    const on = saved.has(post.path);
    return `<button class="tool mark ${cls}" data-action="save" aria-label="${on ? '取消收藏' : '收藏文章'}" aria-pressed="${on}" data-value="${esc(post.path)}">${ico('bookmark')}</button>`;
  }
  function refreshStatus() {
    $$('.live').forEach(el => { el.outerHTML = status(); });
    $$('[data-count]').forEach(el => {
      const count = counts[pathKey(el.dataset.count)];
      el.textContent = total === null ? '评论' : String(count || 0);
    });
    $$('[data-action="sync"].tool').forEach(el => el.classList.toggle('rotating',loading));
    if ($('#last-sync')) $('#last-sync').textContent = syncText();
  }
  function syncText() {
    if (loading) return '同步中…';
    if (!updated) return '内置文章';
    const date = new Date(updated);
    return '上次同步 ' + (date.getMonth() + 1) + '/' + date.getDate() + ' ' +
      String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
  }
  const date = post => post.date ? post.date.split('-').join('.') : '';
  function cover(post, eager = false) {
    const kind = post.cover.endsWith('brand.webp') ? 'logo-art' : post.cover.endsWith('markdown.svg') ? 'md-art' : '';
    return `<img class="art ${kind}" src="${esc(post.cover)}" alt="" ${eager ? '' : 'loading="lazy"'} referrerpolicy="no-referrer">`;
  }
  function meta(post) {
    return `<span class="details">${date(post) ? '<time>' + esc(date(post)) + '</time><i></i>' : ''}
      <span>${post.minutes || 1} 分钟</span>
      ${post.comments ? `<span class="bubble">${ico('message-circle')}<span data-count="${esc(post.path)}">${total === null ? '评论' : commentCount(post)}</span></span>` : ''}</span>`;
  }
  function noItems(icon, title, hint, action) {
    return `<div class="empty"><span>${ico(icon)}</span><h3>${title}</h3><p>${hint}</p>
      ${action ? '<button class="primary" data-action="tab" data-value="home">浏览文章</button>' : ''}</div>`;
  }
  function renderRows(items, opts = {}) {
    return `<div class="rows">${items.map(post => {
      const tags = post.labels.filter(tag => tag !== post.title);
      const description = post.summary !== post.title ? post.summary : (tags[0] || 'Suk 的博客手记');
      return `<article class="story">
        <button class="row" data-action="read" data-value="${esc(post.path)}">
          <span class="row-text">
            <strong>${esc(post.title)}</strong><span class="desc">${esc(description)}</span>
            ${meta(post)}
          </span>
          <span class="thumb">${cover(post)}${opts.progress && reading[post.path] ?
            `<span class="mini-progress" style="width:${Math.round(reading[post.path] * 100)}%"></span>` : ''}</span>
        </button>
        ${opts.removable ? bookmark(post, 'remove') : ''}
      </article>`;
    }).join('')}</div>`;
  }
  function topics() {
    const list = [...new Set(articles.flatMap(p => p.labels.filter(x => x !== p.title && x.length <= 15)))];
    const priority = ['随笔','Hexo','写作','部署','Markdown'];
    return [...priority.filter(t => list.includes(t)), ...list.filter(t => !priority.includes(t))];
  }
  function renderFeed() {
    const tag = route.tag || '';
    const items = tag ? articles.filter(p => p.labels.includes(tag)) : articles.slice(1);
    $('#feed').innerHTML = renderRows(items) + '<div class="end">共 ' + (tag ? items.length : articles.length) + ' 篇文章</div>';
    $$('.topics button').forEach(btn => btn.setAttribute('aria-pressed', btn.dataset.value === tag));
  }
  function home() {
    top.innerHTML = `<div class="brand"><img src="./img/mark.svg" alt="">Suk<span>の</span>Blog</div>
      <div class="right">${status()}${button('search','搜索文章','search','search-btn')}</div>`;
    const slides = articles.filter((p, i) => i === 0 || !/\/(brand\.webp|markdown\.svg)$/.test(p.cover)).slice(0, 3);
    if (!slides.length) {
      content.innerHTML = noItems('inbox','还没有文章','下拉重新同步博客');
      return;
    }
    const slide = Math.min(route.slide || 0, slides.length - 1);
    content.innerHTML = `<section class="featured" aria-label="精选文章">
      <div class="rail">${slides.map((p,i) => `<div class="slide">
        <button class="hero" data-action="read" data-value="${esc(p.path)}">
          ${cover(p, true)}<span class="veil"></span>
          <span class="feature-tag">${ico(i ? 'feather' : 'star')}${i ? '编辑精选' : '最新推荐'}</span>
          <span class="hero-copy"><strong>${esc(p.title)}</strong>${meta(p)}</span>
        </button>${bookmark(p, 'glass')}
      </div>`).join('')}</div>
      ${slides.length > 1 ? `<div class="dots" aria-hidden="true">${slides.map((p,i) => `<i class="${i===slide?'current':''}"></i>`).join('')}</div>` : ''}
    </section>
    <div class="topics" aria-label="文章分类">${['',...topics()].map(tag =>
      `<button data-action="filter" data-value="${esc(tag)}">${esc(tag || '最新文章')}</button>`).join('')}</div>
    <div id="feed"></div>`;
    renderFeed();
    const rail = $('.rail');
    rail.scrollLeft = slide * rail.clientWidth;
    rail.addEventListener('scroll', () => {
      route.slide = Math.round(rail.scrollLeft / rail.clientWidth);
      $$('.dots i').forEach((el,i) => el.classList.toggle('current', i === route.slide));
    }, { passive:true });
  }

  function plainHeader(title, actions = '', goBack = false) {
    top.innerHTML = (goBack ? button('arrow-left','返回','back') : '') +
      `<h1>${esc(title)}</h1><div class="right">${actions}</div>`;
  }
  function archive() {
    plainHeader('文章归档',syncButton()+button('search','搜索文章','search'));
    let prev = '';
    content.innerHTML = `<div class="section-note">共收录 ${articles.length} 篇文章</div><div class="timeline">` +
      articles.map(p => {
        const month = p.date ? p.date.slice(0,7) : '其他';
        const h = prev !== month ? `<h2>${esc(month.replace('-', ' 年 '))}${p.date ? ' 月' : ''}</h2>` : '';
        prev = month;
        return h + `<button data-action="read" data-value="${esc(p.path)}">
          <time>${esc(p.date.slice(-2))}</time><span>${esc(p.title)}<small>${p.minutes} 分钟阅读</small></span>${ico('chevron-right')}</button>`;
      }).join('') + '</div>';
  }
  function library(isHistory) {
    const items = (isHistory ? recents : [...saved].reverse()).map(getPost).filter(Boolean);
    plainHeader(isHistory ? '阅读记录' : '我的收藏',
      isHistory ? (items.length ? button('trash-2','清空记录','clear-history') : '') : button('search','搜索文章','search'), isHistory);
    content.innerHTML = items.length ? `<div class="section-note">共 ${items.length} 篇 · 保存在这台设备上</div>` +
      renderRows(items,{removable:!isHistory,progress:isHistory}) :
      noItems(isHistory ? 'clock':'bookmark',isHistory?'还没有阅读记录':'还没有收藏',
        isHistory?'打开一篇文章，会在这里记录阅读进度。':'点击文章上的书签，留到以后再读。',true);
  }
  function search() {
    top.innerHTML = button('arrow-left','返回','back') + `<div class="search-input">${ico('search')}
      <input id="keyword" type="search" placeholder="搜索标题、正文或标签" aria-label="搜索文章" autocomplete="off" enterkeyhint="search"></div>`;
    const input = $('#keyword');
    input.value = route.query || '';
    const update = () => {
      const term = input.value.trim().toLocaleLowerCase();
      route.query = input.value;
      const items = articles.filter(p => [p.title,p.text,...p.labels].some(x => x.toLocaleLowerCase().includes(term)));
      content.innerHTML = !term ? `<h2 class="block-title">按标签浏览</h2><div class="tags">${topics().map(t =>
        `<button data-action="query" data-value="${esc(t)}">${esc(t)}</button>`).join('')}</div>
        <h2 class="block-title">最近发布</h2>` + renderRows(articles.slice(0,6)) :
        items.length ? `<div class="section-note">找到 ${items.length} 篇文章</div>` + renderRows(items) :
          noItems('search','没有找到文章','试试其他关键词。');
      main.scrollTop = 0;
    };
    input.oninput = update;
    input.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) input.blur(); };
    update();
    if (!route.query) input.focus();
  }
  function me() {
    plainHeader('我的', status());
    function setting(icon, title, right, act, url) {
      const tag = url ? 'a' : 'button';
      return `<${tag} class="setting" ${url ? 'href="' + url + '"' : 'data-action="' + act + '"'}>
          ${ico(icon)}<b>${title}</b>${right}${ico(url ? 'arrow-up-right' : 'chevron-right')}</${tag}>`;
    }
    content.innerHTML = `<section class="identity">
      <img src="./img/avatar.webp" alt=""><div><h2>Suk の Blog</h2><p>记录、思考与分享</p></div>
    </section>
    <div class="stats">${[['文章',articles.length,'archive'],['收藏',saved.size,'saved'],['已读',recents.length,'history']].map(([label,value,act]) =>
        `<button data-action="${act === 'history' ? 'history' : 'tab'}" data-value="${act}"><b>${value}</b>${label}</button>`).join('')}</div>
    <div class="group">
      ${setting('clock','阅读记录','','history')}
      ${setting('type','阅读设置','<small>'+prefs.size+' px</small>','preferences')}
      ${setting('refresh-cw','同步文章','<small id="last-sync">'+syncText()+'</small>','sync')}
      ${reader ? setting('download','应用更新','<small id="update-label"></small>','update') : ''}
    </div>
    <div class="group">
      ${setting('external-link','博客网站','',null,site+'/')}
      ${setting('key','管理后台','<small>浏览器登录</small>',null,site+'/admin')}
      ${setting('info','关于应用','<small data-app-version></small>','about')}
    </div>`;
    refreshUpdate();
  }
  function openSheet(title, html) {
    if (modal.hidden) previousFocus = document.activeElement;
    sheet.innerHTML = `<div class="sheet-head"><h2 id="sheet-title">${title}</h2>${button('x','关闭','dismiss')}</div>` + html;
    modal.hidden = false;
    sheet.scrollTop = 0;
    $('.tool',sheet)?.focus({preventScroll:true});
  }
  function closeSheet() {
    modal.hidden = true;
    previousFocus?.focus({preventScroll:true});
  }
  function updateLabel() {
    return ({
      idle:'检查更新', checking:'正在检查…', latest:'已是最新版本',
      downloading:'正在下载 ' + release.progress + '%', verifying:'正在校验…',
      ready:'可安装更新', error:'更新失败', installing:'等待系统确认…'
    })[release.status];
  }
  function showUpdate() {
    openSheet('应用更新',`<div id="update-panel">
      <div class="update-info"><img src="./img/mark.svg" alt=""><div>
        <h3 id="update-version"></h3><p id="update-meta"></p>
      </div></div>
      <div class="update-notes"><h3>更新内容</h3><p></p></div>
      <p id="update-status" role="status"></p>
      <progress max="100" aria-label="更新下载进度"></progress>
      <p id="update-message"></p>
      <p id="update-permission">请在系统设置中开启「允许来自此来源的应用」，返回后按系统提示确认安装。</p>
      <div class="update-actions">
        <button data-action="dismiss"></button>
        <button class="primary" data-action="retry-update">重试</button>
        <button class="primary" data-action="install-update"></button>
      </div>
    </div>`);
    renderUpdate();
  }
  function renderUpdate() {
    const { current, status, version, notes, size, progress, message, canInstall } = release;
    const ready = status === 'ready';
    if (ready) promptedVersion = version;
    $('#update-version').textContent = version && version !== current ? '新版本 ' + version : 'Suk 博客';
    const bytes = size >= 1048576 ? (size / 1048576).toFixed(1) + ' MB' : Math.ceil(size / 1024) + ' KB';
    $('#update-meta').textContent = '本机版本 ' + (current || '—') + (size > 0 ? ' · ' + bytes : '');
    $('.update-notes').hidden = !notes;
    const copy = $('.update-notes p');
    if (copy.textContent !== notes) copy.textContent = notes || '';
    $('#update-status').textContent = ready ? '更新已下载' : updateLabel();
    const bar = $('#update-panel progress');
    bar.hidden = status !== 'downloading';
    bar.value = progress || 0;
    $('#update-message').textContent = message || '';
    $('#update-permission').hidden = !ready || canInstall;
    $('.update-actions [data-action="dismiss"]').textContent = ready ? '稍后安装' :
      status === 'latest' || status === 'error' ? '关闭' : '收起';
    $('[data-action="retry-update"]').hidden = status !== 'error';
    const install = $('[data-action="install-update"]');
    install.hidden = !ready;
    install.textContent = canInstall ? '立即安装' : '去授权';
  }
  function refreshUpdate() {
    if (!reader || !screenId || chatOpen()) return;
    const ready = release.status === 'ready';
    $$('[data-app-version]').forEach(el => { el.textContent = release.current; });
    const label = $('#update-label');
    if (label) {
      label.textContent = updateLabel();
      label.classList.toggle('update-ready', ready);
    }
    $('#tabs [data-value="me"]')?.classList.toggle('update-ready', ready);
    if (!modal.hidden && $('#update-panel')) {
      renderUpdate();
    } else if (ready && promptedVersion !== release.version && modal.hidden && visible && !document.hidden &&
               (route.view === 'home' || route.view === 'me')) {
      // 阅读或操作其他弹层时保留提示点，回到首页或「我的」才展示一次。
      showUpdate();
    }
  }
  function preferences() {
    openSheet('阅读设置',`<div class="modes">${[['system','monitor'],['light','sun'],['dark','moon']].map(([k,icon]) =>
      `<button data-action="mode" aria-pressed="${prefs.mode===k}" data-value="${k}">${ico(icon)}${modeLabels[k]}</button>`).join('')}</div>
      <div class="fontsize"><span>正文字号</span>${button('minus','减小字号','font','','-1')}
      <output id="size">${prefs.size}</output>${button('plus','增大字号','font','','1')}</div>
      <p class="sample">把想清楚的事写下来，把写下来的事做出来。</p>`);
  }
  async function about() {
    openSheet('关于 Suk 博客',`<div class="about"><p>${reader ? '版本 <span data-app-version>' + esc(release.current) + '</span> · ' : ''}www.xhxh.eu.cc</p>
    <p>文章来自 Suk の Blog。打开应用时自动同步，也可以在首页下拉刷新。离线时可读内置或上次同步的文章，网络图片可能需要重新加载。</p>
    <p>收藏、阅读进度、昵称和评论草稿都保存在本机。提交的昵称与评论审核后公开。在线统计使用短期匿名 Cookie，应用进入后台后暂停更新。</p>
    <p>清除应用数据或卸载会移除保存在本机的记录。</p>
    <details><summary>图像与开源许可</summary><p>插图和头像沿用博客现有资源，原始图像来自 <a href="https://imsuk.cn/">imsuk.cn</a>，权利归原作者。</p>
    <pre id="licenses"></pre></details></div>`);
    const licenses = $('#licenses');
    try {
      licenses.textContent = (await Promise.all(['Feather-LICENSE.txt','Source-Sans-LICENSE.txt'].map(f =>
        fetch('./'+f).then(r => r.text())))).join('\n\n');
    } catch { licenses.textContent = 'Feather Icons (MIT) · Source Sans Pro (OFL 1.1)'; }
  }

  function progress() {
    if (route.view !== 'article' || !$('#body') || !$('#body').childElementCount) return;
    const max = Math.max(1, $('#body').offsetTop + $('#body').offsetHeight - main.clientHeight);
    lastProgress = Math.min(1, main.scrollTop / max);
    $('#progress').style.transform = 'scaleX('+lastProgress+')';
  }
  let positionTimer;
  function remember() {
    if (route.view !== 'article' || !$('#body')?.childElementCount) return;
    reading[route.path] = lastProgress;
    save('reading', reading);
  }
  main.addEventListener('scroll', () => {
    if (route.view !== 'article') return;
    progress();
    clearTimeout(positionTimer);
    positionTimer = setTimeout(remember,350);
  }, {passive:true});

  async function article(id) {
    const post = getPost(route.path) || route.post;
    if (!post) { back(); return; }
    route.post = post;
    recents = [post.path, ...recents.filter(p=>p!==post.path)].slice(0,100);
    save('recents',recents);
    const ask = `<button data-action="chat" aria-haspopup="dialog">${sparkles}问小桃</button>`;
    plainHeader('阅读', ask + button('type','阅读设置','preferences') + bookmark(post) + button('share-2','分享文章','share'),true);
    top.insertAdjacentHTML('beforeend','<div id="progress"></div>');
    lastProgress = 0;
    const idx = articles.findIndex(p=>p.path===post.path);
    const next = articles[idx+1];
    content.innerHTML = `<article class="reading">
       <h1>${esc(post.title)}</h1>
       <div class="byline"><img src="./img/avatar.webp" alt="">Suk<span>·</span>${esc(date(post))}<span>·</span>${post.minutes} 分钟阅读
         ${post.comments ? `<button data-action="discussion" aria-label="跳转到评论">${ico('message-circle')}<span data-count="${esc(post.path)}">${total===null?'评论':commentCount(post)}</span></button>` : ''}
       </div>
       <div class="banner">${cover(post,true)}</div>
       <div id="body" class="prose" aria-busy="true">正在打开文章…</div>
       <div class="tags">${post.labels.filter(t=>t!==post.title).map(t =>
        `<button data-action="query" data-value="${esc(t)}"># ${esc(t)}</button>`).join('')}</div>
       ${next?`<button class="next" data-action="read" data-value="${esc(next.path)}"><span><small>下一篇</small>${esc(next.title)}</span>${ico('arrow-right')}</button>`:''}
       <div id="comments"></div>
     </article>`;
    const body = $('#body');
    try {
      const html = await SukData.article(post);
      if (id !== screenId) return;
      body.innerHTML = html; // SukData 仅返回白名单重建后的正文
    } catch {
      if (id !== screenId) return;
      const p = document.createElement('p');
      p.textContent = post.text;
      body.replaceChildren(p);
    }
    body.removeAttribute('aria-busy');
    if (post.comments) cleanComments = SukComments.mount($('#comments'),post);
    if (route.scroll) main.scrollTop = route.scroll;
    else if (reading[post.path] > 0.06 && reading[post.path] < 0.98) {
      const max = body.offsetTop + body.offsetHeight - main.clientHeight;
      main.scrollTop = Math.max(0, reading[post.path] * max);
    }
    if (route.discussion) {
      route.discussion = false;
      $('#comments').scrollIntoView({block:'start'});
    }
    progress();
  }
  function draw() {
    screenId++;
    if (cleanComments) { cleanComments(); cleanComments = null; }
    app.dataset.page = route.view;
    main.scrollTop = 0;
    nav();
    switch(route.view) {
      case 'home': home(); break;
      case 'archive': archive(); break;
      case 'saved': library(false); break;
      case 'history': library(true); break;
      case 'search': search(); break;
      case 'me': me(); break;
      case 'article': article(screenId); return;
    }
    main.scrollTop = route.scroll || 0;
    if (route.view !== 'me') refreshUpdate();
  }
  function leave() {
    remember();
    route.scroll = main.scrollTop;
    clearTimeout(positionTimer);
    if (!modal.hidden) closeSheet();
  }
  function open(next, root = false) {
    leave();
    if (root) history.length = 0;
    else { history.push(route); if (history.length > 32) history.shift(); }
    route = next;
    draw();
  }
  function back() {
    if (window.SukChat?.back()) return true;
    if (!modal.hidden) { closeSheet(); return true; }
    if (history.length) {
      leave();
      route = history.pop();
      draw();
      return true;
    }
    if (route.view !== 'home') { open({view:'home'},true); return true; }
    if (route.tag) { route.tag = ''; renderFeed(); return true; }
    remember();
    return false;
  }
  function toggle(path) {
    const removing = saved.has(path);
    if (removing) saved.delete(path); else saved.add(path);
    save('saved',[...saved]);
    $$('.mark').filter(el=>el.dataset.value===path).forEach(el=>{
      el.setAttribute('aria-pressed',String(!removing));
      el.setAttribute('aria-label',removing?'收藏文章':'取消收藏');
    });
    if (route.view==='saved') {
      const y = main.scrollTop;
      library(false);
      main.scrollTop = y;
    }
    alertUser(removing ? '已取消收藏' : '已加入收藏');
  }
  async function share() {
    const post = getPost(route.path) || route.post;
    const url = site + post.path;
    if (reader) {
      location.href = 'suk-reader://share?' + new URLSearchParams({ title:post.title,url });
      return;
    }
    try {
      if (navigator.share) await navigator.share({title:post.title,url});
      else { await navigator.clipboard.writeText(url); alertUser('链接已复制'); }
    } catch(e) {
      if (e.name !== 'AbortError') alertUser('暂时无法分享');
    }
  }
  function openChat() {
    if (!modal.hidden) return;
    if (!window.SukChat) { alertUser('聊天暂时不可用'); return; }
    $('#notice').hidden = true;
    if (route.view !== 'article') { window.SukChat.open(); return; }
    // 只使用当前阅读版本的索引正文，不从含有评论及草稿的页面提取内容。
    const post = route.post;
    const text = post.text.slice(0,6000).replace(/[\uD800-\uDBFF]$/, '');
    window.SukChat.open({title:post.title, text});
  }
  document.addEventListener('click', e=>{
    if (chatOpen() || (!app.contains(e.target) && !modal.contains(e.target))) return;
    const link = e.target.closest('a[href]');
    if (link) {
      const url = new URL(link.href);
      const path = url.pathname.replace(/\/index\.html$/, '/');
      if (url.origin === site && getPost(path)) {
        e.preventDefault();
        if (path !== route.path) open({view:'article',path});
        else main.scrollTop = 0;
      }
      return;
    }
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const {action,value} = el.dataset;
    switch(action) {
      case 'chat': openChat(); break;
      case 'sync': sync(true); break;
      case 'read': open({view:'article',path:value,post:getPost(value)}); break;
      case 'tab':
        if (value === route.view && !history.length) {
          main.scrollTo({top:0,behavior:'smooth'});
        } else open({view:value},true);
        break;
      case 'save': toggle(value); break;
      case 'filter':
        route.tag = value;
        renderFeed();
        el.scrollIntoView({block:'nearest',inline:'nearest'});
        break;
      case 'back': back(); break;
      case 'history': open({view:'history'}); break;
      case 'search': open({view:'search'}); break;
      case 'query':
        if (route.view==='search') {
          $('#keyword').value = value;
          $('#keyword').dispatchEvent(new Event('input'));
          $('#keyword').blur();
        } else open({view:'search',query:value});
        break;
      case 'share': share(); break;
      case 'discussion':
        if (!$('#body').hasAttribute('aria-busy')) $('#comments').scrollIntoView({block:'start'});
        else route.discussion = true;
        break;
      case 'preferences': preferences(); break;
      case 'mode':
        prefs.mode = value;
        save('prefs',prefs); theme();
        $$('.modes button').forEach(b=>b.setAttribute('aria-pressed',String(b===el)));
        break;
      case 'font':
        prefs.size = Math.min(26, Math.max(15,prefs.size + Number(value)));
        save('prefs',prefs); theme(); $('#size').textContent = prefs.size;
        if (route.view==='me') me();
        progress(); break;
      case 'about': about(); break;
      case 'update':
        showUpdate();
        if (release.status === 'idle' || release.status === 'latest') location.href = 'suk-reader://update/check';
        break;
      case 'retry-update':
        if (release.status === 'error') location.href = 'suk-reader://update/check';
        break;
      case 'install-update':
        if (release.status === 'ready') location.href = 'suk-reader://update/install';
        break;
      case 'clear-history':
        openSheet('清空阅读记录？','<p class="hint">这会移除此设备上的阅读进度和浏览记录，收藏会保留。</p><button data-action="confirm-clear" class="primary danger">清空记录</button>');
        break;
      case 'confirm-clear':
        recents = []; save('recents',recents);
        Object.keys(reading).forEach(k=>delete reading[k]); save('reading',reading);
        closeSheet(); library(true);
        break;
      case 'dismiss': closeSheet(); break;
    }
  });
  document.addEventListener('keydown', e=>{
    if (e.key === 'Escape' && !e.defaultPrevented && !chatOpen()) back();
  });
  document.addEventListener('error', e=>{
    if (e.target.matches?.('img.art') && !e.target.dataset.fallback) {
      e.target.dataset.fallback = '1';
      e.target.src = './img/sky.webp';
    }
  }, true);

  // 下拉时仅跟踪正文顶部的纵向手势，封面横滑仍使用原生滚动。
  const pull = $('#pull');
  let startY, startX, distance = 0;
  main.addEventListener('touchstart', event=>{
    distance = 0;
    if (route.view !== 'home' || chatOpen() || loading || main.scrollTop > 0 || event.touches.length!==1) {
      startY = null; return;
    }
    startY = event.touches[0].clientY;
    startX = event.touches[0].clientX;
  },{passive:true});
  main.addEventListener('touchmove', event=>{
    if (startY===null || startY===undefined) return;
    const dy = event.touches[0].clientY - startY;
    if (main.scrollTop > 0 || dy < -5 || Math.abs(event.touches[0].clientX-startX) > Math.max(15,dy)) {
      startY=null;
      pull.style.height='0px';
      distance=0;
      return;
    }
    distance = Math.min(62,Math.max(0,dy*0.45));
    pull.style.height=distance+'px';
    pull.textContent=distance>36 ? '松开同步' : '下拉同步';
  },{passive:true});
  function finishPull(e) {
    if (e.type === 'touchend' && distance>36 && !chatOpen()) sync(true);
    startY=null;
    distance=0;
    pull.style.height='0px';
  }
  main.addEventListener('touchend', finishPull);
  main.addEventListener('touchcancel', finishPull);

  async function sync(manual=false) {
    if (loading) return;
    if (chatOpen()) { syncPending = true; return; }
    syncPending = false;
    loading = true;
    lastSync = Date.now();
    refreshStatus();
    if (manual) {
      alertUser('正在同步文章…');
      community();
      heartbeat();
    }
    try {
      const next = await SukData.refresh();
      const changed = JSON.stringify(next.posts) !== JSON.stringify(articles);
      articles = next.posts;
      updated = next.updatedAt;
      if (changed && !['article','search'].includes(route.view) && modal.hidden) {
        if (chatOpen()) redrawPending = true;
        else {
          route.scroll = main.scrollTop;
          draw();
        }
      }
      if (manual) alertUser('已同步 ' + articles.length + ' 篇文章');
    } catch {
      if (manual) alertUser('暂时无法同步，已保留离线文章');
    } finally {
      loading = false;
      refreshStatus();
    }
  }
  document.addEventListener('sukchat:close',()=>{
    if (redrawPending) {
      redrawPending = false;
      route.scroll = main.scrollTop;
      draw();
    } else refreshUpdate();
    if (syncPending) sync();
  });
  async function community() {
    try {
      const data = JSON.parse(await getText('/api/community'));
      if (data.ok) {
        counts = data.counts;
        total = data.total;
        refreshStatus();
      }
    } catch {}
  }
  async function heartbeat() {
    clearTimeout(heartbeatTimer);
    if (!visible || document.hidden || beatBusy) return;
    beatBusy = true;
    try {
      const result = JSON.parse(await postText('/api/online',{}));
      online = result.ok ? result.online : null;
    } catch { online = null; }
    finally {
      beatBusy = false;
      refreshStatus();
      if (visible && !document.hidden) heartbeatTimer = setTimeout(heartbeat,45000);
    }
  }
  function visibility(on) {
    if (!on || document.hidden) {
      visible=false;
      clearTimeout(heartbeatTimer);
      remember();
      return;
    }
    if (visible) return;
    visible=true;
    refreshUpdate();
    heartbeat(); community();
    if (Date.now()-lastSync>300000) sync();
  }
  document.addEventListener('visibilitychange',()=>visibility(!document.hidden));
  window.addEventListener('online',()=>{heartbeat(); community(); sync();});
  window.addEventListener('offline',()=>{ online=null; refreshStatus(); });
  window.addEventListener('pagehide',remember);
  window.addEventListener('resize',()=>{
    if ($('.rail')) $('.rail').scrollLeft = (route.slide || 0)*$('.rail').clientWidth;
    if (route.view==='article') progress();
  });
  window.SukApp = {
    back, visibility,
    systemTheme(dark) { systemDark = dark; theme(); },
    update(state) { release = state; refreshUpdate(); }
  };
  async function boot() {
    theme();
    try {
      const data = await SukData.load();
      articles = data.posts;
      updated = data.updatedAt;
    } catch {}
    draw();
    sync();
    community();
    heartbeat();
  }
  boot();
})();
