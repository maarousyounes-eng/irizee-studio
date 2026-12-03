// Appels Gemini — à n'importer que depuis du code serveur (routes API).
import { AsyncLocalStorage } from "node:async_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
export const MODELS = {
  flash: "gemini-3.1-flash-image",
  pro: "gemini-3-pro-image",
  vision: "gemini-3.1-pro-preview",
  text: "gemini-3-flash-preview",
};

export type Part = { text: string } | { inline_data: { mime_type: string; data: string } };

export const imgPart = (buf: Buffer | Uint8Array, mime: string): Part => ({
  inline_data: { mime_type: mime, data: Buffer.from(buf).toString("base64") },
});

// Contexte du journal : qui appelle, pour quelle image. Posé par les routes / la génération.
export interface AiCtx { sb: SupabaseClient; userId: string; shootId?: string | null; imageId?: string | null }
const als = new AsyncLocalStorage<AiCtx>();
export const withAiCtx = <T>(ctx: AiCtx, fn: () => Promise<T>) => als.run(ctx, fn);

// ---------- Plafond de dépense (vérifié avant chaque appel payant) ----------
// Montants en euros, réglables par variable d'environnement. Le mois et le jour
// s'appliquent à toute l'équipe (admin compris) ; le plafond par personne ne
// s'applique pas à l'admin. Lecture via la fonction ai_spend (migration 021).
const envEur = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};
const BUDGET = {
  month: envEur("STUDIO_MONTHLY_BUDGET_EUR", 400),
  day: envEur("STUDIO_DAILY_BUDGET_EUR", 80),
  userDay: envEur("STUDIO_USER_DAILY_BUDGET_EUR", 25),
};
type Spend = { month_eur: number; day_eur: number; user_day_eur: number; is_admin: boolean };
const spendCache = new Map<string, { at: number; v: Spend }>();

export class BudgetError extends Error {
  status = 429;
}

async function assertBudget() {
  const c = als.getStore();
  if (!c?.userId) return; // appel hors contexte : ni journalisé ni contrôlable
  let v = spendCache.get(c.userId);
  if (!v || Date.now() - v.at > 20_000) {
    const { data, error } = await c.sb.rpc("ai_spend", { p_user: c.userId });
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row) {
      // Fonction absente ou erreur : on laisse passer pour ne pas bloquer l'outil, mais on le signale
      console.error("[budget] lecture de la dépense impossible :", error?.message ?? "aucune ligne");
      return;
    }
    v = { at: Date.now(), v: { month_eur: Number(row.month_eur), day_eur: Number(row.day_eur), user_day_eur: Number(row.user_day_eur), is_admin: !!row.is_admin } };
    spendCache.set(c.userId, v);
  }
  const s = v.v;
  if (s.month_eur >= BUDGET.month) throw new BudgetError(`Plafond IA du mois atteint (${s.month_eur.toFixed(0)} € / ${BUDGET.month} €). Un administrateur peut le relever (STUDIO_MONTHLY_BUDGET_EUR).`);
  if (s.day_eur >= BUDGET.day) throw new BudgetError(`Plafond IA du jour atteint pour l'équipe (${s.day_eur.toFixed(0)} € / ${BUDGET.day} €). Réessaie demain.`);
  if (!s.is_admin && s.user_day_eur >= BUDGET.userDay) throw new BudgetError(`Ta limite IA du jour est atteinte (${s.user_day_eur.toFixed(0)} € / ${BUDGET.userDay} €). Réessaie demain.`);
}

