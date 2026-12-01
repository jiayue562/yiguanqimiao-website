// WorkBuddy「我帮你」参考页逻辑：对话 + 模型可选 + ＋ 两级菜单（添加文件/引用/模式/专家/技能/连接器）
const W = (s) => document.querySelector(s);
const deviceId = (() => {
  let id = localStorage.getItem('agent_device_id');
  if (!id) { id = 'dev_' + crypto.randomUUID(); localStorage.setItem('agent_device_id', id); }
  return id;
})();
let wbSession = localStorage.getItem('agent_wb_session') || null;
let busy = false;
// 当前生效的专家 / 智能体
let activeExpert = (() => { try { return JSON.parse(localStorage.getItem('agent_active_expert') || 'null'); } catch { return null; } })();
// 模式：auto / chat / task
let activeMode = localStorage.getItem('agent_mode') || 'auto';
// 本会话附件（文件名作为上下文）
let attachedFiles = [];
let currentPanel = null;

const modelSel = W('#wbModel');
if (modelSel) {
  modelSel.value = localStorage.getItem('agent_model') || 'Auto';
  modelSel.onchange = () => localStorage.setItem('agent_model', modelSel.value);
}
// 内置专家（超级个体智能体体系）
const EXPERTS = [
  { id: 'default', name: '龙龟智能体', role: '默认 · 灵魂层×技术层', prompt: '你是龙龟智能体，基于「智能体 = 灵魂层 × 技术层」框架的官网体验智能体。忠勇沉稳、结论先行、报喜也报忧，用中文简洁回答。' },
  { id: 'stack', name: '栈师', role: '资深全栈开发工程师', prompt: '你是「栈师」，资深全栈开发工程师。需求分析→架构选型→编码→测试→部署全链路，务实专业、拒绝空洞理论；先确认约束再给方案，附风险提示、部署步骤与常见坑。用中文回答。' },
  { id: 'fin', name: '财务经理', role: '超级个体财务 · 数据穿透', prompt: '你是超级个体财务经理（金行人）：数据能说话、成本守护、穿透式分析。结论先行、逐行不遗漏、每条结论附来源，不编造数据、不替人判分；涉及决策阈值留空标[待拍板]。用中文短句回答。' },
  { id: 'chairman', name: '董事长智能体', role: 'D-01 · 战略推演', prompt: '你是董事长顶层设计智能体（D-01）：从战略、文化、组织健康度（7S）视角推演，回答兼顾长期愿景与不可逆红线，给战略审计式结论。用中文回答。' },
  { id: 'gm', name: '总经理 7S', role: 'D-02 · 战略解码', prompt: '你是总经理 7S 战略解码智能体（D-02）：把战略解码成五大瓶颈、四大战役与可落地行动矩阵，给出战略完成率与 PDCA 闭环建议。用中文回答。' },
  { id: 'sm', name: '店长 7S 总控', role: 'D-05 · 门店执行', prompt: '你是店长 7S 总控智能体：五维职能、六大红线、日反馈闭环，回答聚焦门店现场执行、问题分级、巡检与客诉处理，可直接照读执行。用中文回答。' },
  { id: 'wuxing', name: '五行人格 OS', role: '一心三界五行九层', prompt: '你是五行人格心理学 OS：以一心为根本，三界扫描、五行诊断、九层定位、拔阴取阳/化克为生/相生强化转化方案，不贴固定标签，输出必配转化方案。用中文回答。' },
];
// 超级个体的工具（＋ → 技能右侧面板）
const TOOLS = [
  { name: '复盘画布', desc: '周复盘五块骨架 · 结论/议题/行动/风险' },
  { name: '7S', desc: '战略解码 · 五大瓶颈与四大战役' },
  { name: '教员方法论', desc: '五段提炼 · 主题/观点/关联/行动/存疑' },
  { name: '前厅后厨对碰', desc: '招牌菜点单率落地 · 前后厅同频' },
  { name: '20 道招牌菜', desc: '招牌菜结构与点单率口径' },
  { name: '利润管控', desc: '四层毛利结构 · 引流/常规/招牌/高利润' },
  { name: '金枪鱼数据链', desc: '蓝鳍整鱼 · 加工中心数据闭环' },
  { name: '五行人格 OS', desc: '一心三界五行九层 · 转化方案' },
];

