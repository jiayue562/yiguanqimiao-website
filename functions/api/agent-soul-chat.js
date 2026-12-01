/* Pages Function：超级个体大脑 · 通用对话端点
 * POST /api/agent-soul-chat
 *   body: { message, model, history?, expert? }
 * 复用 _advisor/model.js 的云端 GLM 降级链（GLM → Workers AI → 兜底）。
 * Key 走 env.GLM_API_KEY（Cloudflare secret），不进代码、不进仓库。
 */
import { generate } from "./_advisor/model.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", ...CORS },
  });
}

/* 下拉框模型 → 云端 GLM 模型 ID 的映射。
 * 未知值一律落到免费 Flash，保证用户选任何项都能出结果。 */
function resolveModel(picked) {
  const MAP = {
    "Auto": "glm-4.7-flash",
    "GPT-4o": "glm-4.7-flash",
    "Claude-3.5": "glm-4.6",
    "DeepSeek-V3": "glm-4.5-flash",
    "Qwen-Plus": "glm-4.5-flash",
    "离线内置": "glm-4-flash-250414",
    "GLM-4.5-Flash": "glm-4.5-flash",
    "GLM-4.7-Flash": "glm-4.7-flash",
    "GLM-5.3-Flash": "glm-4.7-flash",
    "GLM-5.4": "glm-4.6",
  };
  if (MAP[picked]) return MAP[picked];
  if (typeof picked === "string" && /^glm-/i.test(picked)) return picked;
  return "glm-4.7-flash";
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

/* 供前端拉取真实可用的模型列表 */
export async function onRequestGet() {
  return json({
    ok: true,
    models: [
      { id: "Auto", label: "Auto · 自动选择" },
      { id: "GLM-4.7-Flash", label: "GLM-4.7-Flash · 免费" },
      { id: "GLM-4.5-Flash", label: "GLM-4.5-Flash · 免费" },
      { id: "GLM-4.6", label: "GLM-4.6 · 通用" },
      { id: "GLM-5.3-Flash", label: "GLM-5.3-Flash" },
      { id: "GLM-5.4", label: "GLM-5.4 · 旗舰" },
    ],
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const body = await request.json().catch(() => ({}));
    const message = String(body.message || "").trim();
    if (!message) return json({ ok: false, error: "消息不能为空" }, 400);

    const picked = String(body.model || "Auto");
    const model = resolveModel(picked);
    const history = Array.isArray(body.history) ? body.history.slice(-8) : [];
    const expert = body.expert && typeof body.expert.prompt === "string" ? body.expert.prompt : "";

    const messages = [];
    if (expert) messages.push({ role: "system", content: expert.slice(0, 1200) });
    for (const h of history) {
      const role = h.role === "user" ? "user" : "assistant";
      const content = String(h.content || "").slice(0, 1200);
      if (content) messages.push({ role, content });
    }
    messages.push({ role: "user", content: message.slice(0, 4000) });

    const gen = await generate(env, messages, {
      maxTokens: 1100,
      temperature: 0.4,
      modelOverride: model,
    });

    const text = gen.text;
    if (!text) {
      return json({
        ok: false,
        error: "云端模型暂不可用（" + (gen.tried || []).join(" | ").slice(0, 200) + "）",
        tier: gen.tier,
      }, 503);
    }

    return json({
      ok: true,
      result: text,
      model: gen.model || model,
      tier: gen.tier,
      picked,
      sessionId: body.sessionId || null,
    });
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e).slice(0, 300) }, 500);
  }
}
