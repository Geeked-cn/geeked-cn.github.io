/* global hexo */
'use strict';

const { readFile } = require('node:fs/promises');
const { basename, join } = require('node:path');
const { stripHTML, unescapeHTML, escapeHTML, url_for: urlFor } = require('hexo-util');

// 网站和 Android 共用聊天组件，hexo server 每次请求时读取最新文件。
hexo.extend.generator.register('suk-chat', function () {
  const web = join(this.base_dir, 'android/app/src/main/assets/web');
  return ['js/ai-chat.js', 'css/ai-chat.css', 'suk/ai-face.svg'].map(path => ({
    path, data: () => readFile(join(web, basename(path)))
  }));
});

function plain(html) {
  return unescapeHTML(stripHTML(String(html || '').replace(/<\/(?:p|li|div|h[1-6])>/gi, ' ')))
    .replace(/\s+/g, ' ').trim();
}

function textOf(post) {
  return plain(post.content);
}

// 只为已发布的文章生成搜索数据。按需加载，正文不嵌入每个页面。
hexo.extend.generator.register('suk-search', function (locals) {
  const index = locals.posts.sort('-date').toArray().map(post => ({
    title: post.title,
    url: urlFor.call(this, post.path),
    comments: post.comments !== false,
    text: textOf(post),
    labels: [...post.tags.toArray(), ...post.categories.toArray()].map(t => t.name)
  }));
  return { path: 'search-index.json', data: JSON.stringify(index) };
});

// GitHub Pages 不读取 _redirects，旧的年、月归档保留静态跳转页。
hexo.extend.generator.register('suk-legacy-archives', function () {
  const aliases = { '202612': '2026', '202612/03': '2026/12' };
  return Object.entries(aliases).map(([from, to]) => {
    const path = this.config.archive_dir + '/';
    const target = urlFor.call(this, path + to + '/');
    return {
      path: path + from + '/index.html',
      data: '<!doctype html><html lang="zh-CN"><meta charset="utf-8">' +
        '<title>文章归档</title><meta http-equiv="refresh" content="0;url=' + target + '">' +
        '<link rel="canonical" href="' + target + '"><a href="' + target + '">打开文章归档</a></html>'
    };
  });
});

hexo.extend.helper.register('icon', function (name) {
  const sprite = urlFor.call(this, '/suk/icons.svg');
  return '<svg class="icon" aria-hidden="true" focusable="false"><use href="' +
    escapeHTML(sprite + '#' + name).replace(/&#x2F;/g, '/') + '"></use></svg>';
});

// 索引在一次构建中复用，hexo server 下修改内容后重新计算。
let cache;
hexo.extend.filter.register('before_generate', () => { cache = null; });

// 在 Hexo 生成索引、归档和 Atom 前统一时间，原文件和已有文章地址不变。
hexo.extend.filter.register('before_post_render', function (post) {
  const options = this.theme.config.posts?.[post.slug];
  if (!options || !post.source?.startsWith('_posts/')) return post;
  if (options.pinned) post.sticky = post.sticky || 1;
  if (post.date.year() > 9999 && options.published) {
    post.__permalink = post.path;
    post.date = new Date(options.published);
  }
  return post;
});

hexo.extend.helper.register('blog_data', function () {
  if (cache) return cache;
  const { theme } = this;
  const entries = new Map();
  const all = this.site.posts.sort('-date').toArray();
  let words = 0;
  for (const [index, post] of all.entries()) {
    const text = textOf(post);
    const options = theme.posts?.[post.slug] || {};
    const excerpt = plain(post.description || post.excerpt || options.description) || text;
    const count = text.replace(/\s/g, '').length;
    const image = (post.content || '').match(/<img\b[^>]*?\bsrc=["']([^"']+)["']/i);
    const fallback = options.cover || theme.covers[index % theme.covers.length];
    const cover = post.cover || post.thumbnail || (image && unescapeHTML(image[1])) || fallback;
    entries.set(post.path, {
      date: post.date, count, cover, fallback,
      minutes: Math.max(1, Math.ceil(count / 350)),
      excerpt: excerpt.length > 95 ? excerpt.slice(0, 94) + '…' : excerpt
    });
    words += count;
  }
  const meta = post => entries.get(post.path);
  cache = { all, latest: all, meta, words };
  return cache;
});