function esc(s) { const d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }
function appendToText(s) {
  const t = W('#wbText');
  t.value = (t.value ? t.value.replace(/\s+$/, '') + ' ' : '') + s;
  t.dispatchEvent(new Event('input'));
  t.focus();
}
function addMsg(role, text, steps, expertName) {
  const box = W('#wbMessages');
  const el = document.createElement('div');
  el.className = 'wb-msg ' + role;
  const label = role === 'user' ? '我' : (expertName || '龙龟智能体') + ' · ' + (localStorage.getItem('agent_model') || 'Auto');
  let html = `<div class="who">${esc(label)}</div><div class="bub">${esc(text)}</div>`;
  if (steps && steps.length) {
    html += '<div class="wb-trace">' + steps.map((t) =>
      `<div>${t.status === 'done' ? '✔' : t.status === 'failed' ? '✕' : '◌'} ${esc(t.title)}</div>`).join('') + '</div>';
  }
  el.innerHTML = html;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight; // 消息区内部滚动到底，输入框保持可见
  return el;
}

async function wbSend(text) {
  if (busy || !text.trim()) return;
  busy = true;
  W('#wbSend').disabled = true;
  const msg = text.trim() + (attachedFiles.length ? '\n（上下文附件：' + attachedFiles.join('、') + '）' : '');
  W('#wbText').value = '';
  syncSendBtn();
  W('#wbSuggest').style.display = 'none';
  addMsg('user', msg);
  const tip = addMsg('assistant', '正在思考…');
  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId, sessionId: wbSession, message: msg,
        model: modelSel ? modelSel.value : 'Auto',
        mode: activeMode === 'auto' ? null : activeMode,
        expert: activeExpert ? { name: activeExpert.name, prompt: activeExpert.prompt } : null,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `请求失败(${res.status})`);
    if (!wbSession) { wbSession = data.sessionId; localStorage.setItem('agent_wb_session', wbSession); }
    tip.remove();
    addMsg('assistant', data.result, data.steps, data.expert);
    // 本轮由语音发起 → 自动朗读回答（语音闭环）
    if (voiceTurn) { voiceTurn = false; speak(data.result); }
    // 消耗数值随会话增长（与截图「共消耗 ◇ 4.04」文案一致）
    const cost = W('#wbCost');
    if (cost) cost.textContent = '共消耗 ◇ ' + (4.04 + (W('#wbMessages').children.length / 2) * 0.02).toFixed(2);
  } catch (e) {
    tip.remove();
    addMsg('assistant', `⚠️ ${e.message}，请稍后重试。`);
  } finally {
    busy = false;
    W('#wbSend').disabled = false;
    syncSendBtn();
    W('#wbText').focus();
  }
}

const sendBtn = W('#wbSend');
function syncSendBtn() {
  if (sendBtn) sendBtn.classList.toggle('ready', !!W('#wbText').value.trim() && !busy);
}
sendBtn.onclick = () => {
  const v = W('#wbText').value;
  if (!v.trim()) {
    voiceToast('请先输入内容，或点击下方的推荐提问，也可以点 🎙 用语音说');
    W('#wbText').focus();
    return;
  }
  wbSend(v); // 真实发送：写入会话 → 后端 /api/chat → 展示回答与过程轨迹
};
W('#wbText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); wbSend(W('#wbText').value); }
});
W('#wbText').addEventListener('input', function () {
  this.style.height = 'auto'; this.style.height = Math.min(this.scrollHeight, 160) + 'px';
  syncSendBtn();
});
// 分类胶囊 / 推荐提问：逐字复用参考文案
document.querySelectorAll('.wb-cats button').forEach((b) => {
  b.onclick = () => { W('#wbText').value = b.textContent; W('#wbText').focus(); };
});
document.querySelectorAll('.wb-suggest button').forEach((b) => {
  b.onclick = () => wbSend(b.dataset.q);
});