// Tarifs estimés (USD) — À VÉRIFIER sur la facture Google AI Studio ; les jetons réels sont aussi enregistrés.
const USD_EUR = 0.92;
const IMAGE_USD: Record<string, Record<string, number>> = {
  [MODELS.pro]: { "1K": 0.134, "2K": 0.134, "4K": 0.24 },
  [MODELS.flash]: { "1K": 0.067, "2K": 0.101, "4K": 0.151 },
};
const TOKEN_USD_PER_M: Record<string, [number, number]> = {
  [MODELS.vision]: [2, 12], [MODELS.text]: [0.5, 3], [MODELS.pro]: [2, 12], [MODELS.flash]: [0.5, 3],
};
function estimateEur(model: string, size: string | undefined, usage: any, imagesOut: number) {
  const [pin, pout] = TOKEN_USD_PER_M[model] ?? [1, 6];
  let usd = ((usage?.promptTokenCount ?? 0) * pin) / 1e6;
  if (imagesOut > 0) usd += imagesOut * (IMAGE_USD[model]?.[size ?? "1K"] ?? 0.134);
  else usd += (((usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0)) * pout) / 1e6;
  return Math.round(usd * USD_EUR * 10000) / 10000;
}
async function logCall(row: { purpose: string; model: string; status: string; http?: number; ms: number; usage?: any; imagesOut?: number; size?: string; note?: string; cost?: number }) {
  const c = als.getStore();
  if (!c) return;
  try {
    await c.sb.from("ai_calls").insert({
      user_id: c.userId, shoot_id: c.shootId ?? null, image_id: c.imageId ?? null,
      purpose: row.purpose, model: row.model, status: row.status, http_status: row.http ?? null, duration_ms: row.ms,
      input_tokens: row.usage?.promptTokenCount ?? null, output_tokens: row.usage?.candidatesTokenCount ?? null,
      images_out: row.imagesOut ?? 0, size: row.size ?? null,
      cost_eur: row.status === "ok" ? (row.cost ?? estimateEur(row.model, row.size, row.usage, row.imagesOut ?? 0)) : 0,
      note: row.note?.slice(0, 200) ?? null,
    });
  } catch { /* le journal ne doit jamais bloquer une génération */ }
}

// ---------- OpenAI (moteur d'image au choix) ----------
const OPENAI_EUR_PER_IMAGE = 0.2; // estimation : à comparer avec la facture OpenAI
let openaiModel: { name: string; at: number } | null = null;

/** Modèle d'image OpenAI le plus récent disponible sur le compte (sauf OPENAI_IMAGE_MODEL). */
export async function resolveOpenAIModel(key: string): Promise<string> {
  if (process.env.OPENAI_IMAGE_MODEL) return process.env.OPENAI_IMAGE_MODEL;
  if (openaiModel && Date.now() - openaiModel.at < 3600_000) return openaiModel.name;
  const res = await fetch("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) });
  const j = await res.json();
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${JSON.stringify(j).slice(0, 200)}`);
  const ids: string[] = (j.data ?? []).map((m: { id: string }) => m.id);
  const ver = (id: string) => (id.match(/(\d+(?:\.\d+)?)/)?.[1] ?? "0").split(".").map(Number).reduce((a, n, i) => a + n / 10 ** (i * 2), 0);
  const cands = ids.filter((id) => /^gpt-image/i.test(id) && !/mini/i.test(id) && !/\d{4}-\d{2}-\d{2}/.test(id)).sort((a, b) => ver(b) - ver(a));
  if (!cands.length) throw new Error("Aucun modèle d'image OpenAI disponible sur ce compte");
  openaiModel = { name: cands[0], at: Date.now() };
  return cands[0];
}

/** Meilleur modèle de TEXTE OpenAI du compte (le plus récent « gpt-N », hors mini / nano / audio / image). */
let openaiText: { name: string; at: number } | null = null;
async function resolveOpenAITextModel(key: string): Promise<string> {
  if (process.env.OPENAI_TEXT_MODEL) return process.env.OPENAI_TEXT_MODEL;
  if (openaiText && Date.now() - openaiText.at < 3600_000) return openaiText.name;
  const res = await fetch("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) });
  const j = await res.json();
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${JSON.stringify(j).slice(0, 200)}`);
  const ids: string[] = (j.data ?? []).map((m: { id: string }) => m.id);
  const ver = (id: string) => (id.match(/^gpt-(\d+(?:\.\d+)?)/)?.[1] ?? "0").split(".").map(Number).reduce((a, n, i) => a + n / 10 ** (i * 2), 0);
  const cands = ids.filter((id) => /^gpt-\d/i.test(id) && !/mini|nano|audio|realtime|image|search|tts|transcribe|codex|chat-latest|pro|oss|instruct|\d{4}-\d{2}-\d{2}/i.test(id))
    .sort((a, b) => ver(b) - ver(a) || a.length - b.length);
  openaiText = { name: cands[0] ?? "gpt-4o", at: Date.now() };
  return openaiText.name;
}

