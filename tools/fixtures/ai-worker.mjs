// 只在本地 workerd 中加载。显式传入测试配置，不使用 .dev.vars 的凭据。
import { env } from 'cloudflare:workers';
import worker from '../../worker.js';

const base = 'https://model.test/gateway/v1';
let calls = 0, last;

export default {
  fetch(request, bindings, ctx) {
    if (new URL(request.url).pathname === '/api/__fixture') return Response.json({ calls, last });
    const settings = {
      AI_BASE_URL: base + '/',
      AI_MODEL: 'fixture-model',
      AI_API_KEY: bindings.TEST_KEY,
      AI_LIMITER: bindings.AI_LIMITER,
    };
    switch (request.headers.get('x-fixture')) {
      case 'no-key': delete settings.AI_API_KEY; break;
      case 'bad-key': settings.AI_API_KEY = 'bad\nkey'; break;
      case 'no-model': settings.AI_MODEL = ' '; break;
      case 'bad-model': settings.AI_MODEL = 'bad\nmodel'; break;
      case 'no-base': delete settings.AI_BASE_URL; break;
      case 'http': settings.AI_BASE_URL = 'http://model.test/v1'; break;
      case 'credentials': settings.AI_BASE_URL = 'https://a:b@model.test'; break;
      case 'query': settings.AI_BASE_URL = base + '?key=secret'; break;
      case 'full': settings.AI_BASE_URL = base + '/chat/completions/'; break;
      case 'no-limit': delete settings.AI_LIMITER; break;
      case 'broken-limit':
        settings.AI_LIMITER = { limit() { throw new Error(bindings.TEST_KEY); } };
        break;
      case 'chunked': {
        const headers = new Headers(request.headers);
        headers.delete('content-length');
        request = new Request(request, { headers, body: request.body });
        break;
      }
    }
    return worker.fetch(request, settings, ctx);
  },
};

// 缩短被测超时时间，仍实际触发 AbortSignal。
const timer = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => timer(fn, ms === 25_000 ? 250 : ms, ...args);

function completion(content) {
  return { choices: [{ message: { role: 'assistant', content } }] };
}

// 无网络转发分支。调用时检查 URL、凭据、身份隔离和重定向策略。
globalThis.fetch = async (input, init) => {
  calls++;
  const request = new Request(input, init);
  if (request.url !== base + '/chat/completions' || request.method !== 'POST' ||
      request.redirect !== 'manual' || request.headers.get('authorization') !== 'Bearer ' + env.TEST_KEY ||
      request.headers.get('content-type') !== 'application/json' ||
      ['cookie', 'origin', 'referer', 'cf-connecting-ip', 'x-forwarded-for'].some(h => request.headers.has(h))) {
    throw new Error('意外的上游请求');
  }
  last = await request.json();
  switch (last.messages.at(-1).content) {
    case 'redirect': return Response.redirect('https://elsewhere.test/' + env.TEST_KEY, 307);
    case 'network': throw new Error(env.TEST_KEY);
    case 'rejected': return new Response(env.TEST_KEY, { status: 401 });
    case 'bad-json': return new Response('invalid ' + env.TEST_KEY);
    case 'error': return Response.json({ error: env.TEST_KEY, ...completion('unexpected') });
    case 'wrong-role': return Response.json({ choices: [{ message: { role: 'system', content: 'unexpected' } }] });
    case 'empty': return Response.json(completion('  '));
    case 'echo-key': return Response.json(completion('Bearer ' + env.TEST_KEY));
    case 'long': return Response.json(completion('桃'.repeat(5999) + '🍑结束'));
    case 'oversize':
      return new Response(new ReadableStream({
        start(controller) {
          const bytes = new TextEncoder().encode(JSON.stringify(completion('桃'.repeat(50_000))));
          controller.enqueue(bytes.slice(0, 80_000));
          controller.enqueue(bytes.slice(80_000));
          controller.close();
        },
      }));
    case 'timeout':
      return new Response(new ReadableStream({
        start(controller) {
          request.signal.addEventListener('abort', () => controller.error(new Error(env.TEST_KEY)));
        },
      }));
    default:
      return Response.json({ ...completion('  你好呀！\n今天想聊什么？  '), id: env.TEST_KEY },
        { headers: { 'set-cookie': 'secret=' + env.TEST_KEY } });
  }
};