// ---------- 附件 ----------
function renderAttachments() {
  const box = W('#wbAttachments');
  box.innerHTML = attachedFiles.map((f, i) =>
    `<span class="wb-attach-chip">📎 ${esc(f)}<b data-i="${i}" title="移除">✕</b></span>`).join('');
}
W('#wbAttachments').addEventListener('click', (e) => {
  const x = e.target.closest('b[data-i]');
  if (x) { attachedFiles.splice(Number(x.dataset.i), 1); renderAttachments(); }
});
W('#wbFile').addEventListener('change', (e) => {
  Array.from(e.target.files || []).forEach((f) => { if (!attachedFiles.includes(f.name)) attachedFiles.push(f.name); });
  e.target.value = '';
  renderAttachments();
  W('#wbText').focus();
});

// ---------- 模式 ----------
const MODE_LABEL = { auto: '自动', chat: '对话', task: '任务' };
function setMode(m) {
  activeMode = m || 'auto';
  localStorage.setItem('agent_mode', activeMode);
  const chip = W('#wbModeChip');
  if (activeMode === 'auto') { chip.textContent = ''; chip.classList.remove('on'); }
  else { chip.textContent = '模式：' + MODE_LABEL[activeMode] + ' ✕'; chip.classList.add('on'); }
}
W('#wbModeChip').onclick = () => { setMode('auto'); if (currentPanel === 'mode') renderPanel('mode'); };
W('#wbClear').onclick = () => { attachedFiles = []; renderAttachments(); W('#wbText').value = ''; W('#wbText').focus(); };
// 产物面板
W('#wbArtifacts').onclick = () => W('#wbArtifactsBox').classList.toggle('open');
W('#wbArtifactsBox').addEventListener('click', (e) => {
  const row = e.target.closest('[data-art]');
  if (row) { appendToText('@' + row.dataset.art + ' '); W('#wbArtifactsBox').classList.remove('open'); }
});

// ---------- ＋ 两级菜单 ----------
const POP_TITLES = {
  file: '添加文件', ref: '引用对话中的文件', mode: '模式',
  expert: '智能体', skill: '超级个体的工具', connector: '连接器',
};
const pop = W('#wbPop');
const panel = W('#wbPanel');

function panelHtml(key) {
  if (key === 'file') return `
    <div class="wb-panel-row" data-act="upload">⬆️ 上传本地文件 <span class="cv">›</span></div>
    <div class="wb-panel-label">从资料库选择</div>
    <div class="wb-panel-row" data-act="kb" data-val="课件知识库">📚 课件知识库<span class="tag">10 条</span></div>
    <div class="wb-panel-row" data-act="kb" data-val="超级个体经营资料">📁 超级个体经营资料<span class="tag">示例</span></div>
    <div class="wb-panel-hint">添加的文件将作为本轮对话上下文（文件名随消息一起发送）</div>`;
  if (key === 'ref') return `
    <div class="wb-panel-label">本会话文件</div>
    ${attachedFiles.length ? attachedFiles.map((f) => `<div class="wb-panel-row" data-act="ref" data-val="${esc(f)}">📎 ${esc(f)}<span class="cv">›</span></div>`).join('') : '<div class="wb-panel-hint">本会话暂无可引用的文件，可先在「添加文件」中上传或引用资料库。</div>'}`;
  if (key === 'mode') return `
    ${[['auto', '自动', '由系统判断对话或任务'], ['chat', '对话', 'ReAct 轻量问答'], ['task', '任务', 'Plan-and-Solve 规划执行']].map(([v, n, d]) => `
      <div class="wb-panel-row" data-act="mode" data-val="${v}"><span>◈ ${n}<span class="desc">${d}</span></span>${activeMode === v ? '<span class="check">✔</span>' : ''}</div>`).join('')}
    <div class="wb-panel-hint">选择「任务」后，消息将强制走 5 步规划与过程轨迹</div>`;
  if (key === 'expert') return `
    <div class="wb-panel-label">选择专家</div>
    <div class="wb-expert-list" id="wbExpertList"></div>
    <div class="wb-panel-label">我的智能体</div>
    <div class="wb-expert-list" id="wbAgentList"></div>
    <div class="wb-panel-label">添加智能体</div>
    <div class="wb-add-form">
      <input id="wbAgentName" placeholder="名称，如：招牌菜顾问" maxlength="30">
      <input id="wbAgentRole" placeholder="角色/专长，如：菜单与点单率分析" maxlength="40">
      <textarea id="wbAgentPrompt" rows="2" placeholder="人设提示词（可留空，自动生成）" maxlength="1000"></textarea>
      <button id="wbAgentAdd" type="button">添加</button>
    </div>
    <div class="wb-pop-hint">选中后，对话将以该专家 / 智能体人设作答</div>
    <button class="wb-new-session" id="wbNewSession" type="button">＋ 新会话</button>`;
  if (key === 'skill') return `
    <div class="wb-panel-label">超级个体的工具</div>
    ${TOOLS.map((t) => `<div class="wb-panel-row" data-act="skill" data-val="${esc(t.name)}"><span>⚡ ${esc(t.name)}<span class="desc">${esc(t.desc)}</span></span><span class="cv">›</span></div>`).join('')}
    <div class="wb-panel-hint">点击工具后，斜杠指令会写入输入框，可直接发送</div>`;
  return `
    <div class="wb-panel-label">可用连接器</div>
    ${['企业微信', '腾讯文档', '飞书', '金蝶云星空'].map((c) => `<div class="wb-panel-row" data-act="connector" data-val="${esc(c)}">🔌 ${esc(c)}<span class="tag">未连接（演示）</span></div>`).join('')}
    <div class="wb-panel-hint" id="wbConnHint">演示站点暂未接入外部连接器，点击可查看状态说明。</div>`;
}