/** Texte (et lecture d'images) via OpenAI, au format de réponse Gemini : sert de relais quand Gemini n'a plus de crédit. */
async function callOpenAIText(parts: Part[], o: { purpose?: string; json?: boolean; timeoutMs?: number; signal?: AbortSignal }) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY manquante côté serveur");
  const name = await resolveOpenAITextModel(key);
  const content = parts.map((p) => ("text" in p ? { type: "text", text: p.text } : { type: "image_url", image_url: { url: `data:${p.inline_data.mime_type};base64,${p.inline_data.data}` } }));
  const t0 = Date.now();
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: name, messages: [{ role: "user", content }], ...(o.json ? { response_format: { type: "json_object" } } : {}) }),
    signal: o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs ?? 120_000)]) : AbortSignal.timeout(o.timeoutMs ?? 120_000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    await logCall({ purpose: o.purpose ?? "autre", model: name, status: "error", http: res.status, ms: Date.now() - t0, note: JSON.stringify(j).slice(0, 150) });
    throw new Error(`OpenAI ${res.status}: ${JSON.stringify(j).slice(0, 300)}`);
  }
  const text = String(j.choices?.[0]?.message?.content ?? "");
  const u = j.usage ?? {};
  // estimation : 2,5 $ / M en entrée, 10 $ / M en sortie
  await logCall({ purpose: o.purpose ?? "autre", model: name, status: "ok", ms: Date.now() - t0, note: "relais OpenAI", cost: ((u.prompt_tokens ?? 0) * 2.5 + (u.completion_tokens ?? 0) * 10) / 1e6 * 0.92 });
  return { candidates: [{ content: { parts: [{ text }] } }] };
}

async function fitAspect(buf: Buffer, aspect?: string) {
  if (!aspect) return buf;
  const [aw, ah] = aspect.split(":").map(Number);
  if (!aw || !ah) return buf;
  const m = await sharp(buf).metadata();
  const w = m.width ?? 0, h = m.height ?? 0;
  if (!w || !h) return buf;
  const target = aw / ah;
  let cw = w, ch = h;
  if (w / h > target) cw = Math.round(h * target); else ch = Math.round(w / target);
  return sharp(buf).extract({ left: Math.floor((w - cw) / 2), top: Math.floor((h - ch) / 2), width: cw, height: ch }).png().toBuffer();
}

