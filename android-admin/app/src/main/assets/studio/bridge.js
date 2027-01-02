// A dedicated message port from the local Android Activity. No credentials cross it.
(() => {
  'use strict';
  // An older Android WebView may fail to parse the editor before it can display a message.
  setTimeout(function () {
    if (!window.StudioUI) document.getElementById('webview-warning').hidden = false;
  }, 5000);
  let nextId = 0;
  const tasks = new Map();
  const ready = new Promise(resolve => {
    function attach(event) {
      if (event.data !== 'studio-native' || !event.ports || !event.ports[0]) return;
      const channel = event.ports[0];
      window.removeEventListener('message', attach);
      channel.onmessage = ({ data }) => {
        let result;
        try { result = JSON.parse(data); } catch { return; }
        const task = tasks.get(Number(result.id));
        if (!task) return;
        clearTimeout(task.timeout);
        tasks.delete(Number(result.id));
        if (result.ok) task.resolve(result.value == null ? null : result.value);
        else {
          const error = new Error(result.error || '操作未完成，请重试');
          error.status = Number(result.status || 0);
          task.reject(error);
        }
      };
      resolve(channel);
    }
    window.addEventListener('message', attach);
  });
  async function call(method, args) {
    const channel = await Promise.race([ready, new Promise(resolve => setTimeout(resolve, 6000))]);
    if (!channel) throw new Error('无法连接应用，请重新打开');
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timeout = setTimeout(() => {
        tasks.delete(id);
        reject(new Error('操作超时，请刷新确认状态'));
      }, method === 'login' || method === 'pickImage' ? 610000 : 60000);
      tasks.set(id, { resolve, reject, timeout });
      channel.postMessage(JSON.stringify({ id, method, args }));
    });
  }
  window.Studio = Object.freeze({
    login: () => call('login', []),
    logout: () => call('logout', []),
    me: () => call('me', []),
    api: (path, body) => call('api', body == null ? [path] : [path, body]),
    pickImage: () => call('pickImage', []),
    openSite: () => call('openSite', []).catch(() => {}),
    bars: dark => call('bars', [!!dark]).catch(() => {}),
  });
})();
