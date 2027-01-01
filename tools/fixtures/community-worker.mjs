// 在 workerd 中保留与生产环境相同的 Request 构造和参数校验。只替换 GitHub Pages 的响应。
import { env } from 'cloudflare:workers';
import worker from '../../worker.js';
export { AdminAuth, PageStats } from '../../worker-entry.js';

export default {
  fetch(request, bindings, ctx) {
    // 不读取开发机 .dev.vars 的密码和签名密钥。
    return worker.fetch(request, {
      ...bindings, ADMIN_PASSWORD: bindings.TEST_PASSWORD, JWT_SECRET: bindings.TEST_SIGNING_KEY,
    }, ctx);
  },
};

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.url !== 'https://geeked-cn.github.io/search-index.json' ||
      request.method !== 'GET' || request.redirect !== 'manual' ||
      request.headers.has('cookie') || request.headers.has('authorization')) {
    throw new Error('意外的文章索引请求');
  }
  return Response.json(env.POST_INDEX);
};