/** Appel OpenAI (édition d'image avec références) ; renvoie une réponse au format Gemini pour que le reste du code ne change pas. */
async function callOpenAI(model: string, parts: Part[], o: { purpose?: string; aspect?: string; timeoutMs?: number; signal?: AbortSignal; mask?: Buffer; noFit?: boolean; quality?: "low" | "medium" | "high" }) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY manquante côté serveur");
  const name = model === "openai:auto" ? await resolveOpenAIModel(key) : model.slice(7);
  const basePrompt = parts.filter((p): p is { text: string } => "text" in p).map((p) => p.text).join("\n\n");
  const imgs = parts.filter((p): p is { inline_data: { mime_type: string; data: string } } => "inline_data" in p).slice(0, 16);
  const [aw, ah] = (o.aspect ?? "1:1").split(":").map(Number);
  const r = aw && ah ? aw / ah : 1;
  const size = r > 1.2 ? "1536x1024" : r < 0.83 ? "1024x1536" : "1024x1024";
  let lastErr: Error = new Error("Erreur OpenAI");
  for (let attempt = 0; attempt < 2; attempt++) {
    const t0 = Date.now();
    const fd = new FormData();
    const prompt = basePrompt;
    fd.append("model", name); fd.append("prompt", prompt); fd.append("size", size); fd.append("quality", o.quality ?? "high"); fd.append("n", "1");
    // Masque : zone transparente = seule zone que le modèle a le droit de modifier dans la PREMIÈRE image (même taille qu'elle)
    if (o.mask && imgs.length) fd.append("mask", new Blob([new Uint8Array(o.mask)], { type: "image/png" }), "mask.png");
    imgs.forEach((p, k) => fd.append("image[]", new Blob([new Uint8Array(Buffer.from(p.inline_data.data, "base64"))], { type: p.inline_data.mime_type }), `ref${k}.${p.inline_data.mime_type.includes("png") ? "png" : "jpg"}`));
    let res: Response;
    try {
      // Sans image de référence : création pure (l'endpoint « edits » exige au moins une image)
      res = await fetch(imgs.length ? "https://api.openai.com/v1/images/edits" : "https://api.openai.com/v1/images/generations", { method: "POST", headers: imgs.length ? { Authorization: `Bearer ${key}` } : { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: imgs.length ? fd : JSON.stringify({ model: name, prompt, size, quality: o.quality ?? "high", n: 1 }), signal: o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs ?? 240_000)]) : AbortSignal.timeout(o.timeoutMs ?? 240_000) });
    } catch (e) {
      await logCall({ purpose: o.purpose ?? "autre", model: name, status: "timeout", ms: Date.now() - t0, note: e instanceof Error ? e.message : "" });
      throw e;
    }
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      const b64: string | undefined = j.data?.[0]?.b64_json;
      if (!b64) { await logCall({ purpose: o.purpose ?? "autre", model: name, status: "ok", ms: Date.now() - t0, imagesOut: 0, note: "réponse sans image" }); return { candidates: [{ content: { parts: [] } }] }; }
      const out = o.noFit ? Buffer.from(b64, "base64") : await fitAspect(Buffer.from(b64, "base64"), o.aspect);
      await logCall({ purpose: o.purpose ?? "autre", model: name, status: "ok", ms: Date.now() - t0, imagesOut: 1, size, cost: o.quality === "low" ? 0.02 : o.quality === "medium" ? 0.06 : OPENAI_EUR_PER_IMAGE });
      return { candidates: [{ content: { parts: [{ inlineData: { mime_type: "image/png", data: out.toString("base64") } }] } }] };
    }
    await logCall({ purpose: o.purpose ?? "autre", model: name, status: "error", http: res.status, ms: Date.now() - t0, note: JSON.stringify(j).slice(0, 150) });
    lastErr = new Error(`OpenAI ${res.status}: ${JSON.stringify(j).slice(0, 300)}`);
    if (![429, 500, 502, 503, 504].includes(res.status)) throw lastErr;
    await new Promise((r2) => setTimeout(r2, 2000 * (attempt + 1)));
  }
  throw lastErr;
}

let geminiDownUntil = 0;

interface Opts { purpose?: string; image?: boolean; json?: boolean; aspect?: string; size?: string; timeoutMs?: number; signal?: AbortSignal; mask?: Buffer; noFit?: boolean; quality?: "low" | "medium" | "high" }

export async function gemini(model: string, parts: Part[], { purpose, image, json, aspect, size, timeoutMs, signal, mask, noFit, quality }: Opts = {}) {
  await assertBudget();
  if (model.startsWith("openai:")) return callOpenAI(model, parts, { purpose, aspect, timeoutMs, signal, mask, noFit, quality });
  // Textes (consigne, idées, contrôle…) : relais OpenAI si demandé, ou si Gemini n'a plus de crédit
  // Un seul fournisseur : les textes passent par OpenAI (sauf TEXT_ENGINE=gemini)
  if (!image && process.env.TEXT_ENGINE !== "gemini" && process.env.OPENAI_API_KEY) return callOpenAIText(parts, { purpose, json, timeoutMs, signal });
  if (!image) {
    // Gemini sans crédit : on passe directement par OpenAI pendant 10 minutes, sans le retenter à chaque appel
    if (geminiDownUntil > Date.now() && process.env.OPENAI_API_KEY) return callOpenAIText(parts, { purpose, json, timeoutMs, signal });
    try { return await geminiCall(model, parts, { purpose, image, json, aspect, size, timeoutMs, signal }); }
    catch (e) {
      if (e instanceof Error && /^Gemini (402|403|429)/.test(e.message) && process.env.OPENAI_API_KEY) {
        if (/^Gemini 402/.test(e.message)) geminiDownUntil = Date.now() + 10 * 60_000;
        return callOpenAIText(parts, { purpose, json, timeoutMs, signal });
      }
      throw e;
    }
  }
  return geminiCall(model, parts, { purpose, image, json, aspect, size, timeoutMs, signal });
}

