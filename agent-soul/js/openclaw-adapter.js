/* ============================================================
   openclaw-adapter.js —— 展示层 ↔ OpenClaw 本机底座 适配层
   ------------------------------------------------------------
   设计原则：不改页面框架、不改展示形式、不泄露凭据。
   · 默认关闭：未配置桥接地址时完全透传现有 api.js（线上行为不变）
   · 配置后接管：window.OC_BRIDGE_URL 或 localStorage.oc_bridge_url
   · 网关在线：/api/chat 转发到桥接的 OpenClaw agent
   · 网关离线/桥接不可达：自动降级现有本地引擎，响应附 _oc 状态
   · 只读能力：/api/oc/* 供控制台与状态面板查询真实底座数据
   浏览器限制：HTTPS 页面不能直连 http://127.0.0.1（混合内容），
   本适配层在 HTTPS 下会给出明确提示，不静默失败。
   ============================================================ */
(() => {
  const KEY_URL = 'oc_bridge_url';
  const KEY_AGENT = 'oc_agent';

  function getBridgeURL() {
    try {
      return (window.OC_BRIDGE_URL || localStorage.getItem(KEY_URL) || '').replace(/\/$/, '');
    } catch (e) { return (window.OC_BRIDGE_URL || '').replace(/\/$/, ''); }
  }
  function enabled() { return !!getBridgeURL(); }
  function isSecureContextBlocked() {
    // HTTPS 页面里请求 http://127.0.0.1 会被浏览器当作混合内容拦截
    return location.protocol === 'https:' && /^http:\/\/(127\.0\.0\.1|localhost)/i.test(getBridgeURL());
  }
  function statusText(s) {
    return {
      online: 'OpenClaw 已连接',
      degraded: 'OpenClaw 未就绪 · 已切本地引擎',
      off: 'OpenClaw 未接入',
      blocked: '浏览器阻止本机连接（HTTPS 混合内容）',
    }[s] || s;
  }

  let lastStatus = enabled() ? (isSecureContextBlocked() ? 'blocked' : 'degraded') : 'off';
  function setStatus(s) {
    lastStatus = s;
    // 状态反馈：写入现有 DOM 的 data 属性 + title，不新增可见元素、不改布局
    try {
      const meta = document.querySelector('.wb-meta');
      if (meta) {
        meta.dataset.oc = s;
        meta.title = statusText(s) + (window.OC_INFO ? ' · ' + window.OC_INFO : '');
      }
    } catch (e) { /* ignore */ }
    window.dispatchEvent(new CustomEvent('oc:status', { detail: { status: s, text: statusText(s) } }));
  }
  setStatus(lastStatus);

  const _siteFetch = window.fetch.bind(window);

  async function bridgeFetch(path, opt) {
    const base = getBridgeURL();
    if (!base) throw new Error('bridge-not-configured');
    if (isSecureContextBlocked()) throw new Error('mixed-content-blocked');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 45000);
    try {
      return await _siteFetch(base + path, {
        ...(opt || {}),
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', ...((opt && opt.headers) || {}) },
      });
    } finally { clearTimeout(timer); }
  }
  function res(data, status) {
    return new Response(JSON.stringify(data), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  }

  /* GLM 中转站（Cloudflare 同域 /glm/chat）：默认优先，失败降级 */
  const KEY_GLM = 'oc_glm_enabled';
  function glmEnabled() {
    try { return localStorage.getItem(KEY_GLM) !== '0'; } catch (e) { return true; }
  }
  async function handleGLM(body) {
    const message = String(body.message || '').trim();
    // 带上最近几条本机历史，让 GLM 看得懂「它」「上面」这类指代
    let history = [];
    try {
      const sess = body.sessionId ? JSON.parse(localStorage.getItem('wzbrain.messages') || '[]')
        .filter(m => m.session_id === body.sessionId).slice(-8) : [];
      history = sess.map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: String(m.content || '').slice(0, 800) }));
    } catch (e) { history = []; }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const r = await _siteFetch('/glm/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, history, model: 'glm-4-flash' }),
        signal: ctrl.signal,
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false || !d.result) throw new Error((d.error || 'glm-http-' + r.status).toString().slice(0, 120));
      return res({
        sessionId: body.sessionId || ('glm_' + Date.now()),
        taskId: null,
        mode: body.mode === 'task' ? 'task' : 'chat',
        steps: [
          { title: '意图理解', status: 'done', detail: '对话模式' },
          { title: '模型调用', status: 'done', detail: 'GLM 免费模型（Cloudflare 中转）' },
          { title: '结果回传', status: 'done', detail: '展示层收到回答' },
        ],
        result: String(d.result),
        llmEnabled: true,
        model: d.model || 'glm-4-flash',
        expert: body.expert ? body.expert.name : '龙龟智能体',
        _oc: { source: 'glm', usage: d.usage || null },
      });
    } finally { clearTimeout(timer); }
  }

  /* /api/chat：GLM 优先 → OpenClaw 本机桥接 → 本地规则引擎（兜底） */
  async function handleChat(url, opt) {
    let body = {};
    try { body = JSON.parse((opt && opt.body) || '{}'); } catch (e) { body = {}; }
    const message = String(body.message || '').trim();
    if (!message) return res({ error: '消息内容不能为空。' }, 400);

    // 第一优先：GLM（默认开；失败静默落到下一层，不给用户报错）
    if (glmEnabled()) {
      try {
        const g = await handleGLM(body);
        if (g) { setStatus('online'); window.OC_INFO = 'glm-4-flash'; return g; }
      } catch (e) { window.OC_INFO = 'glm-fallback: ' + String(e.message || e).slice(0, 80); }
    }

    // 第二优先：仅当用户显式配置了本机 OpenClaw 桥接
    if (!enabled()) return null;
    const agent = (() => { try { return localStorage.getItem(KEY_AGENT) || 'main'; } catch (e) { return 'main'; } })();

    try {
      const r = await bridgeFetch('/api/oc/agent', {
        method: 'POST',
        body: JSON.stringify({ message, agent }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) {
        // 网关离线：明确降级，不改 UI 结构
        setStatus('degraded');
        window.OC_INFO = (d.error || 'gateway-offline').toString().slice(0, 120);
        return null; // 交回本地引擎
      }
      setStatus('online');
      window.OC_INFO = `agent=${d.agent || agent}`;
      const raw = d.result;
      // OpenClaw agent 返回结构未固定（CLI 输出），做保守归一
      let text = '';
      if (typeof raw === 'string') text = raw;
      else if (raw && typeof raw === 'object') {
        text = raw.text || raw.output || raw.result || raw.message ||
          (Array.isArray(raw.parts) ? raw.parts.map(p => p.text || '').filter(Boolean).join('') : '');
      }
      if (!text) { setStatus('degraded'); window.OC_INFO = 'empty-agent-result'; return null; }
      return res({
        sessionId: body.sessionId || ('oc_' + Date.now()),
        taskId: null,
        mode: body.mode === 'task' ? 'task' : 'chat',
        steps: [
          { title: '意图理解', status: 'done', detail: '由 OpenClaw 网关处理' },
          { title: '底座调用', status: 'done', detail: `agent=${d.agent || agent}` },
          { title: '结果回传', status: 'done', detail: '展示层收到 OpenClaw 返回' },
        ],
        result: String(text),
        llmEnabled: true,
        model: (window.OpenClawAdapter && window.OpenClawAdapter.model) || 'OpenClaw',
        expert: body.expert ? body.expert.name : '龙龟智能体',
        _oc: { source: 'openclaw', agent: d.agent || agent },
      });
    } catch (e) {
      setStatus(isSecureContextBlocked() ? 'blocked' : 'degraded');
      window.OC_INFO = String(e.message || e).slice(0, 120);
      return null; // 降级到本地引擎
    }
  }

  /* 只读底座能力查询（供控制台/诊断用） */
  async function ocQuery(path) {
    const r = await bridgeFetch('/api/oc/' + path);
    const d = await r.json().catch(() => ({}));
    return { status: r.status, data: d };
  }

  window.fetch = async function (url, opt) {
    if (typeof url === 'string') {
      // 对话请求：GLM 优先链默认生效，无需手动配置
      if (url.split('?')[0] === '/api/chat' && (!opt || (opt.method || 'GET').toUpperCase() === 'POST')) {
        const handled = await handleChat(url, opt);
        if (handled) return handled;
        // 兜底：交回 api.js 的本地规则引擎（_siteFetch 链上仍是它的包装）
        setStatus('degraded');
        return _siteFetch(url, opt);
      }
      // 本机 OpenClaw 只读查询：需显式配置桥接地址
      if (enabled() && url.indexOf('/api/oc/') === 0) {
        const p = url.split('/api/oc/')[1].split('?')[0];
        const q = await ocQuery(p);
        return res(q.data, q.status);
      }
    }
    return _siteFetch(url, opt);
  };

  window.OpenClawAdapter = {
    useGLM(on) {
      try { if (on === false) localStorage.setItem(KEY_GLM, '0'); else localStorage.removeItem(KEY_GLM); } catch (e) {}
      return glmEnabled();
    },
    configure(url, agent) {
      try {
        if (url === null) localStorage.removeItem(KEY_URL);
        else localStorage.setItem(KEY_URL, String(url).replace(/\/$/, ''));
        if (agent) localStorage.setItem(KEY_AGENT, agent);
      } catch (e) { /* ignore */ }
      setStatus(enabled() ? (isSecureContextBlocked() ? 'blocked' : 'degraded') : 'off');
      return this.status();
    },
    status() {
      return {
        configured: !!getBridgeURL(),
        bridge: getBridgeURL() || null,
        agent: (() => { try { return localStorage.getItem(KEY_AGENT) || 'main'; } catch (e) { return 'main'; } })(),
        status: lastStatus,
        text: statusText(lastStatus),
        info: window.OC_INFO || null,
        secureBlock: isSecureContextBlocked(),
      };
    },
    async probe() {
      if (!enabled()) return { ok: false, error: 'not-configured' };
      try { return await ocQuery('health'); }
      catch (e) { return { ok: false, error: e.message }; }
    },
    async state() { return ocQuery('state'); },
    async agents() { return ocQuery('agents'); },
    async cron() { return ocQuery('cron'); },
    async skills() { return ocQuery('skills'); },
    async memory() { return ocQuery('memory'); },
    async gateway() { return ocQuery('gateway'); },
  };

  // 启动提示（仅 console，不改页面UI）
  console.info('[OpenClaw Adapter] GLM=' + (glmEnabled() ? 'on(优先)' : 'off') + ' · ' + statusText(lastStatus),
    '临时切回老办法：OpenClawAdapter.useGLM(false)');
})();
