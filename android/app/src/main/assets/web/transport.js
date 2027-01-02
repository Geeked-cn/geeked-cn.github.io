(() => {
  'use strict';
  const site = 'https://www.xhxh.eu.cc';
  const reader = /\bSukReader\//.test(navigator.userAgent);
  async function request(path, body) {
    const url = new URL(path, site);
    if (url.origin !== site || !path.startsWith('/') || path.startsWith('//') ||
        (body && !['/api/online', '/api/comments'].includes(url.pathname)) ||
        (!body && /^\/(admin(?:\/|$)|api\/(?!community$))/.test(url.pathname))) {
      throw new Error('地址无效');
    }
    const local = url.pathname + url.search;
    if (url.pathname.startsWith('/api/')) return fetchText(local, body);
    try { return await fetchText(local); }
    catch (err) {
      // 静态站还有 GitHub Pages 源站。评论、昵称和匿名 Cookie 不发送到备用站。
      if (!reader || body) throw err;
      return fetchText('https://geeked-cn.github.io' + url.pathname, undefined, true);
    }
  }
  async function fetchText(path, body, mirror=false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), body ? 15000 : 10000);
    try {
      const options = {
        method: body ? 'POST' : 'GET', credentials: mirror ? 'omit' : 'same-origin',
        signal: controller.signal, cache: mirror ? 'default' : 'no-store', redirect: 'error'
      };
      if (body) {
        options.headers = { 'Content-Type': 'application/json' };
        options.body = JSON.stringify(body);
      }
      const response = await fetch(path, options);
      if (!response.ok && !path.startsWith('/api/')) throw new Error('读取失败');
      return await response.text();
    } finally { clearTimeout(timer); }
  }
  window.SukTransport = {
    getText: path => request(path),
    postText: (path, body) => request(path, body),
    site, reader
  };
})();
