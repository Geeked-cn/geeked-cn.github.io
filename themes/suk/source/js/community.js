(() => {
  'use strict';

  const $ = selector => document.querySelector(selector);
  const comments = $('.comments[data-title]');
  const recent = $('#recent-comments');
  const online = $('#stat-online');
  const form = $('#comment-form');
  const list = $('#comment-list');
  const more = $('#comment-more');
  const status = $('#comment-status');
  // 请求路径交给 Worker 解码一次，保留文件名中的百分号。
  const postPath = comments ? location.pathname.replace(/\/index\.html$/, '/') : '';
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  });
  let cursor = null;
  let loading = false;
  let parentId = null;

  function articlePath(path) {
    const clean = path.replace(/\/index\.html$/, '/');
    try { return decodeURIComponent(clean); } catch { return clean; }
  }

  function element(tag, value, className) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value != null) el.textContent = value;
    return el;
  }

  async function request(url, body) {
    const options = { cache: 'no-store', signal: AbortSignal.timeout?.(15000) };
    if (body) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    const response = await fetch(url, options);
    const data = await response.json();
    if (!response.ok || !data.ok) {
      const error = new Error();
      if (typeof data.error === 'string') error.notice = data.error;
      throw error;
    }
    return data;
  }

  // 静态预览没有 Worker。只有首次成功读取社区数据后才开始定时请求。
  let available = false;
  let active = true;
  let sending = false;
  let timer;
  online.title = '最近 100 秒内活跃的访客，同一浏览器只计一次';
  async function heartbeat() {
    clearTimeout(timer);
    if (!available || !active || document.hidden || sending) return;
    sending = true;
    try {
      // 同一浏览器首次同时打开多个页面时，等首个响应设置匿名 Cookie 再发下一次。
      const send = () => request('/api/online', {});
      const data = await (navigator.locks ? navigator.locks.request('suk-online', send) : send());
      online.textContent = data.online;
      online.toggleAttribute('data-active', data.online > 0);
    } catch {
      online.textContent = '—';
      online.removeAttribute('data-active');
    } finally {
      sending = false;
      if (active && !document.hidden) timer = setTimeout(heartbeat, 45000);
    }
  }
  document.addEventListener('visibilitychange', heartbeat);
  window.addEventListener('pagehide', () => {
    active = false;
    clearTimeout(timer);
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    active = true;
    heartbeat();
  });

  function avatar(name) {
    const icon = element('span', Array.from(name)[0], 'comment-avatar');
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }

  function renderRecent(items) {
    recent.replaceChildren();
    for (const item of items) {
      // 只将文章路径写入本域 URL，访客昵称、标题和评论均作为纯文本。
      const url = new URL(location.origin);
      url.pathname = item.path.split('/').map(encodeURIComponent).join('/');
      url.hash = 'comment-' + item.id;
      const link = element('a');
      link.href = url.href;
      link.title = item.name + ' 在《' + item.title + '》中的评论';
      const info = element('span');
      info.append(element('strong', item.name), element('small', item.text));
      link.append(avatar(item.name), info);
      recent.append(link);
    }
    if (!recent.childElementCount) recent.textContent = '还没有公开的评论';
  }

  function renderCounts(data) {
    $('#stat-comments').textContent = data.total;
    for (const badge of document.querySelectorAll('[data-comments]')) {
      const count = data.counts[articlePath(badge.closest('a').pathname)] || 0;
      badge.textContent = count ? count + ' 条评论' : '暂无评论';
    }
    if (comments) {
      $('#comment-count').textContent = data.counts[articlePath(postPath)] || 0;
      $('#comment-count').hidden = false;
    }
  }

  function replyTo(item) {
    parentId = item?.id ?? null;
    $('.reply-to').hidden = !item;
    $('#reply-name').textContent = item?.name || '';
    $('#comment-form [type=submit] span').textContent = item ? '发表回复' : '发表评论';
  }

  function commentRow(item) {
    const row = element('li');
    row.id = 'comment-' + item.id;
    const content = element('div');
    const line = element('div', null, 'comment-author');
    const author = element('bdi', item.name);
    const time = element('time', dateFormat.format(item.createdAt));
    time.dateTime = new Date(item.createdAt).toISOString();
    const reply = element('button', '回复');
    reply.type = 'button';
    reply.setAttribute('aria-label', '回复 ' + item.name);
    reply.onclick = () => {
      if (form.getAttribute('aria-busy') === 'true') return;
      $('#comment-feedback').textContent = '';
      replyTo(item);
      form.scrollIntoView({ block: 'center' });
      $('#comment-text').focus({ preventScroll: true });
    };
    line.append(author, time, reply);
    content.append(line);
    if (item.parentId) {
      const target = element('div', null, 'comment-parent');
      if (item.parentName) target.append('回复 ', element('bdi', item.parentName));
      else target.textContent = '原评论已不可见';
      content.append(target);
    }
    const body = element('p', item.text);
    body.dir = 'auto';
    content.append(body);
    row.append(avatar(item.name), content);
    return row;
  }

  async function load() {
    if (loading) return;
    loading = true;
    const params = new URLSearchParams();
    if (postPath) params.set('path', postPath);
    if (cursor) params.set('before', cursor);
    if (comments) {
      more.hidden = true;
      status.textContent = '正在加载评论…';
    }
    try {
      const data = await request('/api/community' + (postPath ? '?' + params : ''));
      renderCounts(data);
      renderRecent(data.recent);
      if (!available) {
        online.textContent = data.online;
        available = true;
        heartbeat();
      }
      if (!comments) return;
      form.hidden = false;
      if (!cursor) list.replaceChildren();
      list.append(...data.comments.map(commentRow));
      status.textContent = list.childElementCount ? '' : '还没有评论，欢迎留下第一条。';
      const anchor = location.hash.slice(1);
      if (!cursor && (anchor === 'comments' || /^comment-\d+$/.test(anchor))) {
        // 评论是异步插入的，浏览器的首次锚点定位可能早于列表加载。
        const target = document.getElementById(anchor) || comments;
        if (target !== comments) target.classList.add('linked-comment');
        target.scrollIntoView();
      }
      cursor = data.nextCursor;
      more.hidden = !cursor;
      more.textContent = '加载更多评论';
    } catch (error) {
      if (!available) {
        const retry = element('button', '重新加载');
        retry.type = 'button';
        retry.onclick = load;
        recent.replaceChildren('暂时无法查看评论。', retry);
      }
      if (comments) {
        status.textContent = error.notice || '暂时无法加载评论，请稍后重试。';
        more.textContent = '重新加载';
        more.hidden = false;
      }
    } finally {
      loading = false;
    }
  }

  if (comments) {
    // 小屏上悬浮工具会挡住表单右侧的计数和回复按钮。
    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(([entry]) => {
        document.body.classList.toggle('viewing-comments', entry.isIntersecting);
      });
      observer.observe(comments);
    }
    const name = $('#comment-name');
    const text = $('#comment-text');
    const feedback = $('#comment-feedback');
    const submit = $('#comment-form [type=submit]');
    const cancel = $('#cancel-reply');
    more.onclick = load;
    cancel.onclick = () => {
      replyTo(null);
      text.focus();
    };
    text.oninput = () => {
      $('#comment-length').textContent = text.value.length + ' / ' + text.maxLength;
      feedback.textContent = '';
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      feedback.className = 'error';
      if (!name.value.trim() || !text.value.trim()) {
        feedback.textContent = '请填写昵称和评论内容。';
        (!name.value.trim() ? name : text).focus();
        return;
      }
      feedback.textContent = '';
      submit.disabled = cancel.disabled = name.readOnly = text.readOnly = true;
      form.setAttribute('aria-busy', 'true');
      submit.querySelector('span').textContent = '提交中…';
      try {
        const result = await request('/api/comments', {
          path: postPath, title: comments.dataset.title, parentId,
          name: name.value.trim(), text: text.value.trim()
        });
        text.value = '';
        text.oninput();
        replyTo(null);
        feedback.className = 'success';
        feedback.textContent = result.pending ? '评论已提交，审核通过后会显示在这里。' : '评论已发表。';
      } catch (error) {
        feedback.textContent = error.notice || '未收到提交确认，已保留评论内容。请稍后再试。';
      } finally {
        form.setAttribute('aria-busy', 'false');
        submit.disabled = cancel.disabled = name.readOnly = text.readOnly = false;
        submit.querySelector('span').textContent = parentId ? '发表回复' : '发表评论';
      }
    };
  }
  load();
})();
