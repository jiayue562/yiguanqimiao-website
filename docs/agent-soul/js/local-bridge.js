/* ============================================================
   local-bridge.js —— 把网页的模型下拉框接到本地 OpenCode 底座
   ------------------------------------------------------------
   设计原则：不改页面结构、不改视觉、不影响线上版本。
   · 仅当桥接可用时接管 /api/chat，否则完全透传原有适配器
   · 下拉框选项从桥接 /models 动态拉取，拉不到就保留静态选项
   · 用户在下拉框选的模型会真实传给本地底座
   ============================================================ */
(() => {
  const KEY_URL = 'oc_local_bridge_url'
  const DEFAULT = 'http://127.0.0.1:4097'
  const CLOUD_CHAT = '/api/agent-soul-chat'
  const _fetch = window.fetch.bind(window)

  function base() {
    try { return (localStorage.getItem(KEY_URL) || DEFAULT).replace(/\/$/, '') }
    catch (e) { return DEFAULT }
  }
  function blocked() {
    return location.protocol === 'https:' && /^http:\/\/(127\.0\.0\.1|localhost)/i.test(base())
  }

  async function alive() {
    if (blocked()) return false
    try {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 2000)
      const r = await _fetch(base() + '/health', { signal: ctrl.signal })
      clearTimeout(t)
      return r.ok
    } catch (e) { return false }
  }

  function res(data, status) {
    return new Response(JSON.stringify(data), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
  }

  async function fillModels() {
    const sel = document.querySelector('#wbModel')
    if (!sel) return
    // 线上优先：同域云函数返回真实可用模型列表（HTTPS 同域，无混合内容问题）
    try {
      const r = await _fetch(CLOUD_CHAT, { signal: AbortSignal.timeout(4000) })
      if (r.ok) {
        const d = await r.json()
        if (d.ok && Array.isArray(d.models) && d.models.length) {
          sel.innerHTML = ''
          d.models.forEach((m) => {
            const o = document.createElement('option')
            o.value = m.id
            o.textContent = m.label || m.id
            sel.appendChild(o)
          })
          const saved = localStorage.getItem('agent_model')
          if (saved && [...sel.options].some((o) => o.value === saved)) sel.value = saved
          window.dispatchEvent(new CustomEvent('oc:local-models', { detail: { count: d.models.length, source: 'cloud' } }))
          return
        }
      }
    } catch (e) { /* 云端不可用，继续试本地桥接 */ }
    try {
      const r = await _fetch(base() + '/models', { signal: AbortSignal.timeout(3000) })
      if (!r.ok) return
      const d = await r.json()
      if (!d.ok || !Array.isArray(d.models) || !d.models.length) return
      sel.innerHTML = ''
      d.models.forEach((m) => {
        const o = document.createElement('option')
        o.value = m.id
        o.textContent = m.label || m.id
        sel.appendChild(o)
      })
      const saved = localStorage.getItem('agent_model')
      if (saved && [...sel.options].some((o) => o.value === saved)) sel.value = saved
      localStorage.setItem('oc_local_models', '1')
      window.dispatchEvent(new CustomEvent('oc:local-models', { detail: { count: d.models.length } }))
    } catch (e) { /* 保留静态选项 */ }
  }

  window.fetch = async function (url, opt) {
    if (typeof url === 'string' && url.split('?')[0] === '/api/chat' && (!opt || (opt.method || 'GET').toUpperCase() === 'POST')) {
      let body = {}
      try { body = JSON.parse((opt && opt.body) || '{}') } catch (e) { body = {} }

      // 第一优先：云端同域函数（同域调用，不受 HTTPS 混合内容限制）
      {
        try {
          const history = []
          try {
            const sess = JSON.parse(localStorage.getItem('wzbrain.messages') || '[]')
              .filter((m) => m.session_id === (body.sessionId || '__none__')).slice(-8)
            sess.forEach((m) => history.push({ role: m.role === 'user' ? 'user' : 'assistant', content: String(m.content || '').slice(0, 800) }))
          } catch (e) { /* 无历史 */ }
          const r = await _fetch(CLOUD_CHAT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: String(body.message || ''),
              model: String(body.model || 'Auto'),
              history,
              expert: body.expert || null,
              sessionId: body.sessionId || null,
            }),
            signal: AbortSignal.timeout(60000),
          })
          const d = await r.json()
          if (r.ok && d.ok && d.result) {
            return res({
              sessionId: body.sessionId || ('cloud_' + Date.now()),
              taskId: null,
              mode: body.mode === 'task' ? 'task' : 'chat',
              steps: [
                { title: '云端底座', status: 'done', detail: '以观其妙 · Cloudflare' },
                { title: '模型调用', status: 'done', detail: String(d.model || body.model || 'Auto') },
                { title: '结果回传', status: 'done', detail: '展示层收到回答' },
              ],
              result: String(d.result),
              llmEnabled: true,
              model: d.model || body.model || 'Auto',
              expert: body.expert ? body.expert.name : '龙龟智能体',
              _oc: { source: 'cloud', tier: d.tier },
            })
          }
        } catch (e) { /* 云端失败，继续尝试本地桥接 */ }
      }

      const ok = await alive()
      if (ok) {
        let body = {}
        try { body = JSON.parse((opt && opt.body) || '{}') } catch (e) { body = {} }
        let steps = [
          { title: '本地底座', status: 'done', detail: 'OpenCode · 已连接' },
          { title: '模型调用', status: 'done', detail: String(body.model || 'Auto') },
          { title: '结果回传', status: 'done', detail: '展示层收到回答' },
        ]
        try {
          const r = await _fetch(base() + '/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: String(body.message || ''),
              model: String(body.model || 'Auto'),
              sessionId: body.sessionId || null,
            }),
            signal: AbortSignal.timeout(120000),
          })
          const d = await r.json()
          if (!r.ok || !d.ok) throw new Error(d.error || ('bridge-' + r.status))
          return res({
            sessionId: body.sessionId || ('local_' + Date.now()),
            taskId: null,
            mode: body.mode === 'task' ? 'task' : 'chat',
            steps,
            result: String(d.result || ''),
            llmEnabled: true,
            model: d.model || body.model || 'Auto',
            expert: body.expert ? body.expert.name : '龙龟智能体',
            _oc: { source: 'local-opencode', model: d.model },
          })
        } catch (e) {
          steps[1] = { title: '模型调用', status: 'failed', detail: String(e.message || e).slice(0, 80) }
          return res({
            sessionId: body.sessionId || ('local_' + Date.now()),
            mode: body.mode === 'task' ? 'task' : 'chat',
            steps,
            result: '⚠️ 本地底座调用失败：' + String(e.message || e).slice(0, 120),
            llmEnabled: false,
            model: body.model || 'Auto',
            expert: body.expert ? body.expert.name : '龙龟智能体',
            _oc: { source: 'local-opencode', error: String(e.message || e).slice(0, 120) },
          })
        }
      }
      return _fetch(url, opt)
    }
    return _fetch(url, opt)
  }

  window.LocalBridge = {
    configure(url) {
      try { if (url === null) localStorage.removeItem(KEY_URL); else localStorage.setItem(KEY_URL, String(url).replace(/\/$/, '')) } catch (e) {}
      return this.status()
    },
    status() {
      return { url: base(), blocked: blocked() }
    },
    async probe() { return { ok: await alive(), url: base(), blocked: blocked() } },
    async refreshModels() { await fillModels() },
  }

  window.addEventListener('DOMContentLoaded', () => { fillModels() })
  console.info('[LocalBridge] 本地底座适配层已加载 ·', base(), blocked() ? '(HTTPS 阻断)' : '')
})()