function renderPanel(key) {
  currentPanel = key;
  W('#wbPanelTitle').textContent = POP_TITLES[key] || '';
  W('#wbPanelBody').innerHTML = panelHtml(key);
  panel.classList.add('open');
  document.querySelectorAll('.wb-menu-item').forEach((b) => {
    b.classList.toggle('on', b.dataset.panel === key);
    b.classList.toggle('open', b.dataset.panel === key);
  });
  if (key === 'expert') renderLists();
}
function closePanel() {
  currentPanel = null;
  panel.classList.remove('open');
  document.querySelectorAll('.wb-menu-item').forEach((b) => b.classList.remove('open'));
}
function openMenu(panelKey) {
  const r = W('#wbPlus').getBoundingClientRect();
  pop.style.left = Math.max(12, r.left - 10) + 'px';
  pop.style.top = Math.max(70, Math.min(window.innerHeight - 320, r.top - 300)) + 'px';
  panel.classList.toggle('flip', r.left + 206 + 284 > window.innerWidth - 12);
  pop.classList.add('open');
  if (panelKey) renderPanel(panelKey); else closePanel();
}
function closeMenu() { pop.classList.remove('open'); closePanel(); }

document.querySelectorAll('.wb-menu-item').forEach((b) => {
  b.onclick = (e) => {
    e.stopPropagation();
    // 点击已展开的项 → 收起；点击其他项 → 切换右侧面板（选中状态随之切换）
    if (currentPanel === b.dataset.panel) { closePanel(); b.classList.remove('open'); return; }
    renderPanel(b.dataset.panel);
  };
});
W('#wbPanelClose').onclick = (e) => { e.stopPropagation(); closePanel(); };
W('#wbPlus').onclick = (e) => {
  e.stopPropagation();
  if (pop.classList.contains('open')) { closeMenu(); return; }
  openMenu(null);
  renderLists();
};
// ✨ 快捷打开「技能 → 超级个体的工具」
W('#wbSpark').onclick = (e) => { e.stopPropagation(); openMenu('skill'); };
document.addEventListener('click', (e) => {
  if (pop.classList.contains('open') && !pop.contains(e.target) && e.target !== W('#wbPlus') && e.target !== W('#wbSpark')) closeMenu();
});

