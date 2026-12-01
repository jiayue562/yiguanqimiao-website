/* ============================================================
   api.js —— 本地 API 层（1:1 还原 http://106.55.19.119 的 Express 后端）
   ------------------------------------------------------------
   原站为 Express 服务端 + 离线规则引擎（/api/health: llmEnabled=false）。
   本文件以 window.fetch 包装拦截 /api/*，映射到 localStorage 实现：
     · /api/health          → { ok, llm:false, time }
     · /api/sessions        → 会话列表 / 新建（GET/POST/DELETE）
     · /api/tasks           → 任务列表（GET）
     · /api/agents          → 自定义智能体 CRUD（GET/POST/DELETE）
     · /api/chat            → chat/task 双模式，steps 与回答文案逐字还原
   所有响应字段与原站实测契约一致，wb.js 一行未改。
   ============================================================ */
(() => {
  const _origFetch = window.fetch.bind(window);

  /* ---------------- 存储层（localStorage，deviceId 隔离） ---------------- */
  const KEY = {
    sessions: 'wzbrain.sessions',
    messages: 'wzbrain.messages',
    tasks: 'wzbrain.tasks',
    agents: 'wzbrain.agents',
    seq: 'wzbrain.seq',
  };
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function nowISO() { return new Date().toISOString(); }
  function nowDB() {
    // 原站返回 "2026-11-26 09:05:20" 格式（本地时间）
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  function read(name) {
    try { const v = JSON.parse(localStorage.getItem(name) || '[]'); return Array.isArray(v) ? v : []; }
    catch (e) { return []; }
  }
  function write(name, arr) {
    try { localStorage.setItem(name, JSON.stringify(arr)); return true; }
    catch (e) { throw new Error('浏览器存储空间已满，无法保存数据。请删除部分历史会话后重试。'); }
  }
  function nextId() {
    const n = (Number(localStorage.getItem(KEY.seq) || 1)) || 1;
    localStorage.setItem(KEY.seq, String(n + 1));
    return n;
  }

  /* ---------------- 离线规则引擎（逐字还原原站课件知识库） ---------------- */
  const DEFAULT_ANSWER =
    '我是龙龟智能体，基于「智能体 = 灵魂层 × 技术层」框架构建。当前处于离线演示模式（未接入 LLM），我已内置课件核心知识：总公式、灵魂层三要素、技术层八项组件、RAG、三种范式、三大协议、六步 MVP、95/5 闸门等。\n\n' +
    '你可以问我：\n' +
    '· 智能体的总公式是什么？\n' +
    '· 灵魂层为什么重要？\n' +
    '· ReAct 和 Plan-and-Solve 怎么选？\n' +
    '· 六步 MVP 是哪六步？';

  // [关键词, 条目名, 原文] —— 关键词命中即检索到该条
  const KB = [
    [/MCP|协议|连接/i, '技术层八项', '技术层八项组件分四组：认知组（模型=把模糊目标拆成有序动作；记忆=工作记忆+长期记忆；知识库=懂企业流程产品定价）；供给组（上下文工程=此刻该看的那三页，防上下文腐蚀，追求高信号密度；工作流=读取→判断→执行→记录→衡量闭环）；行动组（Skills=把有效步骤固化为版本化技能文件；工具=真正动手执行器；MCP=统一协议接入企业真实系统）。缺任何一项不是效果差一点，是链路断一节。'],
    [/RAG|检索|知识库/i, 'RAG', 'RAG（检索增强生成）：模型生成回答前，先从外部知识库检索最相关信息作为上下文一同交给模型——从闭卷考试变开卷考试。突破内置知识局限：知识可外挂、可更新、可溯源。检索质量决定答案质量：资料没切好没排好序，开卷也会翻错页。'],
    [/95|闸门|终决|红线/i, '95/5闸门', '95/5 落地闸门：95% 交给系统与流程，5% 留给人终决——经营类（涨价/品牌定价/换供应商/淘汰品类）、组织类（招聘裁员/人事变动/大额支出）、底线类（合规/食安/品牌声誉相关的一切）。不是 AI 做不到，是我们不让它做。'],
    [/ReAct|Plan-and-Solve|Reflection|三种范式/i, '三种范式', '三种经典范式：ReAct（Thought→Action→Observation 走一步看一步，动态纠错强，缺全局长远规划）；Plan-and-Solve（先规划后执行，复杂任务目标一致性高，环境变化时不如 ReAct 灵活）；Reflection（执行→反思→优化，评审员挑错再改稿，能发现事实错误/逻辑漏洞，多一轮成本）。三者按任务性质选用，不是互相替代。'],
    [/MVP/i, '六步MVP', '六步 MVP：①确认地基完工（字段齐全/公式可算/责任挂载）；②选最小切口（高频、可逆、因果清晰）；③闭环反复运转积累事件迹；④触发技能化（回溯提炼有效步骤生成版本化技能文件）；⑤灰度放开智能体中心型动作（不可逆动作仍须人工审批）；⑥接入营收/成本链路。判断真变强的标准：人工干预率持续下降。'],
    [/A2A|ANP/i, '三大协议', '三大协议：MCP（智能体↔工具与外部数据，手能伸到哪里）；A2A（Agent-to-Agent 点对点网状协作，核心是任务 Task 与工件 Artifact，避免中央协调器单点故障）；ANP（智能体在网络中的发现与互操作）。只有 MCP 没有 A2A，多智能体只能靠中心节点调度——节点一挂全场停摆。'],
  ];
  function retrieve(q) {
    const hits = [];
    for (const [re, title, text] of KB) {
      if (re.test(q) && !hits.some(h => h.title === title)) hits.push({ title, text });
    }
    return hits;
  }
  function chatAnswer(message) {
    const hits = retrieve(message);
    if (!hits.length) return { answer: DEFAULT_ANSWER, count: 0 };
    const parts = hits.map(h => `【${h.title}】${h.text}`);
    const answer = '关于你的问题，从课件知识库检索到这些内容：\n\n' + parts.join('\n\n') +
      '\n\n结论先说：以上为课件原文要点。如需展开某一条，直接告诉我条目名。（当前为离线演示模式：未配置 LLM，回答由内置规则引擎生成）';
    return { answer, count: hits.length };
  }

  /* ---------------- 任务规划器（逐字还原原站 5 步 + 自检） ---------------- */
  const PLAN_STEPS = [
    ['目标澄清与口径确认', '目标澄清与口径确认：把模糊目标转成可验证的验收口径，明确时间/范围/责任人（依据内置课件知识与通用工作流完成要点，离线模式）'],
    ['现状盘点（读取）', '现状盘点（读取）：收集与目标相关的数据与已有流程，找最小切口（高频、可逆、因果清晰）（依据内置课件知识与通用工作流完成要点，离线模式）'],
    ['方案拆解（判断→执行）', null], // 依目标动态填
    ['小闭环试跑与记录', '小闭环试跑与记录：先跑一轮完整闭环，记录事件迹与偏差（依据内置课件知识与通用工作流完成要点，离线模式）'],
    ['复盘与技能化', '复盘与技能化：回溯提炼有效步骤固化为技能文件；不可逆动作保留人工审批（95/5 闸门）（依据内置课件知识与通用工作流完成要点，离线模式）'],
  ];
  function buildTask(goal) {
    const plan = PLAN_STEPS.map(([title, detail]) => ({
      title,
      detail: detail === null
        ? `方案拆解（判断→执行）：围绕「${goal}」拆成 2-5 个有序动作，标出每步责任人与检查点（依据内置课件知识与通用工作流完成要点，离线模式）`
        : detail,
      status: 'done',
    }));
    const steps = [
      { title: '任务理解与规划', status: 'done', detail: '已拆解为 5 步（离线模式·内置规划器）' },
      ...plan.map(p => ({ title: p.title, status: 'done', detail: p.detail })),
      { title: 'Reflection 自检', status: 'done', detail: '自检通过，无事实错误与逻辑漏洞' },
    ];
    const result = `任务「${goal}」执行完成。各步骤要点：\n\n` +
      plan.map((p, i) => `${i + 1}. ${p.detail}`).join('\n');
    return { plan, steps, result };
  }

  /* ---------------- 响应工具 ---------------- */
  function jsonRes(data, status) {
    return new Response(JSON.stringify(data), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  }
  function errRes(msg, status) { return jsonRes({ error: msg }, status || 400); }
  async function readBody(opt) { try { return JSON.parse((opt && opt.body) || '{}'); } catch (e) { return {}; } }

  /* ---------------- 路由 ---------------- */
  async function handleChat(body) {
    const message = String(body.message || '').trim();
    if (!message) return errRes('消息内容不能为空。');
    const mode = body.mode === 'task' || (/^任务[：:]/.test(message)) ? 'task' : 'chat';
    const expertName = body.expert && body.expert.name ? body.expert.name : '龙龟智能体';

    // 会话：无则新建，标题取消息前 16 字
    let sess = body.sessionId ? read(KEY.sessions).find(s => s.id === body.sessionId) : null;
    if (!sess) {
      sess = { id: uid(), title: message.slice(0, 16), created_at: nowDB(), updated_at: nowDB() };
      const all = read(KEY.sessions); all.push(sess); write(KEY.sessions, all);
    }
    // 用户消息落库
    const msgs = read(KEY.messages);
    msgs.push({ id: uid(), session_id: sess.id, role: 'user', content: message, created_at: nowDB() });
    write(KEY.messages, msgs);

    let taskId = null, result, steps;
    if (mode === 'task') {
      const goal = message.replace(/^任务[：:]\s*/, '');
      const t = buildTask(goal);
      const tasks = read(KEY.tasks);
      const row = {
        id: nextId(), session_id: sess.id, goal,
        plan: t.plan, status: 'done', result: t.result, created_at: nowDB(),
      };
      tasks.push(row); write(KEY.tasks, tasks);
      taskId = row.id;
      steps = t.steps; result = t.result;
    } else {
      const r = chatAnswer(message);
      steps = [
        { title: '意图理解', status: 'done', detail: '对话模式' },
        { title: '知识检索', status: 'done', detail: `命中 ${r.count} 条课件知识` },
        { title: '离线回答', status: 'done', detail: '（当前为离线演示模式：未配置 LLM，回答由内置规则引擎生成）' },
      ];
      result = r.answer;
    }
    const am = read(KEY.messages);
    am.push({ id: uid(), session_id: sess.id, role: 'assistant', content: result, steps, created_at: nowDB() });
    write(KEY.messages, am);
    sess.updated_at = nowDB();
    const sa = read(KEY.sessions); const sr = sa.find(s => s.id === sess.id);
    if (sr) { sr.updated_at = nowDB(); write(KEY.sessions, sa); }

    return jsonRes({
      sessionId: sess.id, taskId, mode, steps, result,
      llmEnabled: false, model: body.model || 'Auto', expert: expertName,
    });
  }

  async function handle(url, opt) {
    const u = url.split('?')[0];
    const method = ((opt && opt.method) || 'GET').toUpperCase();
    const body = await readBody(opt);

    if (u === '/api/health' && method === 'GET')
      return jsonRes({ ok: true, llm: false, time: nowISO() });

    if (u === '/api/chat' && method === 'POST') return handleChat(body);

    if (u === '/api/sessions') {
      if (method === 'POST') {
        const row = { id: uid(), title: '新会话', created_at: nowDB(), updated_at: nowDB() };
        const all = read(KEY.sessions); all.push(row); write(KEY.sessions, all);
        return jsonRes({ id: row.id });
      }
      if (method === 'GET') return jsonRes({ sessions: read(KEY.sessions) });
    }
    const mDelS = u.match(/^\/api\/sessions\/([^/]+)$/);
    if (mDelS && method === 'DELETE') {
      const id = decodeURIComponent(mDelS[1]);
      write(KEY.sessions, read(KEY.sessions).filter(s => s.id !== id));
      write(KEY.messages, read(KEY.messages).filter(m => m.session_id !== id));
      return jsonRes({ ok: true });
    }
    const mMsgs = u.match(/^\/api\/sessions\/([^/]+)\/messages$/);
    if (mMsgs && method === 'GET') {
      const id = decodeURIComponent(mMsgs[1]);
      return jsonRes({ messages: read(KEY.messages).filter(m => m.session_id === id) });
    }

    if (u === '/api/tasks' && method === 'GET') return jsonRes({ tasks: read(KEY.tasks) });

    if (u === '/api/agents') {
      if (method === 'GET') return jsonRes({ agents: read(KEY.agents) });
      if (method === 'POST') {
        const name = String(body.name || '').trim();
        if (!name) return errRes('名称不能为空');
        const row = {
          id: nextId(), name,
          role: String(body.role || '自定义智能体').trim(),
          prompt: String(body.prompt || '').trim(),
          created_at: nowDB(),
        };
        const all = read(KEY.agents); all.push(row); write(KEY.agents, all);
        return jsonRes({ id: row.id });
      }
    }
    const mDelA = u.match(/^\/api\/agents\/([^/]+)$/);
    if (mDelA && method === 'DELETE') {
      const id = Number(decodeURIComponent(mDelA[1]));
      const all = read(KEY.agents);
      if (!all.some(a => a.id === id)) return errRes('Not found', 404);
      write(KEY.agents, all.filter(a => a.id !== id));
      return jsonRes({ ok: true });
    }

    return errRes('Not found', 404);
  }

  /* ---------------- fetch 拦截：仅 /api/ 前缀，其余透传 ---------------- */
  window.fetch = async function (url, opt) {
    if (typeof url === 'string' && url.indexOf('/api/') === 0) {
      try { return await handle(url, opt); }
      catch (e) { return errRes((e && e.message) || String(e), 500); }
    }
    return _origFetch(url, opt);
  };
})();
