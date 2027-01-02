// 从 Hexo 本地生产构建生成 APK 的离线种子，不向网站发起请求。
// 在仓库根目录运行 npm run build，再运行 node android/tools/make-seed.mjs。
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const assets = new URL('../app/src/main/assets/web/', import.meta.url);
const build = fileURLToPath(new URL('../../public/', import.meta.url));
const app = new JSDOM('<!doctype html>', { url: 'https://app.test/', runScripts: 'outside-only' });
const { window } = app;

try {
  // 复用 Android 数据层，避免生成器与设备对日期、相对路径或代码块的处理不一致。
  window.SukTransport = {
    async getText(url) {
      const route = decodeURIComponent(url) + (url.endsWith('/') ? 'index.html' : '');
      const target = path.resolve(build, '.' + route);
      if (!target.startsWith(build) || !url.startsWith('/')) throw new Error('文章路径越界');
      return readFile(target, 'utf8');
    }
  };
  window.eval(await readFile(new URL('data.js', assets), 'utf8'));
  const { posts } = await window.SukData.refresh();
  const index = JSON.parse(await window.SukTransport.getText('/search-index.json'));
  if (posts.length !== index.length) throw new Error('应用文章数量与站点索引不一致');
  for (const post of posts) {
    post.html = await window.SukData.article(post);
    if (!post.html || !post.date) throw new Error('离线内容不完整 ' + post.path);
    console.log(post.date, post.title, post.cover);
  }
  await writeFile(new URL('seed.json', assets), JSON.stringify({ posts, updatedAt: 0 }, null, 2) + '\n');
  console.log('已生成离线文章', posts.length, '篇');
} finally { window.close(); }
