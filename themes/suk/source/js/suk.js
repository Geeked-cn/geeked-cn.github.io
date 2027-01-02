(() => {
  'use strict';
  const $ = (selector, parent = document) => parent.querySelector(selector);
  const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
  const root = document.documentElement;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const day = 86400000;
  const store = {
    get(key) {
      try { return localStorage.getItem('suk:' + key); } catch { return null; }
    },
    put(key, value) {
      try { localStorage.setItem('suk:' + key, value); return true; } catch { return false; }
    }
  };
  let toastTimer;
  function flash(text) {
    const el = $('#toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  for (const image of $$('img[data-fallback]')) {
    const recover = () => {
      if (image.getAttribute('src') !== image.dataset.fallback) image.src = image.dataset.fallback;
    };
    image.addEventListener('error', recover, { once: true });
    if (image.complete && !image.naturalWidth) recover();
  }

  // 取设备日期和本次导航计时。
  const now = new Date();
  $('#weekday').textContent = '周' + '日一二三四五六'[now.getDay()];
  $('#today').textContent = (now.getMonth() + 1) + '/' + now.getDate();
  if (now.getHours() < 6 || now.getHours() >= 19) {
    const use = $('#day-icon use');
    use.setAttribute('href', use.getAttribute('href').replace('#sun', '#moon'));
  }
  const since = Date.parse($('#stat-since').dataset.value + 'T00:00:00+08:00');
  $('#stat-since').textContent = Math.max(0, Math.floor((now - since) / day)) + ' 天';
  const updated = $('#stat-updated');
  const days = Math.floor((now.getTime() + 8 * 3600000) / day) -
    Math.floor((Date.parse(updated.dataset.value) + 8 * 3600000) / day);
  updated.title = updated.textContent;
  if (days >= 0 && days < 30) updated.textContent = days ? days + ' 天前' : '今天';
  if (days >= 30) updated.textContent = Math.floor(days / 30) + ' 个月前';
  const timing = performance.getEntriesByType('navigation')[0];
  if (timing?.responseStart) {
    $('#stat-speed').textContent = Math.max(1, Math.round(timing.responseStart - timing.requestStart)) + ' ms';
  } else {
    $('#stat-speed').parentElement.hidden = true;
  }

  const typing = $('#typing');
  if (typing && !reduceMotion.matches) {
    const lines = JSON.parse(typing.dataset.lines);
    let index = 0, count = lines[0].length, deleting = true;
    function tick() {
      if (document.hidden) return setTimeout(tick, 1000);
      if (reduceMotion.matches) {
        typing.textContent = lines[index];
        return;
      }
      count += deleting ? -1 : 1;
      typing.textContent = lines[index].slice(0, count);
      let wait = deleting ? 55 : 135;
      if (!count) {
        index = (index + 1) % lines.length;
        deleting = false;
        wait = 320;
      } else if (count === lines[index].length) {
        deleting = true;
        wait = 5200;
      }
      setTimeout(tick, wait);
    }
    setTimeout(tick, 5400);
  }

  const toggle = $('#nav-toggle');
  const mobile = matchMedia('(max-width:767px)');
  function menu(open) {
    document.body.classList.toggle('nav-open', open);
    toggle.setAttribute('aria-expanded', open);
    toggle.setAttribute('aria-label', open ? '关闭导航' : '打开导航');
    $('#nav-shade').hidden = !open;
  }
  toggle.onclick = () => menu(!document.body.classList.contains('nav-open'));
  $('#nav-shade').onclick = () => menu(false);
  $('#navigation').addEventListener('click', event => {
    if (event.target.closest('a,button')) menu(false);
  });
  mobile.addEventListener('change', () => menu(false));
  function closeMenus(except) {
    for (const panel of $$('.bar-main details[open]')) {
      if (!panel.contains(except)) panel.open = false;
    }
  }

  const settings = $('#settings');
  const gear = $('#settings-toggle');
  function openSettings(open) {
    gear.setAttribute('aria-expanded', open);
    settings.hidden = !open;
  }
  gear.onclick = () => openSettings(settings.hidden);
  function appearance(mode, size) {
    const name = ['dark', 'light'].includes(mode) ? mode : 'auto';
    root.dataset.mode = name;
    const px = Math.max(12, Math.min(24, Number(size) || 14));
    root.style.setProperty('--reading', px + 'px');
    $('#font-value').value = px;
    for (const button of $$('[data-mode-choice]')) {
      button.setAttribute('aria-pressed', button.dataset.modeChoice === name);
    }
  }
  appearance(store.get('mode'), store.get('size'));
  settings.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    const reset = button.id === 'reset';
    appearance(reset ? 'auto' : button.dataset.modeChoice || root.dataset.mode,
      reset ? 14 : Number($('#font-value').value) + Number(button.dataset.font || 0));
    store.put('mode', root.dataset.mode);
    store.put('size', $('#font-value').value);
  };

  function scrolled() {
    const height = root.scrollHeight - innerHeight;
    const ratio = height > 0 ? Math.max(0, Math.min(1, scrollY / height)) : 0;
    $('#progress').style.transform = 'scaleX(' + ratio + ')';
    $('#mascot').hidden = $('#up').hidden = scrollY < 240;
  }
  window.addEventListener('scroll', scrolled, { passive: true });
  window.addEventListener('resize', scrolled);
  window.addEventListener('pageshow', scrolled);
  if (!reduceMotion.matches) {
    const fps = $('#fps');
    let last = performance.now(), frames = 0;
    function measure(time) {
      frames++;
      if (time - last >= 1000) {
        fps.textContent = Math.round(frames * 1000 / (time - last)) + 'FPS';
        frames = 0;
        last = time;
      }
      if (!reduceMotion.matches) requestAnimationFrame(measure);
    }
    requestAnimationFrame(measure);
  }
  $('#mascot').onclick = $('#up').onclick = () => {
    scrollTo({ top: 0, behavior: reduceMotion.matches ? 'instant' : 'smooth' });
  };

  const saved = new Set();
  try {
    const urls = JSON.parse(store.get('saved'));
    if (Array.isArray(urls)) urls.forEach(url => saved.add(url));
  } catch {}
  const here = location.pathname.replace(/index\.html$/, '');
  function savedStatus() {
    const active = saved.has(here);
    for (const button of $$('[data-action="save"]')) {
      button.setAttribute('aria-pressed', active);
      button.title = active ? '取消收藏' : '收藏文章';
      button.setAttribute('aria-label', button.title);
      if (!button.querySelector('svg')) button.textContent = active ? '已收藏' : '收藏文章';
    }
  }
  savedStatus();

  const dialog = $('#lookup');
  const input = $('#keyword');
  const hits = $('#hits');
  let loading;
  function articles() {
    if (!loading) {
      loading = fetch(dialog.dataset.index).then(response => {
        if (!response.ok) throw new Error('index');
        return response.json();
      }).catch(error => { loading = null; throw error; });
    }
    return loading;
  }
  function highlight(parent, text, term) {
    const position = term ? text.toLowerCase().indexOf(term) : -1;
    if (position < 0) {
      parent.textContent = text;
      return;
    }
    const mark = document.createElement('mark');
    mark.textContent = text.slice(position, position + term.length);
    parent.append(text.slice(0, position), mark, text.slice(position + term.length));
  }
  function showResults(items) {
    const favorites = input.hidden;
    const term = favorites ? '' : input.value.trim().toLowerCase();
    hits.replaceChildren();
    for (const post of items) {
      if (favorites && !saved.has(post.url)) continue;
      const match = post.text.toLowerCase().indexOf(term);
      if (match < 0 && ![post.title, ...post.labels].join(' ').toLowerCase().includes(term)) continue;
      const result = document.createElement('a');
      result.href = post.url;
      highlight(result, post.title, term);
      const excerpt = document.createElement('small');
      const start = Math.max(0, match - 16);
      highlight(excerpt, (start ? '…' : '') + post.text.slice(start, start + 68) +
        (post.text.length > start + 68 ? '…' : ''), term);
      result.append(excerpt);
      hits.append(result);
    }
    if (!hits.childElementCount) hits.textContent = favorites ? '暂无收藏。可在文章页收藏到本设备。' : '没有匹配的文章';
  }
  async function showLookup(favorites) {
    menu(false);
    closeMenus();
    $('#lookup-title').textContent = favorites ? '我的收藏' : '搜索文章';
    input.hidden = favorites;
    input.value = '';
    hits.textContent = '加载中…';
    if (!dialog.open) dialog.showModal();
    if (!favorites) input.focus();
    try {
      const index = await articles();
      input.oninput = () => showResults(index);
      showResults(index);
    } catch {
      hits.textContent = '文章索引加载失败，请稍后重试。';
    }
  }
  $$('.open-search').forEach(el => el.onclick = () => showLookup(false));
  dialog.onclick = event => {
    if (event.target === dialog && !dialog.matches(':hover')) dialog.close();
    if (event.target.closest('a')) dialog.close();
  };
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) $('#hits a')?.click();
  };

  function openChat(title) {
    if (!window.SukChat) return flash('小桃暂时无法加载，请刷新页面后重试。');
    const prose = title !== undefined && $('#main article .prose')?.cloneNode(true);
    if (!prose) return window.SukChat.open();
    for (const el of $$('form,input,textarea,select,button,script,style,noscript,[hidden],#comments', prose)) el.remove();
    for (const br of $$('br', prose)) br.replaceWith('\n');
    window.SukChat.open({ title, text: prose.textContent.trim() });
  }
  document.addEventListener('sukchat:open', () => {
    menu(false);
    if (dialog.open) dialog.close();
  });

  const list = $('#recommend');
  const picks = [...list.children];
  let selected = 'pick';
  async function recommendations(tab) {
    selected = tab;
    for (const button of $$('[data-list]')) button.setAttribute('aria-pressed', tab === button.dataset.list);
    list.hidden = tab === 'recent';
    $('#recent-comments').hidden = tab !== 'recent';
    if (tab === 'recent') return;
    if (tab === 'pick') return list.replaceChildren(...picks);
    try {
      const items = await articles();
      if (selected !== tab) return;
      const pool = items.slice();
      const links = [];
      for (const row of picks) {
        if (!pool.length) break;
        const index = Math.floor(Math.random() * pool.length);
        const post = pool.splice(index, 1)[0];
        const a = row.cloneNode(true);
        a.href = post.url;
        a.title = $('strong', a).textContent = post.title;
        $('small', a).lastChild.textContent = post.text.replace(/\s/g, '').length + ' 字';
        links.push(a);
      }
      list.replaceChildren(...links);
      if (!links.length) list.textContent = '暂时没有文章';
    } catch {
      if (selected === tab) list.textContent = '文章加载失败，请点击重试。';
    }
  }
  for (const button of $$('[data-list]')) button.onclick = () => recommendations(button.dataset.list);

  async function share(native) {
    const url = $('link[rel="canonical"]').href;
    try {
      if (native && navigator.share) return await navigator.share({ title: document.title, url });
      await navigator.clipboard.writeText(url);
      flash('已复制链接');
    } catch (e) {
      if (e.name !== 'AbortError') window.prompt('复制文章链接', url);
    }
  }
  function focusReading(active) {
    document.body.classList.toggle('reading', active);
    const button = $('[data-action="focus"]');
    if (button) {
      button.setAttribute('aria-pressed', active);
      button.title = active ? '退出专注阅读' : '专注阅读';
    }
  }
  document.addEventListener('click', event => {
    closeMenus(event.target);
    if (!event.target.closest('.tools')) openSettings(false);
    const button = event.target.closest('[data-action]');
    if (!button) return;
    switch (button.dataset.action) {
      case 'chat':
        openChat(button.dataset.postTitle);
        break;
      case 'focus':
        focusReading(!document.body.classList.contains('reading'));
        break;
      case 'settings':
        openSettings(true);
        break;
      case 'share':
      case 'copy':
        share(button.dataset.action === 'share');
        break;
      case 'saved':
        showLookup(true);
        break;
      case 'save': {
        if (saved.has(here)) saved.delete(here);
        else saved.add(here);
        const success = store.put('saved', JSON.stringify([...saved]));
        savedStatus();
        flash(success ? (saved.has(here) ? '已收藏到本设备' : '已取消收藏') : '浏览器已禁用存储，仅本页有效');
        break;
      }
    }
  });
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (!window.SukChat?.isOpen()) showLookup(false);
    }
    if (event.key !== 'Escape' || dialog.open || window.SukChat?.isOpen()) return;
    if (!settings.hidden) openSettings(false);
    else if (document.body.classList.contains('nav-open')) {
      menu(false);
      toggle.focus();
    } else if ($('.bar-main details[open]')) closeMenus();
    else focusReading(false);
  });
})();