async function geminiCall(model: string, parts: Part[], { purpose, image, json, aspect, size, timeoutMs, signal }: Opts = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY manquante côté serveur");
  const generationConfig: Record<string, unknown> = image
    ? {
        responseModalities: ["IMAGE", "TEXT"],
        ...(aspect || size ? { imageConfig: { ...(aspect ? { aspectRatio: aspect } : {}), ...(size ? { imageSize: size } : {}) } } : {}),
      }
    : json ? { responseMimeType: "application/json" } : {};
  const body = JSON.stringify({ contents: [{ parts }], generationConfig });
  let lastErr: Error = new Error("Erreur Gemini");
  const why = purpose ?? "autre";
  for (let attempt = 0; attempt < 3; attempt++) {
    const t0 = Date.now();
    let res: Response;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs ?? 270_000)]) : AbortSignal.timeout(timeoutMs ?? 270_000),
      });
    } catch (e) {
      // coupé (délai ou annulation) : Google a pu facturer l'appel, on le trace
      await logCall({ purpose: why, model, status: "timeout", ms: Date.now() - t0, size, note: e instanceof Error ? e.message : "" });
      throw e;
    }
    if (res.ok) {
      const j = await res.json();
      const n = ((j.candidates?.[0]?.content?.parts ?? []) as any[]).filter((x) => x.inlineData || x.inline_data).length;
      await logCall({ purpose: why, model, status: "ok", ms: Date.now() - t0, usage: j.usageMetadata, imagesOut: n, size: image ? size ?? "1K" : undefined, note: image && n === 0 ? noImageReason(j) : undefined });
      return j;
    }
    const txt = await res.text();
    await logCall({ purpose: why, model, status: "error", http: res.status, ms: Date.now() - t0, size, note: txt.slice(0, 150) });
    lastErr = new Error(`Gemini ${res.status}: ${txt.slice(0, 300)}`);
    if (![429, 500, 502, 503, 504].includes(res.status)) throw lastErr;
    await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
  }
  throw lastErr;
}

/** Pourquoi Gemini n'a rendu aucune image (filtre de sécurité, contenu bloqué, texte seul…). */
export function noImageReason(r: any): string {
  const block = r?.promptFeedback?.blockReason;
  const fin = r?.candidates?.[0]?.finishReason;
  const txt = firstText(r).trim().slice(0, 120);
  return [block && `bloqué (${block})`, fin && fin !== "STOP" && `fin : ${fin}`, txt && `message : ${txt}`].filter(Boolean).join(" · ") || "réponse vide";
}
export function firstText(r: any): string {
  return ((r.candidates?.[0]?.content?.parts ?? []) as any[]).filter((p) => p.text).map((p) => p.text).join("");
}
export function firstImage(r: any): Buffer | null {
  const p = ((r.candidates?.[0]?.content?.parts ?? []) as any[]).find((x) => x.inlineData || x.inline_data);
  const d = p && (p.inlineData || p.inline_data);
  return d ? Buffer.from(d.data, "base64") : null;
}
export function parseJson<T = any>(text: string): T {
  const v = JSON.parse(text.trim().replace(/^```json\s*|```$/g, ""));
  return Array.isArray(v) ? v[0] : v;
}