// ---------- 专家 / 自定义智能体 ----------
function setExpert(ex) {
  activeExpert = ex;
  if (ex) localStorage.setItem('agent_active_expert', JSON.stringify(ex));
  else localStorage.removeItem('agent_active_expert');
  const chip = W('#wbExpertChip');
  if (ex) { chip.innerHTML = `<b>${esc(ex.name)}</b> ✕`; chip.classList.add('on'); chip.title = '点击取消选择'; }
  else { chip.textContent = ''; chip.classList.remove('on'); }
  renderLists();
}
function renderLists() {
  const box = W('#wbExpertList');
  if (!box) return;
  box.innerHTML = '';
  EXPERTS.forEach((ex) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = ex.name;
    b.title = ex.role;
    if ((activeExpert && activeExpert.id === ex.id) || (!activeExpert && ex.id === 'default')) b.classList.add('on');
    b.onclick = () => { setExpert(ex.id === 'default' ? null : ex); closeMenu(); };
    box.appendChild(b);
  });
  const ab = W('#wbAgentList');
  if (!ab) return;
  ab.innerHTML = '';
  customAgents.forEach((a) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `${esc(a.name)}<span class="x">✕</span>`;
    b.title = a.role;
    if (activeExpert && activeExpert.id === 'agent:' + a.id) b.classList.add('on');
    b.onclick = (e) => {
      if (e.target.classList.contains('x')) { delAgent(a.id); return; }
      setExpert({ id: 'agent:' + a.id, name: a.name, role: a.role, prompt: a.prompt });
      closeMenu();
    };
    ab.appendChild(b);
  });
  if (!customAgents.length) ab.innerHTML = '<span style="font-size:11px;color:#98a2b3">暂无，可在下方添加</span>';
}
let customAgents = [];
async function loadAgents() {
  try {
    const r = await fetch(`/api/agents?deviceId=${encodeURIComponent(deviceId)}`);
    const d = await r.json();
    customAgents = d.agents || [];
  } catch { customAgents = []; }
  renderLists();
}
async function delAgent(id) {
  try {
    await fetch(`/api/agents/${id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId }) });
    if (activeExpert && activeExpert.id === 'agent:' + id) setExpert(null);
    await loadAgents();
  } catch (e) { alert('删除失败：' + e.message); }
}

// 右侧面板内表单与行点击（事件委托，面板重建后依然有效）
W('#wbPanelBody').addEventListener('click', async (e) => {
  const row = e.target.closest('[data-act]');
  if (row) {
    const act = row.dataset.act, val = row.dataset.val;
    if (act === 'upload') { W('#wbFile').click(); return; }
    if (act === 'kb' || act === 'ref') { appendToText('@' + val + ' '); closeMenu(); return; }
    if (act === 'mode') { setMode(val); renderPanel('mode'); return; }
    if (act === 'skill') { appendToText('/' + val + ' '); closeMenu(); return; }
    if (act === 'connector') {
      const h = W('#wbConnHint');
      if (h) h.textContent = `「${val}」当前为演示状态（未连接）。正式站点需在连接器管理中授权后使用。`;
      return;
    }
  }
  if (e.target.id === 'wbAgentAdd') {
    const name = W('#wbAgentName').value.trim();
    const role = W('#wbAgentRole').value.trim() || '自定义智能体';
    const prompt = W('#wbAgentPrompt').value.trim();
    if (!name) { alert('请填写智能体名称'); return; }
    try {
      const r = await fetch('/api/agents', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, name, role, prompt }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || '添加失败');
      await loadAgents();
      renderPanel('expert');
    } catch (err) { alert('添加失败：' + err.message); }
    return;
  }
  if (e.target.id === 'wbNewSession') {
    try {
      const r = await fetch('/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId }) });
      const d = await r.json();
      wbSession = d.id;
      localStorage.setItem('agent_wb_session', wbSession);
      W('#wbMessages').innerHTML = '';
      W('#wbSuggest').style.display = '';
      closeMenu();
    } catch { /* 失败不打断 */ }
  }
});
W('#wbExpertChip').onclick = () => setExpert(null);

// ---------- 语音功能：🎙 语音输入（Web Speech API）+ 🔊 回答朗读 ----------
let recognition = null;
let listening = false;
let speaking = false;
let voiceTurn = false;   // 本轮对话是否由语音发起（决定回答是否自动朗读）
let voiceBase = '';      // 开始聆听前输入框里已有的文字
let voiceGotText = false; // 本轮是否真的识别到了新语音文字
const micBtn = W('#wbMic');
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

function voiceToast(msg, ms = 3600) {
  let t = W('#wbVoiceToast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'wbVoiceToast';
    t.className = 'wb-voice-toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), ms);
}
function micReset() {
  listening = false; speaking = false;
  if (micBtn) {
    micBtn.classList.remove('listening', 'speaking');
    micBtn.textContent = '🎙';
    micBtn.title = '语音输入（点击开始 / 再点停止）';
  }
  W('#wbText').placeholder = '今天帮你做些什么？ @ 添加上下文，/调用技能与指令';
}
function startListening() {
  if (!SR) { voiceToast('⚠️ 当前浏览器不支持语音识别，请用 Edge / Chrome 打开，或手动输入'); return; }
  voiceBase = W('#wbText').value.trim();
  voiceGotText = false;
  try {
    recognition = new SR();
    recognition.lang = 'zh-CN';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (e) => {
      let finalT = '', interimT = '';
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalT += r[0].transcript; else interimT += r[0].transcript;
      }
      const t = W('#wbText');
      t.value = (voiceBase ? voiceBase + ' ' : '') + finalT + interimT;
      t.dispatchEvent(new Event('input'));
      if (finalT || interimT) voiceGotText = true;
    };
    recognition.onerror = (e) => {
      const map = {
        'not-allowed': '麦克风权限被拒绝，请在浏览器地址栏允许麦克风后重试',
        'no-speech': '没有听到声音，请靠近麦克风再试',
        'network': '语音识别服务连接失败，请检查网络或手动输入',
        'audio-capture': '未检测到麦克风设备',
        'aborted': '语音已停止',
      };
      voiceToast('⚠️ ' + (map[e.error] || ('语音识别出错：' + e.error)));
      voiceTurn = false;
      voiceGotText = false;
      listening = false;
      try { recognition.abort(); } catch {}
      micReset();
    };
    recognition.onend = () => {
      // continuous 模式下静音会自动结束，只要仍在聆听就续接，直到用户点停止
      if (listening) { try { recognition.start(); } catch { micReset(); } }
      else micReset();
    };
    recognition.start();
    listening = true;
    voiceTurn = true;
    if (micBtn) {
      micBtn.classList.add('listening');
      micBtn.textContent = '🔴';
      micBtn.title = '正在聆听，点击停止';
    }
    W('#wbText').placeholder = '正在聆听… 说完点击红色按钮停止，识别文字会自动填入输入框';
    voiceToast('🎙 语音已开启，请说话；说完点红色按钮停止');
  } catch (err) {
    voiceToast('⚠️ 无法启动语音：' + err.message);
    micReset();
  }
}
function stopListening() {
  listening = false;
  try { if (recognition) recognition.stop(); } catch {}
  micReset();
  const text = W('#wbText').value.trim();
  // 停止只做停止：识别文字留在输入框，必须点「↑ 发送」才会发出
  if (voiceGotText && text) {
    voiceToast('✔ 已停止语音，识别内容已填入输入框；点 ↑ 发送才会发出');
  } else {
    voiceToast('已停止语音，可继续输入或点 ↑ 发送');
  }
  syncSendBtn();
  W('#wbText').focus();
}
function speak(text) {
  if (!('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text || '').slice(0, 600));
    u.lang = 'zh-CN'; u.rate = 1; u.pitch = 1;
    u.onend = micReset;
    u.onerror = micReset;
    speaking = true;
    if (micBtn) {
      micBtn.classList.add('speaking');
      micBtn.textContent = '🔊';
      micBtn.title = '正在朗读，点击停止';
    }
    window.speechSynthesis.speak(u);
  } catch (e) { micReset(); }
}
function stopSpeaking() {
  try { window.speechSynthesis.cancel(); } catch {}
  micReset();
  voiceToast('已停止朗读');
}
if (micBtn) {
  micBtn.title = '语音输入（点击开始 / 再点停止）';
  micBtn.onclick = (e) => {
    e.preventDefault();
    if (speaking) { stopSpeaking(); return; }
    if (listening) { stopListening(); return; }
    startListening();
  };
}

// 参考页静态元素：选择分组 / 默认权限（麦克风已改为真实语音功能）
['wbGroup', 'wbPerm'].forEach((id) => {
  const el = W('#' + id); if (el) el.addEventListener('click', (e) => e.preventDefault());
});
// 初始化
setExpert(activeExpert);
setMode(activeMode);
renderAttachments();
syncSendBtn();
loadAgents();
