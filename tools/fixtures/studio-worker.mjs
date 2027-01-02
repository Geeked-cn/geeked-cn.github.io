// 仅供 Wrangler 本地测试使用。这里没有网络转发分支。
import { env } from 'cloudflare:workers';
import worker from '../../worker.js';
export { AdminAuth, PageStats } from '../../worker-entry.js';

const oauthUrl = 'https://github.com/login/oauth/access_token';
const userUrl = 'https://api.github.com/user';
const repoRoot = '/repos/Geeked-cn/geeked-cn.github.io/contents/';
const contents = repoRoot + 'source/_posts';
const uploads = repoRoot + 'source/img/uploads/';
const imageWrites = [];
const files = new Map();
const challenges = new Set();
let revision = 0;

function error(status, message) {
  return Response.json({ message }, { status });
}

export default {
  async fetch(request, bindings, ctx) {
    // 仅在本地 fixture 里查看实际提交的图片，防止接口只返回 URL 却没有写入仓库。
    if (request.method === 'GET' && new URL(request.url).pathname === '/api/__fixture/uploads') {
      return Response.json({ ok: true, uploads: imageWrites });
    }
    // 只传本地对象和测试专用配置，开发机的凭据不会进入被测代码。
    const response = await worker.fetch(request, {
      AUTH_STATE: bindings.AUTH_STATE,
      SITE_STATS: bindings.SITE_STATS,
      QR_LIMITER: bindings.QR_LIMITER,
      STUDIO_LIMITER: bindings.STUDIO_LIMITER,
      ADMIN_PASSWORD: bindings.TEST_PASSWORD,
      JWT_SECRET: bindings.TEST_SIGNING_KEY,
      STUDIO_GITHUB_CLIENT_ID: bindings.TEST_APP_ID,
      STUDIO_GITHUB_CLIENT_SECRET: bindings.TEST_APP_SECRET,
      GITHUB_TOKEN: bindings.TEST_REPO_TOKEN,
    }, ctx);

    // 模拟授权服务对 PKCE 的校验，重定向地址交给测试代码，不实际访问。
    if (new URL(request.url).pathname === '/api/studio/start' && response.status === 302) {
      const redirect = new URL(response.headers.get('location'));
      challenges.add(redirect.searchParams.get('code_challenge'));
    }
    return response;
  },
};

async function exchange(request) {
  const text = await request.text();
  const fields = text.trimStart().startsWith('{')
    ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text));
  if (fields.client_id !== env.TEST_APP_ID || fields.client_secret !== env.TEST_APP_SECRET) {
    return error(401, 'Invalid client');
  }
  const input = new TextEncoder().encode(fields.code_verifier || '');
  const digest = await crypto.subtle.digest('SHA-256', input);
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (!challenges.delete(challenge)) return error(400, 'Invalid PKCE verifier');
  if (!['mockgithubcode', 'mockotheraccount'].includes(fields.code)) {
    return Response.json({ error: 'bad_verification_code' });
  }
  const access = fields.code === 'mockgithubcode' ? 'fixture-owner' : 'fixture-other';
  return Response.json({ access_token: access, token_type: 'bearer', scope: '' });
}

async function repository(request, path) {
  if (request.headers.get('authorization') !== 'Bearer ' + env.TEST_REPO_TOKEN) {
    return error(401, 'Repository credential required');
  }
  if (path.startsWith(uploads)) {
    if (request.method !== 'PUT') return error(405, 'Expected image PUT');
    const name = path.slice(uploads.length);
    if (!/^\d{14}-[\w-]+\.jpg$/.test(name)) return error(404, 'Unexpected image path');
    const body = await request.json();
    if (body.branch !== 'main' || !body.message || body.sha || !body.content) {
      return error(422, 'Invalid image commit');
    }
    const entry = { path: path.slice(repoRoot.length), content: body.content, branch: body.branch };
    imageWrites.push(entry);
    return Response.json({ content: { name, path: entry.path } }, { status: 201 });
  }
  if (path === contents && request.method === 'GET') {
    return Response.json([...files.values()].map(({ content, ...entry }) => entry));
  }
  const file = path.slice(contents.length + 1);
  if (!file.endsWith('.md') || file.includes('/')) return error(404, 'No such file');
  const previous = files.get(file);
  if (request.method === 'GET') {
    return previous ? Response.json(previous) : error(404, 'Not Found');
  }
  const body = await request.json();
  if (body.branch !== 'main' || !body.message) return error(422, 'Invalid commit');
  if (previous && !body.sha) return error(422, 'The existing file requires a sha');
  if (body.sha && body.sha !== previous?.sha) return error(409, 'SHA mismatch');
  if (request.method === 'PUT') {
    const entry = {
      name: file, path: 'source/_posts/' + file, type: 'file',
      sha: (++revision).toString(16).padStart(40, 'a'),
      encoding: 'base64', content: body.content, size: atob(body.content).length,
    };
    files.set(file, entry);
    return Response.json({ content: entry }, { status: previous ? 200 : 201 });
  }
  if (request.method === 'DELETE') {
    if (!previous) return error(404, 'Not Found');
    files.delete(file);
    return Response.json({ content: null });
  }
  return error(405, 'Unexpected request method');
}

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.headers.has('cookie')) return error(400, 'Unexpected cookie');
  const url = new URL(request.url);
  if (request.method === 'POST' && url.href === oauthUrl) return exchange(request);
  if (request.method === 'GET' && url.href === userUrl) {
    const auth = request.headers.get('authorization');
    if (!['Bearer fixture-owner', 'Bearer fixture-other'].includes(auth)) {
      return error(401, 'OAuth token required');
    }
    // 登录名相同、账号 ID 不同，避免测试仅覆盖字符串比较。
    return Response.json({ login: 'Geeked-cn', id: auth === 'Bearer fixture-owner' ? 209116810 : 123 });
  }
  if (url.origin === 'https://api.github.com' &&
      (url.pathname === contents || url.pathname.startsWith(contents + '/') || url.pathname.startsWith(uploads))) {
    return repository(request, decodeURIComponent(url.pathname));
  }
  throw new Error('工作室测试收到了未模拟的网络请求');
};
