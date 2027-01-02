(() => {
  'use strict';

  const nicknameKey = 'suk:comment:name';
  const pending = new Map();
  const mounts = new WeakMap();
  const stamp = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  });

  function read(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function save(key, value) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      return true;
    } catch { return false; }
  }

  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = 'sc-' + cls;
    if (text != null) el.textContent = text;
    return el;
  }

  function button(cls, text) {
    const el = node('button', cls, text);
    el.type = 'button';
    return el;
  }

  function parse(raw) {
    const data = JSON.parse(raw);
    if (data?.ok !== true) {
      const error = new Error();
      if (typeof data?.error === 'string') error.notice = data.error;
      throw error;
    }
    return data;
  }

  function mount(container, post) {
    mounts.get(container)?.();
    container.replaceChildren();
    if (!post || post.comments === false) return () => {};

    const path = post.path.replace(/\/index\.html$/, '/');
    let key = path;
    try { key = decodeURIComponent(path); } catch {}
    const draftKey = 'suk:comment:draft:' + key;
    let closed = false;
    let busy = false;
    let loading = false;
    let before = null;
    let retry = null;
    let parent = null;
    let observer;
    const root = node('section', 'root');
    root.setAttribute('aria-label', '文章评论');
    // 模板只包含固定界面。所有访客输入和服务器返回值都通过 textContent 或 value 显示。
    root.innerHTML = '<header class="sc-head">' +
      '<h2>评论 <span class="sc-count" hidden></span></h2>' +
      '<button type="button" class="sc-refresh" aria-label="刷新评论">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4v6h-6M4 20v-6h6M20 10a8 8 0 0 0-14.9-2M4 14a8 8 0 0 0 14.9 2"/></svg>' +
      '</button></header>' +
      '<form class="sc-form" novalidate>' +
      '<div class="sc-target" hidden><span>回复 <bdi></bdi></span><button type="button" class="sc-cancel">取消回复</button></div>' +
      '<label class="sc-identity">昵称<input class="sc-name" type="text" placeholder="怎么称呼你？" maxlength="24" autocomplete="nickname" enterkeyhint="next" required></label>' +
      '<textarea class="sc-text" aria-label="评论内容" placeholder="写下你的想法…" rows="3" maxlength="1000" required></textarea>' +
      '<div class="sc-actions"><span class="sc-meter"></span><button class="sc-submit" type="submit"></button></div>' +
      '</form>' +
      '<p class="sc-feedback" role="status"></p>' +
      '<ol class="sc-list" aria-label="已公开的评论"></ol>' +
      '<p class="sc-status" role="status"></p>' +
      '<button class="sc-more" type="button" hidden>加载更多评论</button>';
    container.append(root);
    const get = cls => root.querySelector('.sc-' + cls);
    const form = get('form'), name = get('name'), text = get('text');
    const submit = get('submit'), feedback = get('feedback'), target = get('target');
    const refresh = get('refresh'), more = get('more'), status = get('status');
    const list = get('list'), count = get('count'), cancel = get('cancel');

    function message(value, state = '') {
      feedback.textContent = value || '审核通过后，昵称和评论将公开显示。';
      feedback.dataset.state = state;
    }

    function updateComposer(saved) {
      target.hidden = !parent;
      target.querySelector('bdi').textContent = parent ? parent.name : '';
      text.placeholder = parent ? '写下你的回复…' : '写下你的想法…';
      get('meter').textContent = text.value.length + ' / 1000' +
        (text.value && saved ? ' · 草稿已保存' : '');
      submit.textContent = busy ? '发送中…' : parent ? '发送回复' : '发表评论';
      name.readOnly = text.readOnly = submit.disabled = cancel.disabled = busy;
      form.setAttribute('aria-busy', String(busy));
    }

    function remember() {
      const value = text.value ? JSON.stringify({ text: text.value, name: name.value, parent }) : '';
      const saved = save(draftKey, value);
      updateComposer(saved);
      message(!saved && value ? '本机无法保存草稿，请先复制内容。' : '');
    }

    name.value = (read(nicknameKey) || '').slice(0, name.maxLength);
    try {
      const draft = JSON.parse(read(draftKey));
      if (typeof draft?.text === 'string') {
        text.value = draft.text.slice(0, text.maxLength);
        if (typeof draft.name === 'string') name.value = draft.name.slice(0, name.maxLength);
        if (Number.isSafeInteger(draft.parent?.id) && typeof draft.parent.name === 'string') {
          parent = { id: draft.parent.id, name: draft.parent.name };
        }
      }
    } catch {}
    updateComposer(true);
    message();
    form.addEventListener('input', remember);
    name.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        text.focus();
      }
    });

    function reply(to) {
      if (busy || closed) return;
      parent = to;
      remember();
      text.focus();
      text.scrollIntoView({ block: 'center' });
    }
    cancel.addEventListener('click', () => reply(null));

    function row(item) {
      const li = node('li', 'item');
      const avatar = node('span', 'avatar', Array.from(item.name)[0]);
      avatar.setAttribute('aria-hidden', 'true');
      const meta = node('div', 'meta');
      const author = node('bdi', 'author', item.name);
      const time = node('time', 'time', stamp.format(item.createdAt));
      time.dateTime = new Date(item.createdAt).toISOString();
      const respond = button('reply', '回复');
      respond.setAttribute('aria-label', '回复 ' + item.name);
      respond.addEventListener('click', () => reply({ id: item.id, name: item.name }));
      meta.append(author, time);
      li.append(avatar, meta, respond);
      if (item.parentId) {
        const quote = node('div', 'quote');
        if (item.parentName) quote.append('回复 ', node('bdi', null, item.parentName));
        else quote.textContent = '原评论已不可见';
        li.append(quote);
      }
      const body = node('p', 'body', item.text);
      body.dir = 'auto';
      li.append(body);
      return li;
    }

    async function load(append = false) {
      if (closed || loading) return;
      observer?.disconnect();
      loading = refresh.disabled = true;
      retry = null;
      more.hidden = true;
      status.textContent = '正在加载评论…';
      const params = new URLSearchParams({ path });
      if (append && before) params.set('before', before);
      try {
        const raw = await window.SukTransport.getText('/api/community?' + params);
        if (closed) return;
        const data = parse(raw);
        const rows = data.comments.map(row);
        if (append) list.append(...rows);
        else list.replaceChildren(...rows);
        count.textContent = data.counts[key] || 0;
        count.hidden = false;
        before = data.nextCursor;
        status.textContent = list.childElementCount ? '' : '还没有评论，来聊两句吧。';
        more.textContent = '加载更多评论';
        more.hidden = !before;
      } catch (err) {
        if (closed) return;
        retry = append;
        status.textContent = err?.notice || '暂时无法读取评论，可以先写草稿。';
        more.textContent = '重新加载';
        more.hidden = false;
      } finally {
        if (!closed) loading = refresh.disabled = false;
      }
    }

    async function track(request) {
      busy = true;
      updateComposer(!!read(draftKey));
      try {
        const result = await request;
        if (closed) return;
        save(nicknameKey, name.value.trim());
        save(draftKey, '');
        text.value = '';
        parent = null;
        text.blur();
        message(result.pending ? '已提交，审核通过后就能看到。' : '评论已发表。', 'success');
        if (!result.pending) load();
      } catch (err) {
        if (!closed) message(err?.notice || '未收到发送确认，内容已保留。请稍后再试。', 'error');
      } finally {
        if (!closed) {
          // 若发出后退出，保留这次提交的结果，回到文章时再处理对应草稿。
          pending.delete(key);
          busy = false;
          updateComposer(!!read(draftKey));
        }
      }
    }

    form.addEventListener('submit', event => {
      event.preventDefault();
      if (busy || closed || pending.has(key)) return;
      const body = {
        path, title: post.title, name: name.value.trim(), text: text.value.trim(),
        parentId: parent?.id ?? null
      };
      if (!body.name || !body.text) {
        message(!body.name ? '请先填写昵称。' : '请先写下评论。', 'error');
        (!body.name ? name : text).focus();
        return;
      }
      remember();
      const request = Promise.resolve()
        .then(() => window.SukTransport.postText('/api/comments', body))
        .then(parse);
      pending.set(key, request);
      track(request);
    });

    // 快速退出再进入同一篇文章时，等待正在提交的这条评论，避免重复发送。
    if (pending.has(key)) track(pending.get(key));
    const reconnect = () => { if (retry !== null) load(retry); };
    window.addEventListener('online', reconnect);
    refresh.addEventListener('click', () => load());
    more.addEventListener('click', () => load(retry ?? true));
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) load();
      }, { rootMargin: '240px' });
      observer.observe(root);
    } else load();

    function cleanup() {
      if (closed) return;
      closed = true;
      observer?.disconnect();
      window.removeEventListener('online', reconnect);
      root.remove();
      mounts.delete(container);
    }
    mounts.set(container, cleanup);
    return cleanup;
  }

  window.SukComments = { mount };
})();
