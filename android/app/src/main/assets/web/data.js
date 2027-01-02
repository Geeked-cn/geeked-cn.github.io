(() => {
  'use strict';

  const site = 'https://www.xhxh.eu.cc';
  const cacheKey = 'suk:reader:v1';
  const builtin = /^(cover\.webp|brand\.webp|sky\.webp|markdown\.svg|page\.webp)$/;
  const fallback = ['./img/cover.webp', './img/sky.webp', './img/page.webp'];
  let snapshot, refreshTask;

  function webUrl(value, base) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      const url = new URL(value, base);
      if (url.protocol === 'https:' && !url.username && !url.password) return url;
    } catch {}
    return null;
  }

  function postPath(value) {
    const url = webUrl(value, site);
    if (!url || url.origin !== site) return '';
    const path = url.pathname.replace(/\/index\.html$/, '/');
    if (/^\/(?:$|\/|admin(?:\/|$)|api(?:\/|$))/i.test(path)) return '';
    return path;
  }

  function imagePath(value, path) {
    const url = webUrl(value, site + path);
    if (!url) return '';
    if (url.origin === site && url.pathname.startsWith('/suk/')) {
      const name = url.pathname.slice(5);
      if (builtin.test(name)) return './img/' + name;
    }
    return url.href;
  }

  // 在未挂载的 template 中解析，避免抓取文章时加载原页面脚本或外部资源。
  function fragment(markup) {
    const container = document.createElement('template');
    container.innerHTML = markup;
    return container.content;
  }

  const allowed = new Set((
    'p div h1 h2 h3 h4 h5 h6 blockquote ol ul li dl dt dd figure figcaption ' +
    'table caption thead tbody tfoot tr th td hr br pre code kbd samp strong em ' +
    'b i del ins s u small sub sup mark abbr a img ruby rt rp details summary'
  ).split(' '));
  const skip = new Set((
    'script style template noscript iframe object embed form input textarea select button ' +
    'link base meta frame frameset title audio video canvas'
  ).split(' '));

  function sanitize(html, path) {
    const source = fragment(html);
    // 输出也使用惰性文档。只重建允许的元素，拒绝原节点上的事件、样式、ID 等属性。
    const out = source.ownerDocument.createElement('div');
    const doc = out.ownerDocument;
    function copy(node, parent, depth) {
      if (node.nodeType === 3) {
        parent.appendChild(doc.createTextNode(node.data));
        return;
      }
      if (depth >= 64 || node.nodeType !== 1 || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
      const tag = node.localName;
      if (skip.has(tag)) return;
      if (tag === 'a' && node.classList.contains('headerlink')) return;
      if (tag === 'figure' && node.classList.contains('highlight')) {
        // Hexo 的代码块用 table 排版，保留代码行而不带行号和布局表格。
        const pre = node.querySelector('td.code pre, pre');
        if (pre) {
          copy(pre, parent, depth + 1);
          return;
        }
      }
      const el = allowed.has(tag) ? doc.createElement(tag) : null;
      if (tag === 'img') {
        const url = webUrl(node.getAttribute('src'), site + path);
        if (!url) return;
        el.setAttribute('src', url.href);
        el.setAttribute('loading', 'lazy');
        el.setAttribute('referrerpolicy', 'no-referrer');
        el.setAttribute('alt', node.getAttribute('alt') || '');
      } else if (tag === 'a') {
        const url = webUrl(node.getAttribute('href'), site + path);
        if (url) {
          el.setAttribute('href', url.href);
          el.setAttribute('rel', 'noopener noreferrer');
        }
      } else if (tag === 'pre') {
        const code = doc.createElement('code');
        node.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
        code.textContent = node.textContent.replace(/\n$/, '');
        el.appendChild(code);
        parent.appendChild(el);
        return;
      } else if (tag === 'ol' && /^-?\d{1,7}$/.test(node.getAttribute('start'))) {
        el.setAttribute('start', node.getAttribute('start'));
      }
      if (el) parent.appendChild(el);
      for (const child of node.childNodes) copy(child, el || parent, depth + 1);
    }
    for (const child of source.childNodes) copy(child, out, 0);
    return out.innerHTML.trim();
  }

  function dateOf(value) {
    // 与站点的 Asia/Shanghai 发布时间一致，不受设备时区影响。
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms + 8 * 3600000).toISOString().slice(0, 10) : '';
  }

  function parseFeed(text) {
    const entries = new Map();
    if (!text || /<!DOCTYPE/i.test(text)) return entries;
    const xml = new DOMParser().parseFromString(text, 'application/xml');
    if (xml.documentElement.localName !== 'feed') return entries;
    for (const entry of xml.querySelectorAll('entry')) {
      const path = postPath(entry.querySelector('link[href]')?.getAttribute('href')) ||
        postPath(entry.querySelector('id')?.textContent);
      if (path) entries.set(path, {
        html: entry.querySelector('content')?.textContent || '',
        date: dateOf(entry.querySelector('published')?.textContent),
      });
    }
    return entries;
  }

  function parseHome(text) {
    const cards = new Map();
    for (const card of fragment(text).querySelectorAll('article.entry')) {
      const path = postPath(card.querySelector('.cover[href]')?.getAttribute('href'));
      if (!path) continue;
      cards.set(path, {
        cover: imagePath(card.querySelector('.cover img')?.getAttribute('src'), path),
        summary: card.querySelector('.summary')?.textContent.trim(),
        date: dateOf(card.querySelector('time')?.getAttribute('datetime')),
      });
    }
    return cards;
  }

  function compact(value) {
    // Hexo 的索引中代码块可能残留十进制或十六进制字符引用。
    return value.replace(/&#(x[0-9a-f]+|\d+);/gi, (raw, digits) => {
      const n = /^x/i.test(digits) ? parseInt(digits.slice(1), 16) : Number(digits);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : raw;
    }).replace(/\s+/g, '');
  }

  function matchingBody(html, post) {
    if (!html) return '';
    const result = sanitize(html, post.path);
    // CDN 分别缓存索引和 Atom。内容不一致时，按索引显示全文，不回退到另一版本的正文。
    return compact(fragment(result).textContent) === compact(post.text) ? result : '';
  }

  function save(next) {
    snapshot = next;
    try { localStorage.setItem(cacheKey, JSON.stringify(next)); } catch {
      // 存储被禁用或已满时仍能在本次会话中阅读，保留上次成功的离线包。
    }
  }

  function validCache(data) {
    return Number.isFinite(data?.updatedAt) && Array.isArray(data?.posts) && data.posts.length > 0 &&
      data.posts.every(post => post && post.path && postPath(post.path) === post.path &&
        typeof post.title === 'string' && typeof post.text === 'string' &&
        typeof post.date === 'string' && typeof post.summary === 'string' &&
        typeof post.cover === 'string' && Array.isArray(post.labels));
  }

  async function load() {
    if (snapshot) return snapshot;
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey));
      if (validCache(cached)) return (snapshot = cached);
    } catch {}
    const response = await fetch('./seed.json');
    if (!response.ok) throw new Error('无法读取内置文章');
    const seed = await response.json();
    if (!validCache(seed)) throw new Error('内置文章格式异常');
    return (snapshot ||= seed);
  }

  const get = path => window.SukTransport.getText(path);
  async function optional(path) {
    try { return await get(path); } catch { return ''; }
  }

  async function sync() {
    const [raw, xml, home] = await Promise.all([
      get('/search-index.json'), optional('/atom.xml'), optional('/'),
    ]);
    const index = JSON.parse(raw);
    if (!Array.isArray(index)) throw new Error('无法读取文章索引');
    const feed = parseFeed(xml);
    const cards = parseHome(home);
    const previous = new Map(snapshot?.posts.map(p => [p.path, p]));
    const unique = new Set();
    const posts = [];
    for (const row of index) {
      const path = postPath(row?.url);
      if (!path || unique.has(path) || typeof row.title !== 'string' || typeof row.text !== 'string') continue;
      unique.add(path);
      const atom = feed.get(path);
      const card = cards.get(path);
      const prev = previous.get(path);
      const old = prev?.text === row.text ? prev : null;
      const date = path.match(/^\/(\d{4})\/(\d{2})\/(\d{2})\//);
      const excerpt = row.text.trim();
      const html = matchingBody(atom?.html, { path, text: row.text }) || old?.html;
      const photo = html && fragment(html).querySelector('img[src]')?.getAttribute('src');
      posts.push({
        path,
        title: row.title,
        date: atom?.date || card?.date || prev?.date || (date ? date.slice(1).join('-') : ''),
        summary: card?.summary || old?.summary || (excerpt.length > 86 ? excerpt.slice(0, 85) + '…' : excerpt),
        text: row.text,
        labels: Array.isArray(row.labels) ? [...new Set(row.labels.filter(x => typeof x === 'string' && x))] : [],
        cover: card?.cover || old?.cover || imagePath(photo, path) || fallback[posts.length % fallback.length],
        comments: row.comments !== false,
        minutes: Math.max(1, Math.ceil(compact(row.text).length / 350)),
        html,
      });
    }
    if (!posts.length) throw new Error('未取得可用文章，保留当前离线内容');
    const next = { posts, updatedAt: Date.now() };
    save(next);
    return next;
  }

  function refresh() {
    if (!refreshTask) refreshTask = sync().finally(() => { refreshTask = null; });
    return refreshTask;
  }

  async function article(post) {
    const path = postPath(post.path);
    if (!path) throw new Error('文章地址无效');
    if (post.html) return sanitize(post.html, path);
    // Atom 只有最近 20 篇。较早文章首次打开时补齐富文本，离线时保留索引中的完整文字。
    try {
      const source = fragment(await get(path)).querySelector('article .prose');
      const html = matchingBody(source?.innerHTML, post);
      if (html) {
        post.html = html;
        if (snapshot?.posts.includes(post)) save(snapshot);
        return html;
      }
    } catch {}
    const paragraph = document.createElement('p');
    paragraph.textContent = post.text;
    return paragraph.outerHTML;
  }

  window.SukData = Object.freeze({ load, refresh, article });
})();
