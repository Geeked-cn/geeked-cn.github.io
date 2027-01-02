// Shared by the packaged Android reader and the Hexo theme. Only the Worker contacts the model.
(() => {
  'use strict';
  const reader = Boolean(window.SukTransport?.reader) || location.pathname.startsWith('/__suk_reader__/');
  const avatar = reader ? './ai-face.svg' : '/suk/ai-face.svg';
  const paths = {
    close:'M6 6 18 18M6 18 18 6', back:'m15 5-7 7 7 7',
    arrow:'M5 12h14m-6-6 6 6-6 6',
    reset:'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14m-8 4v6m4-6v6',
    send:'M12 20V4m-7 7 7-7 7 7', stop:'M6 6h12v12H6z',
    book:'M12 6Q7 3 3 5v14q4-2 9 1 5-3 9-1V5q-4-2-9 1v14',
    heart:'M12 20 4 12C-2 5 7 0 12 7 17 0 26 5 20 12Z',
    star:'M10 4Q10 12 2 13q8 0 8 8 1-8 8-8-7-1-8-9m9-2v6m-3-3h6',
    sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  };
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
  const root = document.createElement('dialog');
  root.id = 'suk-chat';
  root.className = reader ? 'peach-reader' : '';
  root.setAttribute('aria-labelledby', 'peach-name');
  root.setAttribute('aria-modal', 'true');
  root.innerHTML = `
    <div class="peach-frame">
      <div class="peach-bar">
        <button data-chat="close" class="peach-icon" aria-label="关闭聊天">${icon(reader?'back':'close')}</button>
        <div class="peach-brand"><b id="peach-name">小桃</b><span>AI</span></div>
        <button data-chat="clear" class="peach-icon" aria-label="清空对话" title="清空对话">${icon('reset')}</button>
      </div>
      <div class="peach-source" hidden>
        ${icon('book')}<span></span><button class="peach-icon" data-chat="detach" aria-label="返回日常聊天">${icon('close')}</button>
      </div>
      <div class="peach-confirm" hidden>
        <span>清空这段对话和草稿？</span>
        <button data-chat="keep">取消</button><button data-chat="erase">清空</button>
      </div>
      <div class="peach-scroll" tabindex="-1">
        <div class="peach-hello">
          <div class="peach-art" aria-hidden="true">
            <i></i><i></i><i></i><i></i><img src="${avatar}" alt="">
          </div>
          <h2>嗨，我是小桃！</h2>
          <p></p>
        </div>
        <div class="peach-log" role="log" aria-label="聊天记录" aria-live="polite"></div>
        <div class="peach-questions"></div>
      </div>
      <div class="peach-bottom">
        <div class="peach-note" role="status"><span></span><button data-chat="demo" hidden>预设试聊</button><button data-chat="refresh">重新检查</button></div>
        <form class="peach-compose">
          <textarea rows="1" maxlength="1500" aria-label="聊天消息" autocomplete="off" placeholder="和小桃说点什么…" enterkeyhint="send"></textarea>
          <button type="submit" data-chat="send" aria-label="发送消息">${icon('send')}</button>
        </form>
        <div class="peach-foot"></div>
      </div>
    </div>`;
  document.body.appendChild(root);
  const $ = selector => root.querySelector(selector);
  const messages = $('.peach-log'), area = $('.peach-scroll'), hello = $('.peach-hello');
  const input = $('textarea'), send = $('[data-chat="send"]'), confirm = $('.peach-confirm');
  const questions = $('.peach-questions'), note = $('.peach-note'), again = $('[data-chat="refresh"]');
  const empty = article => ({article, rows:[], draft:'', failure:''});
  let general = empty(null), reading, chat = general;
  let shown = false, lastFocus, mode = 'checking', pending = '', current;
  const cut = (str, max) => str.slice(0,max).replace(/[\uD800-\uDBFF]$/, '').trim();

  function prompts() {
    if (chat.article) return mode === 'demo' ? [
      ['book','一起看看文章开头', () => '我们从这段开始读吧～\n\n「' + cut(chat.article.text, 105) +
        (chat.article.text.length > 105 ? '…' : '') + '」\n\n这里面有哪个词，让你想再多看一眼呀？'],
      ['star','教我做个阅读笔记', () => '给你一张小小的笔记卡，先写一句就好。\n\n♡ 我最喜欢的一句话\n♡ 它让我想起的事\n♡ 读完还想问的问题'],
      ['heart','给我一个读后小挑战', () => '合上文章，想象你要把《' + chat.article.title + '》讲给好朋友听。只说一句话，你会选哪一句呢？']
    ] : [
      ['book','用三句话总结这篇文章'], ['star','哪些细节值得留意？'], ['heart','给我一个读后思考题']
    ];
    return [
      ['heart','今天有点累，想听你哄哄', () => '辛苦啦，先给你一个软乎乎的抱抱。把肩膀放松一点，喝口水吧。今天已经很努力了，剩下的事可以等一等。'],
      ['star','给我一个写作灵感', () => '写一写「最近让我偷偷开心的五分钟」吧。可以从一个声音、一口甜点，或者某个人随口说的话开始。越具体，越像你的故事呀。'],
      ['sun','来个小小的快乐任务', () => '今天的任务是收集三样圆圆的东西！杯口、路灯、猫咪的小爪垫都算。找到第三样时，记得奖励自己一个大大的笑呀。']
    ];
  }

  function bubble(role, text) {
    const row = document.createElement('div');
    row.className = 'peach-row peach-' + role;
    if (role === 'assistant') {
      const face = document.createElement('img');
      face.src = avatar;
      face.alt = '小桃';
      row.appendChild(face);
    }
    const body = document.createElement('div');
    body.dir = 'auto';
    body.textContent = text;
    row.appendChild(body);
    messages.appendChild(row);
    return body;
  }

  function resizeInput() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 112) + 'px';
    send.disabled = !pending && (mode !== 'online' || !input.value.trim());
  }

  function render() {
    const demo = mode === 'demo', online = mode === 'online', busy = Boolean(pending);
    const intro = !chat.rows.length && !busy;
    root.dataset.state = mode;
    root.classList.toggle('peach-start', intro);
    hello.hidden = !intro;
    $('.peach-hello p').textContent = chat.article ? '一起读这篇文章吧，想从哪里开始呀？' :
        '想听听你今天的小事，也可以陪你一起读文章。';
    $('.peach-source').hidden = !chat.article;
    $('.peach-source span').textContent = chat.article?.title || '当前文章';
    $('[data-chat="clear"]').disabled = intro && !chat.draft;
    messages.replaceChildren();
    for (const m of chat.rows) bubble(m.role, m.content);
    if (busy) {
      bubble('user',pending);
      const dots = bubble('assistant','');
      dots.classList.add('peach-typing');
      dots.setAttribute('aria-label','小桃正在思考');
      dots.innerHTML = '<i></i><i></i><i></i>';
    }
    questions.replaceChildren();
    if (!busy && (demo || (online && intro))) {
      prompts().forEach(([symbol, text], index) => {
        if (demo && chat.rows.some(m => m.role === 'user' && m.content === text)) return;
        const button = document.createElement('button');
        button.dataset.chat = 'prompt';
        button.dataset.index = String(index);
        button.innerHTML = icon(symbol) + '<span></span>' + icon('arrow');
        button.querySelector('span').textContent = text;
        questions.appendChild(button);
      });
    }
    const hint = {
      checking:'正在连接小桃…', demo:'体验模式 · 预设回复',
      offline:'暂时连不上小桃，请检查网络。', online:''
    }[mode];
    note.hidden = online && !chat.failure;
    $('.peach-note span').textContent = chat.failure || hint;
    again.hidden = mode === 'checking' || online && !chat.failure;
    $('[data-chat="demo"]').hidden = mode !== 'offline';
    again.textContent = online ? '重试' : '重新检查';
    input.disabled = !online;
    input.readOnly = busy;
    input.value = busy || !online ? '' : chat.draft;
    input.placeholder = busy ? '小桃正在想…' : demo ? '接入 AI 后就能自由聊天啦' :
      online ? '和小桃说点什么…' : '等待连接…';
    send.innerHTML = icon(busy ? 'stop' : 'send');
    send.setAttribute('aria-label', busy ? '停止生成' : '发送消息');
    $('.peach-foot').textContent = online ?
      (chat.article ? '发送时会附上文章节选。' : '') + '对话会发给 AI 服务，请勿输入隐私信息。' :
      demo ? '点选话题试聊，内容只留在本页。' : '聊天记录仅在当前页面保留。';
    resizeInput();
    area.scrollTop = intro ? 0 : area.scrollHeight;
  }

  // At most five previous exchanges and one new question go to the Worker.
  function historyWith(text) {
    const result = [{role:'user',content:text}];
    let remaining = 16000 - text.length;
    for (let i=chat.rows.length-2; i>=0 && result.length<11; i-=2) {
      const pair = chat.rows.slice(i,i+2);
      if (pair.some(m => m.demo)) break;
      remaining -= pair[0].content.length + pair[1].content.length;
      if (remaining < 0) break;
      result.unshift(...pair);
    }
    return result;
  }

  function cancel() {
    if (current) current.abort();
    current = null;
    pending = '';
  }
  async function request(path, body) {
    const active = new AbortController();
    current = active;
    const timeout = setTimeout(() => active.abort(), body ? 33000 : 8500);
    try {
      const options = {credentials:'omit',cache:'no-store',redirect:'error',signal:active.signal};
      if (body) Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const response = await fetch('/api/ai/' + path,options);
      const result = await response.json();
      if (current !== active) return;
      if (!response.ok || result?.ok !== true) {
        const code = ['not_configured','rate_limited','too_large','timeout'].includes(result?.code) ? result.code : 'failed';
        throw new Error(code);
      }
      return result;
    } finally {
      clearTimeout(timeout);
    }
  }
  function record(question, answer, demo) {
    const pair = [{role:'user',content:question},{role:'assistant',content:answer}];
    if (demo) pair.forEach(m => m.demo=true);
    chat.rows = chat.rows.concat(pair).slice(-40);
    chat.draft = chat.failure = '';
  }
  async function check() {
    cancel();
    mode = 'checking';
    chat.failure = '';
    render();
    const task = request('status');
    const active = current;
    try {
      const result = await task;
      if (current !== active) return;
      if (typeof result?.enabled !== 'boolean') throw new Error('failed');
      mode = result.enabled ? 'online' : 'demo';
      if (chat.rows.length && Boolean(chat.rows[0].demo) === result.enabled) chat.rows = [];
    } catch {
      if (current !== active) return;
      mode = 'offline';
    }
    current = null;
    render();
  }
  async function ask(text) {
    text = cut(text,1500);
    if (!text || pending || mode !== 'online') return;
    chat.failure = '';
    pending = chat.draft = text;
    const body = {messages:historyWith(text)};
    if (chat.article) body.article = chat.article;
    render();
    const task = request('chat',body);
    const active = current;
    try {
      const result = await task;
      if (current !== active) return;
      if (typeof result?.reply !== 'string' || !result.reply.trim()) throw new Error('failed');
      record(text,cut(result.reply,6000),false);
    } catch (err) {
      if (current !== active) return;
      if (err.message === 'not_configured') { check(); return; }
      chat.failure = err.message === 'rate_limited' ? '聊得有点快啦，请稍等一分钟。' :
        err.message === 'too_large' ? '内容太长啦，请精简后再发。' :
        err.name === 'AbortError' || err.message === 'timeout' ? '等了好久还没有回复。' : '这次没收到回复，消息已保留。';
    }
    current = null;
    pending = '';
    render();
  }

  function viewport() {
    const v = window.visualViewport;
    if (!v || !shown) return;
    root.style.setProperty('--peach-vh',v.height + 'px');
    root.style.setProperty('--peach-y',v.offsetTop + 'px');
    if (document.activeElement === input) area.scrollTop = area.scrollHeight;
  }

  function open(article) {
    if (shown) return;
    lastFocus = document.activeElement;
    chat = general;
    if (typeof article?.text === 'string' && article.text.trim()) {
      const title = cut(String(article.title || '当前文章'),200);
      const text = cut(article.text,6000);
      if (reading?.article.title !== title || reading.article.text !== text) reading = empty({title,text});
      chat = reading;
    }
    shown = true;
    const theme = document.documentElement.dataset.mode;
    root.toggleAttribute('data-dark', theme === 'dark' ||
      (theme !== 'light' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches));
    document.dispatchEvent(new Event('sukchat:open'));
    document.documentElement.classList.add('peach-open');
    if (typeof root.showModal === 'function') root.showModal();
    else root.setAttribute('open','');
    viewport();
    window.visualViewport?.addEventListener('resize',viewport);
    window.visualViewport?.addEventListener('scroll',viewport);
    check();
  }

  function close() {
    if (!shown) return;
    shown = false;
    cancel();
    confirm.hidden = true;
    if (root.open && typeof root.close === 'function') root.close();
    root.removeAttribute('open');
    document.documentElement.classList.remove('peach-open');
    window.visualViewport?.removeEventListener('resize',viewport);
    window.visualViewport?.removeEventListener('scroll',viewport);
    if (lastFocus?.isConnected) lastFocus.focus({preventScroll:true});
    document.dispatchEvent(new Event('sukchat:close'));
  }

  function back() {
    if (!shown) return false;
    if (!confirm.hidden) confirm.hidden = true;
    else close();
    return true;
  }

  input.addEventListener('input', () => {
    chat.draft = input.value;
    if (chat.failure) { chat.failure = ''; note.hidden = true; }
    $('[data-chat="clear"]').disabled = !chat.rows.length && !chat.draft;
    resizeInput();
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      ask(input.value);
    }
  });
  $('.peach-compose').addEventListener('submit', event => {
    event.preventDefault();
    if (pending) {
      cancel();
      render();
    } else ask(input.value);
  });
  root.addEventListener('click', event => {
    if (event.target === root) return close();
    const button = event.target.closest('[data-chat]');
    if (!button || button.disabled) return;
    const action = button.dataset.chat;
    if (action !== 'clear') confirm.hidden = true;
    if (action === 'close') close();
    if (action === 'clear') {
      confirm.hidden = !confirm.hidden;
      if (!confirm.hidden) $('[data-chat="keep"]').focus({preventScroll:true});
    }
    if (action === 'erase') {
      if (pending) cancel();
      Object.assign(chat, empty(chat.article));
      render();
    }
    if (action === 'demo' && mode === 'offline') {
      mode = 'demo';
      if (!chat.rows[0]?.demo) chat.rows = [];
      render();
    }
    if (action === 'detach') {
      chat = general;
      check();
    }
    if (action === 'refresh') {
      if (mode === 'online' && chat.failure) ask(chat.draft);
      else check();
    }
    if (action === 'prompt') {
      const prompt = prompts()[Number(button.dataset.index)];
      if (!prompt) return;
      if (mode === 'demo') {
        record(prompt[1], prompt[2](), true);
        render();
      } else ask(prompt[1]);
    }
  });
  root.addEventListener('cancel', event => { event.preventDefault(); back(); });
  root.addEventListener('close', () => { if (!root.open) close(); });
  window.addEventListener('keydown', event => {
    if (shown && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      back();
    }
  },true);
  window.SukChat = Object.freeze({ open, back, isOpen:() => shown });
})();
