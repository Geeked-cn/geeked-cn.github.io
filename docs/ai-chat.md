# 小桃 AI 聊天

在 [Suk 博客](https://www.xhxh.eu.cc/) 点「小桃 AI」，或在 Android 阅读 App 底栏点「AI 聊天」。文章页的「问小桃」会单独打开文章对话。两端共用 `www.xhxh.eu.cc` 的同源 Worker。

**接入模型前无需密钥。** Worker 返回 `enabled: false` 时，点选话题即可体验本地预设回复，聊天内容不会上传。自由输入需接入模型后开启。只运行 Hexo 静态站点或无法访问 Worker 时，页面会提示检查连接，也可手动选择「预设试聊」。

## 本地测试

在仓库根目录安装依赖后执行 `npm run test:ai`。单独验证 Worker 可运行 `node --test tools/test-ai.mjs`。测试使用本地模拟响应，无需真实密钥或模型服务。

## 开启自由聊天

确认已将包含聊天路由和 `AI_LIMITER` 绑定的 Worker 发布到上述域名。选择支持 OpenAI Chat Completions 格式的服务，在 Cloudflare 控制台打开 `xhxh-blog` 的「设置 → 变量和机密」，以 [Secret](https://developers.cloudflare.com/workers/configuration/secrets/) 类型添加以下三项。

| 名称 | 填写内容 |
| --- | --- |
| `AI_BASE_URL` | HTTPS 基地址或完整接口地址，例如虚构的 `https://model.example.com/v1` 或 `https://model.example.com/v1/chat/completions`。地址不能带账号密码、查询参数或片段，Worker 不跟随重定向。 |
| `AI_MODEL` | 服务商提供的模型 ID，需支持 `max_tokens` 和非流式回复。 |
| `AI_API_KEY` | 服务商签发的密钥原文，不加 `Bearer` 前缀。 |

也可在仓库根目录逐条运行下面的命令，按交互提示输入值。每次 `secret put` 都会立即发布一个 Worker 版本。请勿将任何密钥写入前端、App、命令参数或提交到仓库。

```sh
npx wrangler secret put AI_BASE_URL
npx wrangler secret put AI_MODEL
npx wrangler secret put AI_API_KEY
```

配置后点「重新检查」。`GET /api/ai/status` 返回 `{"ok":true,"enabled":true}` 表示配置格式和限流绑定通过检查。状态查询不会调用模型，首次发送消息时才会验证上游是否可用。

## 调用方式

同源发送 `POST /api/ai/chat`，使用 `Content-Type: application/json`。日常聊天省略 `article` 字段。

```json
{
  "messages": [{ "role": "user", "content": "文章开头写了什么？" }],
  "article": { "title": "清晨", "text": "一只麻雀落在窗台上。" }
}
```

成功时返回 `{"ok":true,"reply":"开头写了一只落在窗台上的麻雀。"}`。未配置时返回 `503 not_configured`，超限时返回 `429 rate_limited`，上游异常或超时分别返回 `502 upstream_error` 和 `504 timeout`。

## 隐私与费用

- 记录和草稿只保留在当前页面内存中，可点「清空对话」。Worker 不存储聊天记录，不向模型转发访客 Cookie 或登录凭据。服务商可能按其政策保留请求，请勿发送隐私信息。
- 在线发送时，模型会收到小桃的角色设定、本轮提问和最近最多五轮问答。`messages` 由 `user` 开始和结束，与 `assistant` 交替，最多 11 条、合计 16000 个 UTF-16 码元。单条提问最多 1500，回复最多 6000。文章对话每次还会附上标题和正文节选，上限分别为 200 和 6000。
- 每次调用最多生成 1024 个 token，25 秒超时，请求体和上游响应各限 128 KiB。历史和文章重复发送也会计入输入量。聊天接口按 IP 每分钟限 8 次，[Cloudflare 分布式限流](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)在各节点近似计数。建议另在服务商处设置用量上限和费用提醒。
