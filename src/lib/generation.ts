import type { SupabaseClient } from "@supabase/supabase-js";
import { MODELS, gemini, imgPart, firstImage, firstText, noImageReason, parseJson, withAiCtx, type Part } from "./gemini";
import sharp from "sharp";
import { textZoneLine, maskEditPrompt, wantsPhoneUi, baAfterPrompt, baBeforePrompt, typeLine, REALISM_NATURAL, buildPrompt, correctionPrompt, qcPromptNoProduct, sizeLine, formatPrompt, interpretPrompt, localEditPrompt, LOCATE_PRODUCT_PROMPT, READ_LABEL_PROMPT, qcPrompt, variationHint, heroShotLine } from "./prompts";
import { normalizeSlides, normalizeCast, type Cast, type TypeParams } from "./visualTypes";
import { cropTo, cropWindow, type Box } from "./framing";
import { ensurePilotLook } from "./pilot";
import { factCheck } from "./facts";
import { makeBAComposite } from "./baComposite";
import { OPENAI_RATIOS, cropBoxFor, cropImage, pasteBack, sameSceneOutsideZone, unionZones, zoneFromBox, zonesFromBoxes, type CropBox, type Zone } from "./localedit";
import type { ImageRow, Product, QC } from "@/types";

const BUCKET = "studio";
const mimeOf = (path: string) => (path.endsWith(".png") ? "image/png" : path.endsWith(".webp") ? "image/webp" : "image/jpeg");

export async function download(sb: SupabaseClient, path: string) {
  const { data, error } = await sb.storage.from(BUCKET).download(path);
  if (error || !data) throw new Error(`Fichier introuvable : ${path}`);
  return { buf: Buffer.from(await data.arrayBuffer()), mime: mimeOf(path) };
}

export async function loadProduct(sb: SupabaseClient, id: string): Promise<{ product: Product; imagePaths: string[] }> {
  const { data, error } = await sb.from("products").select("*, product_images(path, position)").eq("id", id).single();
  if (error || !data) throw new Error("Produit introuvable");
  const paths = [...(data.product_images ?? [])].sort((a: any, b: any) => a.position - b.position).map((i: any) => i.path);
  if (!paths.length) throw new Error("Ce produit n'a pas de photo");
  return { product: data as Product, imagePaths: paths };
}

export async function brandRules(sb: SupabaseClient): Promise<string[]> {
  const [{ data }, taste] = await Promise.all([sb.rpc("get_brand_rules"), brandTaste(sb)]);
  return [...((data as string[]) ?? []), ...(taste.hate ? [`The brand never wants: ${taste.hate.replace(/\n+/g, "; ")}`] : [])];
}

/** DA de marque : ce que le client adore et ce qu'il refuse (écrit une fois, appliqué partout). */
export async function brandTaste(sb: SupabaseClient): Promise<{ love: string; hate: string }> {
  try {
    const { data } = await sb.from("brand_kit").select("da_love, da_hate, learned_love, learned_hate").eq("id", 1).single();
    // ce que le client a écrit + ce que la plateforme a appris de ses choix
    const join = (written: unknown, learned: unknown) => [String(written ?? "").trim(), ...((learned as string[] | null) ?? [])].filter(Boolean).join("\n").slice(0, 1400);
    return { love: join(data?.da_love, data?.learned_love), hate: join(data?.da_hate, data?.learned_hate) };
  } catch { return { love: "", hate: "" }; }
}

/** Quota mensuel d'images (l'admin est illimité). */
export async function checkQuota(sb: SupabaseClient, userId: string, needed = 1) {
  const { data: profile } = await sb.from("profiles").select("role, monthly_quota").eq("id", userId).single();
  if (!profile) throw new Error("Profil introuvable");
  if (profile.role === "admin") return;
  const since = new Date(); since.setUTCDate(1); since.setUTCHours(0, 0, 0, 0);
  const { data } = await sb.from("usage_events").select("units").eq("user_id", userId).gte("created_at", since.toISOString());
  const used = (data ?? []).reduce((n: number, r: any) => n + r.units, 0);
  if (used + needed > profile.monthly_quota) throw new Error(`Quota mensuel atteint (${used}/${profile.monthly_quota} images). Demande à un administrateur de l'augmenter.`);
}

export const ANALYSIS_SEP = "\n\n---\n\n";

export async function analyzeInspirations(sb: SupabaseClient, paths: string[], prompt: string) {
  const out = await Promise.all(paths.map(async (p) => {
    const f = await download(sb, p);
    return firstText(await gemini(MODELS.text, [{ text: prompt }, imgPart(f.buf, f.mime)], { purpose: "analyse inspiration" })).trim();
  }));
  return out.join(ANALYSIS_SEP);
}



type Img = { buf: Buffer; mime: string };

/** Moteur d'image unique : OpenAI (génération, corrections, étiquette, formats). Les textes et le contrôle restent sur Gemini. */
export const IMAGE_MODEL = "openai:auto";

/**
 * Floute les visages des images d'inspiration quand on utilise un mannequin :
 * le modèle d'image ne peut alors plus mélanger le visage de l'inspiration avec celui du mannequin.
 */
async function blurFaces(img: Img): Promise<Img> {
  try {
    const r = await gemini(MODELS.text, [{ text: 'Find every human face (forehead to chin, including hair line) in this image. Return JSON only: {"faces": [[ymin, xmin, ymax, xmax], ...]} with integer coordinates from 0 to 1000; empty list if none.' }, imgPart(img.buf, img.mime)], { purpose: "floutage visage inspiration", json: true, timeoutMs: 25_000 });
    const boxes = (parseJson<{ faces?: number[][] }>(firstText(r)).faces ?? []).filter((b) => Array.isArray(b) && b.length === 4);
    if (!boxes.length) return img;
    const meta = await sharp(img.buf).metadata();
    const W = meta.width ?? 0, H = meta.height ?? 0;
    if (!W || !H) return img;
    const layers = await Promise.all(boxes.slice(0, 6).map(async ([y0, x0, y1, x1]) => {
      const pad = 0.08;
      const left = Math.max(0, Math.round((x0 / 1000 - pad) * W)), top = Math.max(0, Math.round((y0 / 1000 - pad) * H));
      const width = Math.min(W - left, Math.round(((x1 - x0) / 1000 + 2 * pad) * W)), height = Math.min(H - top, Math.round(((y1 - y0) / 1000 + 2 * pad) * H));
      if (width < 4 || height < 4) return null;
      const input = await sharp(img.buf).extract({ left, top, width, height }).blur(Math.max(12, Math.round(Math.min(width, height) / 6))).toBuffer();
      return { input, left, top };
    }));
    const buf = await sharp(img.buf).composite(layers.filter(Boolean) as { input: Buffer; left: number; top: number }[]).jpeg({ quality: 92 }).toBuffer();
    return { buf, mime: "image/jpeg" };
  } catch { return img; }
}

/** Retouche d'un recadrage autour d'une zone : renvoie l'image retouchée et le cadre utilisé. */
async function localEditCrop(a: {
  prev: Buffer; W: number; H: number; region: Zone; instruction: string; mode: "edit" | "label"; product: Product; rules: string[];
  refs: Img[]; packshots: Img[]; original: Img | null; model: string; signal?: AbortSignal; timeoutMs?: number;
  /** La demande porte sur le produit lui-même : il peut être re-photographié librement (seul son design reste) */
  productTarget?: boolean; clientWords?: string;
}): Promise<{ edited: Buffer; box: CropBox } | null> {
  const box = cropBoxFor(a.region, a.W, a.H, OPENAI_RATIOS);
  if (!box) return null;
  const crop = await cropImage(a.prev, box);
  let originalCrop: Buffer | null = null;
  if (a.original) {
    try { const om = await sharp(a.original.buf).metadata(); if (om.width === a.W && om.height === a.H) originalCrop = await cropImage(a.original.buf, box); } catch { originalCrop = null; }
  }
  const lp = [{ text: localEditPrompt({ product: a.product, rules: a.rules, instruction: a.instruction, mode: a.mode, hasOriginal: !!originalCrop, productTarget: a.productTarget, clientWords: a.clientWords }) }, imgPart(crop, "image/png"), ...(originalCrop ? [imgPart(originalCrop, "image/png")] : []), ...a.packshots.map((p) => imgPart(p.buf, p.mime))] as Part[];
  let edited: Buffer | null = null;
  for (let t = 0; t < 2 && !edited; t++) {
    try { edited = firstImage(await gemini(a.model, lp, { purpose: a.mode === "label" ? "réparation étiquette" : "retouche locale", image: true, aspect: box.ratio, size: t === 0 ? (a.mode === "label" || Math.max(box.width, box.height) > 1100 ? "2K" : "1K") : undefined, signal: a.signal, timeoutMs: a.timeoutMs })); } catch { /* nouvelle tentative */ }
  }
  // Garde-fou : si le modèle a rendu une AUTRE photo (autre décor, autre objet) au lieu de retoucher celle-ci, on ne la recolle jamais
  if (edited && !(await sameSceneOutsideZone(crop, edited, box, a.region, a.W, a.H))) {
    console.warn("retouche locale écartée : le modèle a rendu une autre image que le recadrage envoyé");
    return null;
  }
  return edited ? { edited, box } : null;
}

/**
 * Retouche au masque (test) : la photo ENTIÈRE est envoyée à OpenAI, complétée par des bords en miroir pour avoir
 * exactement un format qu'il sait produire (rien n'est déformé ni décalé), avec un masque qui ne laisse modifier que la zone.
 * On ne garde ensuite que la zone retouchée : le reste de la photo est identique au pixel près.
 */
async function maskEditOpenAI(a: {
  prev: Buffer; W: number; H: number; region: Zone | null; instruction: string; product: Product; rules: string[];
  refs: Img[]; packshots: Img[]; signal?: AbortSignal; timeoutMs?: number;
}): Promise<Buffer | null> {
  const r = a.W / a.H;
  const [TW, TH] = r > 1.2 ? [1536, 1024] : r < 0.83 ? [1024, 1536] : [1024, 1024];
  const scale = Math.min(TW / a.W, TH / a.H);
  const sw = Math.round(a.W * scale), sh = Math.round(a.H * scale);
  const padL = Math.floor((TW - sw) / 2), padT = Math.floor((TH - sh) / 2);
  const padded = await sharp(a.prev).resize(sw, sh).extend({ top: padT, bottom: TH - sh - padT, left: padL, right: TW - sw - padL, extendWith: "mirror" }).png().toBuffer();
  let mask: Buffer | undefined;
  if (a.region) {
    const raw = Buffer.alloc(TW * TH * 4, 255);
    const g = 0.02; // un peu de marge autour de la zone
    const x0 = Math.max(0, Math.floor(padL + (a.region.x - g) * sw)), y0 = Math.max(0, Math.floor(padT + (a.region.y - g) * sh));
    const x1 = Math.min(TW, Math.ceil(padL + (a.region.x + a.region.w + g) * sw)), y1 = Math.min(TH, Math.ceil(padT + (a.region.y + a.region.h + g) * sh));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) raw[(y * TW + x) * 4 + 3] = 0;
    mask = await sharp(raw, { raw: { width: TW, height: TH, channels: 4 } }).png().toBuffer();
  }
  const parts: Part[] = [{ text: maskEditPrompt({ product: a.product, rules: a.rules, instruction: a.instruction, hasRegion: !!a.region, refCount: a.refs.length }) }, imgPart(padded, "image/png"), ...a.refs.map((x) => imgPart(x.buf, x.mime)), ...a.packshots.map((x) => imgPart(x.buf, x.mime))];
  const out = firstImage(await gemini(IMAGE_MODEL, parts, { purpose: "retouche au masque", image: true, aspect: TW > TH ? "3:2" : TW < TH ? "2:3" : "1:1", mask, signal: a.signal, timeoutMs: a.timeoutMs }));
  if (!out) return null;
  // On retire les bords ajoutés et on revient à la taille d'origine
  const full = await sharp(await sharp(out).resize(TW, TH, { fit: "fill" }).toBuffer()).extract({ left: padL, top: padT, width: sw, height: sh }).resize(a.W, a.H, { fit: "fill" }).png().toBuffer();
  if (!a.region) return full;
  const box = cropBoxFor(a.region, a.W, a.H, OPENAI_RATIOS);
  if (!box) return full;
  const editedCrop = await sharp(full).extract({ left: box.left, top: box.top, width: box.width, height: box.height }).png().toBuffer();
  return pasteBack(a.prev, editedCrop, box, a.region, a.W, a.H);
}

/** Netteté globale (variance du Laplacien sur une version normalisée) : sert à détecter une retouche qui « lisse » l'image. */
async function sharpness(b: Buffer): Promise<number> {
  const { data, info } = await sharp(b).resize(1024, null, { withoutEnlargement: false }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  let sum = 0, sum2 = 0, n = 0;
  for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x += 2) {
    const i = y * w + x;
    const l = 4 * data[i] - data[i - 1] - data[i + 1] - data[i - w] - data[i + w];
    sum += l; sum2 += l * l; n++;
  }
  return n ? sum2 / n - (sum / n) ** 2 : 0;
}

/** Vrai si l'image a réellement changé (comparaison de pixels, sans IA, gratuite). */
async function hasChanged(a: Buffer, b: Buffer): Promise<boolean> {
  const raw = (x: Buffer) => sharp(x).resize(512, 512, { fit: "fill" }).greyscale().raw().toBuffer();
  const [ra, rb] = await Promise.all([raw(a), raw(b)]);
  let diff = 0;
  for (let i = 0; i < ra.length; i++) if (Math.abs(ra[i] - rb[i]) > 18) diff++;
  return diff / ra.length > 0.001;
}

const UNCHANGED_QC = {
  texts: [], color_ok: true, shape_ok: true, foreign_logo: false, anatomy_ok: true, instruction_followed: false, unchanged: true,
  edit_quality_0_10: 0, edit_defects: "Le modèle a renvoyé la photo sans la modifier, même après une 2e tentative renforcée. Entoure la zone concernée pour une retouche locale, ou reformule.",
  product_height_pct: 0, hero_foreground: true, proportion_ok: true, angle_ok: true, realism_0_10: 0,
  comment: "Aucun changement visible : contrôle qualité non lancé (pas de dépense inutile).",
} as unknown as QC;

const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9% ]+/g, " ").split(/\s+/).filter(Boolean);

/** Compare les textes lus sur l'étiquette à ceux attendus : mots attendus manquants + mots lus qui n'existent pas (fautes). */
function labelErrors(expected: string[], read: string[]) {
  const exp = new Set(expected.flatMap(norm));
  const got = new Set(read.flatMap(norm));
  const missing = Array.from(exp).filter((w) => w.length >= 4 && !got.has(w));
  const invented = Array.from(got).filter((w) => w.length >= 4 && !exp.has(w) && !/^\d/.test(w));
  // Les mots manquants peuvent venir d'une main ou d'une courbure qui cache le texte : seules les fautes visibles comptent
  return { missing, invented, n: invented.length };
}

/** Réparation d'étiquette avec vérification : retouche (2K), lecture bon marché du résultat, une 2e tentative ciblée sur les mots faux. */
async function repairLabel(a: Parameters<typeof localEditCrop>[0]): Promise<{ edited: Buffer; box: CropBox; errors: string[] } | null> {
  const expected = a.product.texts ?? [];
  const attempt = async (instruction: string) => {
    const r = await localEditCrop({ ...a, mode: "label", instruction });
    if (!r) return null;
    let errs = { missing: [] as string[], invented: [] as string[], n: 0 };
    try {
      const png = await sharp(r.edited).png().toBuffer();
      const rd = parseJson<{ lines?: string[] }>(firstText(await gemini(MODELS.text, [{ text: READ_LABEL_PROMPT }, imgPart(png, "image/png")], { purpose: "lecture étiquette", json: true, timeoutMs: 40_000, signal: a.signal })));
      errs = labelErrors(expected, rd.lines ?? []);
    } catch { /* lecture indisponible : on garde le résultat sans vérifier */ }
    return { ...r, errs };
  };
  const first = await attempt("");
  if (!first) return null;
  if (first.errs.n === 0 || !expected.length) return { edited: first.edited, box: first.box, errors: [] };
  const fb = [
    first.errs.invented.length ? `The previous attempt contained misspelled or invented words: ${first.errs.invented.join(", ")}.` : "",
    first.errs.missing.length ? `These required words were missing or wrong: ${first.errs.missing.join(", ")}.` : "",
    "Write every word exactly as in the required list, letter by letter, from the packshot.",
  ].filter(Boolean).join(" ");
  const second = await attempt(fb);
  const best = second && second.errs.n < first.errs.n ? second : first;
  return { edited: best.edited, box: best.box, errors: [...best.errs.invented, ...best.errs.missing].slice(0, 6) };
}

/** Boîte du produit principal (pour réparer son étiquette sans toucher au reste). */
async function locateProduct(img: { buf: Buffer; mime: string }): Promise<Zone | null> {
  try {
    const r = await gemini(MODELS.text, [{ text: LOCATE_PRODUCT_PROMPT }, imgPart(img.buf, img.mime)], { purpose: "localisation produit", json: true, timeoutMs: 40_000 });
    const z = zoneFromBox(parseJson<{ box?: unknown }>(firstText(r)).box, 0.01);
    return z && z.w * z.h < 0.85 ? z : null;
  } catch { return null; }
}

/** Repère tout ce qui compte dans l'image (produits entiers, visage, mains) pour recadrer sans rien couper. */
async function locateSubject(img: { buf: Buffer; mime: string }): Promise<Box | null> {
  try {
    const small = await sharp(img.buf).resize({ width: 768, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    const r = await gemini(MODELS.text, [{ text: 'Find the ONE bounding box that contains everything important in this advertising photo: every cosmetic product ENTIRELY (from its top to the very bottom of its cap), and the face and hands of any person. Ignore empty background, props and decor. Return JSON only: {"box": [ymin, xmin, ymax, xmax]} with integer coordinates from 0 to 1000.' }, imgPart(small, "image/jpeg")], { purpose: "repérage du sujet", json: true, timeoutMs: 30_000 });
    const b = parseJson<{ box?: number[] }>(firstText(r)).box;
    if (!Array.isArray(b) || b.length !== 4) return null;
    const [y0, x0, y1, x1] = b.map((n) => Math.max(0, Math.min(1000, Number(n))) / 1000);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  } catch { return null; }
}

/** Découpe une demande en plusieurs tâches : une par ligne ou par puce. */
function splitTasks(text: string): string[] {
  return text.split(/\n+/).map((l) => l.replace(/^\s*(?:[-–•*]|\d+[.)])\s*/, "").trim()).filter((l) => l.length > 2).slice(0, 5);
}

export interface Interpretation { instruction: string; understood: string; region: Zone | null; intent: "edit" | "label"; useOriginal: boolean; redo: boolean; clarify: string; target?: "product" | "other"; risky?: boolean; risk?: string }

/** Comprend la demande : instruction précise, phrase « Compris », zone à retoucher (zone entourée + éléments concernés). */
export async function interpretCorrection(prev: { buf: Buffer; mime: string }, feedback: string, userZone: Zone | null, avoid?: string, refs: { buf: Buffer; mime: string }[] = [], original: { buf: Buffer; mime: string } | null = null, realSize?: string): Promise<Interpretation> {
  const meta = await sharp(prev.buf).metadata();
  const W = meta.width ?? 0, H = meta.height ?? 0;
  let instruction = feedback, understood = "", region: Zone | null = userZone, intent: "edit" | "label" = "edit", useOriginal = false, redo = false, clarify = "", target: "product" | "other" = "other", risky = false, risk = "";
  try {
    const zoneCrop = userZone && W && H ? await sharp(prev.buf).extract({
      left: Math.round(Math.max(0, userZone.x * W)), top: Math.round(Math.max(0, userZone.y * H)),
      width: Math.max(1, Math.min(W - Math.round(userZone.x * W), Math.round(userZone.w * W))), height: Math.max(1, Math.min(H - Math.round(userZone.y * H), Math.round(userZone.h * H))),
    }).png().toBuffer() : null;
    const r = await gemini(MODELS.text, [{ text: interpretPrompt({ realSize, feedback, hasZone: !!zoneCrop, avoid, refCount: refs.length, hasOriginal: !!original }) }, imgPart(prev.buf, prev.mime), ...(original ? [imgPart(original.buf, original.mime)] : []), ...(zoneCrop ? [imgPart(zoneCrop, "image/png")] : []), ...refs.map((r) => imgPart(r.buf, r.mime))], { purpose: "localisation produit", json: true, timeoutMs: 40_000 });
    const it = parseJson<{ instruction?: string; understood?: string; scope?: string; intent?: string; boxes?: unknown; box?: unknown }>(firstText(r));
    if (it.intent === "label") intent = "label";
    if ((it as { target?: unknown }).target === "product") target = "product";
    risky = (it as { risky?: unknown }).risky === true; risk = String((it as { risk?: unknown }).risk ?? "").trim().slice(0, 240);
    useOriginal = (it as { use_original?: unknown }).use_original === true;
    redo = (it as { redo?: unknown }).redo === true && !userZone;
    clarify = String((it as { clarify?: unknown }).clarify ?? "").trim().slice(0, 300);
    if (it.instruction) instruction = it.instruction;
    if (it.understood) understood = it.understood;
    if (it.scope === "local") {
      const found = zonesFromBoxes(it.boxes ?? (it.box ? [it.box] : []));
      const u = unionZones([...(userZone ? [userZone] : []), ...found]);
      // Petit ou moyen élément : retouche locale (reste identique au pixel près). Grand changement : image complète.
      region = u && u.w * u.h <= 0.45 ? u : null;
    } else region = null;
  } catch { /* on garde la demande telle quelle */ }
  return { instruction, understood, region, intent, useOriginal, redo, clarify, target, risky: risky && !redo, risk: risky && !redo ? risk : "" };
}

/**
 * Quel(s) produit(s) montre cette image ?
 * - « split » : un seul produit, en alternance selon la variante ;
 * - « together » : tous les produits ensemble ;
 * - « mix » : alternance de chaque produit seul, puis tous ensemble (cycle de N+1 variantes).
 */
export function productPlan(shoot: { product_id: string; product_ids?: string[] | null; product_mode?: string | null }, image: { variant_index: number }) {
  const ids = shoot.product_ids ?? [];
  const n = ids.length;
  const vi = image.variant_index ?? 0;
  if (n < 2) return { mainId: shoot.product_id, otherIds: [] as string[], slots: 1 };
  if (shoot.product_mode === "together") return { mainId: ids[0], otherIds: ids.slice(1, 4), slots: 1 };
  if (shoot.product_mode === "split") return { mainId: ids[vi % n], otherIds: [] as string[], slots: n };
  const slot = vi % (n + 1);
  return slot < n ? { mainId: ids[slot], otherIds: [] as string[], slots: n + 1 } : { mainId: ids[0], otherIds: ids.slice(1, 4), slots: n + 1 };
}

/** Dernière version terminée d'une image du shooting (corrections comprises, hors formats et essais écartés) : c'est elle qui sert de référence. */
async function latestVersion(sb: SupabaseClient, shootId: string, variantIndex: number): Promise<{ path: string; params: Record<string, any> | null } | null> {
  const { data } = await sb.from("images").select("path, params").eq("shoot_id", shootId).eq("variant_index", variantIndex).neq("kind", "format").eq("state", "done").is("deleted_at", null).not("path", "is", null).order("created_at", { ascending: false }).limit(8);
  const rows = (data ?? []) as { path: string; params: Record<string, any> | null }[];
  return rows.find((r) => !r.params?.archived) ?? rows[0] ?? null;
}
const latestVersionPath = async (sb: SupabaseClient, shootId: string, variantIndex: number) => (await latestVersion(sb, shootId, variantIndex))?.path ?? null;

/**
 * Ce que montre CETTE image : produits et présence humaine, décidés image par image (plan de la campagne, ou « Autre idée »).
 * null = ancien fonctionnement (réglage unique du shooting).
 */
export function imageCast(shoot: { type_params?: unknown; visual_type?: string | null; product_id: string; product_ids?: string[] | null; no_product?: boolean | null; no_people?: boolean | null }, image: { variant_index: number; params?: unknown }): Cast | null {
  const tp = (shoot.type_params ?? {}) as TypeParams;
  const allowed = shoot.no_product ? [] : (shoot.product_ids?.length ? shoot.product_ids : [shoot.product_id]).filter(Boolean) as string[];
  const fromSlide = String(shoot.visual_type) === "carousel" ? normalizeSlides(tp.slides)[image.variant_index] : null;
  const raw = (image.params as { cast?: unknown } | null)?.cast ?? tp.cast?.[image.variant_index] ?? (fromSlide && (fromSlide.products || fromSlide.person) ? { products: fromSlide.products ?? [], person: fromSlide.person ?? "none" } : null);
  const c = normalizeCast(raw, allowed);
  if (!c) return null;
  return { products: c.products, person: shoot.no_people ? "none" : c.person };
}

export const generateImage = (sb: SupabaseClient, image: ImageRow, userId: string, signal?: AbortSignal) =>
  withAiCtx({ sb, userId, shootId: image.shoot_id, imageId: image.id }, () => generateImageInner(sb, image, userId, signal));

async function generateImageInner(sb: SupabaseClient, image: ImageRow, userId: string, signal?: AbortSignal) {
  const t0 = Date.now();
  const left = () => Math.max(25_000, Math.min(200_000, 240_000 - (Date.now() - t0))); // Vercel coupe à 300 s : budget de 240 s
  const { data: shoot } = await sb.from("shoots").select("*").eq("id", image.shoot_id).single();
  if (!shoot) throw new Error("Shooting introuvable");
  // Contenu de CETTE image (produits, personne) : décidé par son idée. Sans plan (anciens shootings) : réglage unique du shooting.
  const cast = imageCast(shoot, image);
  const plan = cast ? { mainId: cast.products[0] ?? shoot.product_id, otherIds: cast.products.slice(1, 4), slots: 1 } : productPlan(shoot, image);
  const noProduct = cast ? cast.products.length === 0 : !!shoot.no_product;
  const noPeople = cast ? cast.person === "none" : !!shoot.no_people;
  const handsOnly = cast?.person === "hands";
  const loaded = await loadProduct(sb, plan.mainId);
  // Image sans produit : aucun packshot, aucune consigne produit (sinon le modèle l'ajouterait)
  const product: Product = noProduct ? { ...loaded.product, texts: [], look: "", real_size: "", rules: ["There is NO product in this image: never add any bottle, tube, jar, packaging, brand name or logo."] } : loaded.product;
  const imagePaths = noProduct ? [] : loaded.imagePaths;
  const rules = await brandRules(sb);
  // Plusieurs produits dans la même photo : on charge aussi les autres produits (un packshot chacun)
  const otherIds = noProduct ? [] : plan.otherIds;
  const others: { product: Product; paths: string[] }[] = [];
  for (const oid of otherIds) { try { const o = await loadProduct(sb, oid); others.push({ product: o.product, paths: o.imagePaths }); } catch { /* produit supprimé : ignoré */ } }
  // Images du produit : ses packshots (le design) puis, si la fiche en a une, sa photo de référence réaliste (l'aspect réel)
  const real = async (p: Product) => (!noProduct && p.real_photo_path ? await download(sb, p.real_photo_path).catch(() => null) : null);
  const mainReal = await real(product);
  const otherReals = await Promise.all(others.map((o) => real(o.product)));
  const packshots: Img[] = [
    ...(mainReal ? [mainReal] : []), ...(await Promise.all(imagePaths.map((p) => download(sb, p)))),
    ...(await Promise.all(others.map(async (o, k) => [...(otherReals[k] ? [otherReals[k] as Img] : []), await download(sb, o.paths[0])]))).flat(),
  ];
  const aspect = image.aspect || shoot.aspect;
  let parts: Part[] = [];
  let model: string;
  let buf: Buffer | null = null;
  let prevImg: { buf: Buffer; mime: string } | null = null;
  let origImg: { buf: Buffer; mime: string } | null = null;
  let nInsp = 0;
  let sameCrop: { x: number; y: number; w: number; h: number } | null = null; // avant/après : le recadrage de l'« avant », repris tel quel
  let skipChangeCheck = false; // réparation d'étiquette : le texte ne change que quelques pixels, c'est normal

  const prm0 = (image.params ?? {}) as Record<string, any>;
  // « Refaire la photo » : une correction qui change la pose, l'angle, le cadrage ou le décor est une nouvelle prise de vue
  const redo = image.kind === "correction" && prm0.redo === true;
  if (image.kind === "generated" || redo) {
    model = IMAGE_MODEL; // tout passe par OpenAI (meilleur rendu constaté), quel que soit l'ancien réglage du shooting
    const vtype = String(shoot.visual_type ?? "photo");
    // « Autre idée » : cette image suit la nouvelle idée choisie par le client
    const idea = image.kind === "generated" ? String(prm0.idea ?? "").trim() : "";
    const tp0 = (shoot.type_params ?? {}) as TypeParams;
    const tp: TypeParams = idea && vtype === "carousel"
      ? { ...tp0, slides: normalizeSlides(tp0.slides).map((x, i) => (i === image.variant_index ? { ...x, photo: idea } : x)) }
      : tp0;
    // Avant / après : l'« après » est la même photo que l'« avant », seule la peau change
    if (vtype === "ba" && image.variant_index % 2 === 1 && !redo) {
      // la dernière version de l'« avant » (corrections comprises) : c'est celle que le client a validée
      const bef = await latestVersion(sb, shoot.id, image.variant_index - 1);
      if (!bef) throw new Error("La photo « avant » de cette paire n'est pas encore prête : relance « après » une fois l'avant terminé");
      // Même cadrage garanti : l'« après » est refait sur l'image entière de l'« avant », puis recadré exactement au même endroit
      const c = bef.params?.crop as { x: number; y: number; w: number; h: number } | undefined;
      const full = bef.params?.master_path && c ? await download(sb, String(bef.params.master_path)).catch(() => null) : null;
      if (full && c) sameCrop = c;
      const before = full ?? (await download(sb, bef.path));
      parts = tp.baZone
        ? [{ text: baAfterPrompt({ tp, rules: [], hasProduct: false, aspect, sameFrame: true }) }, imgPart(before.buf, before.mime)]
        : [{ text: baAfterPrompt({ tp, rules: [...rules, ...(noProduct ? [] : product.rules ?? [])], hasProduct: !noProduct, aspect, sameFrame: !!sameCrop }) }, imgPart(before.buf, before.mime), ...packshots.map((p) => imgPart(p.buf, p.mime))];
    } else if (vtype === "ba" && tp.baZone && !redo) {
      // Avant / après « preuve » : la photo « avant » est une photo documentaire d'une personne ordinaire (aucune consigne publicitaire)
      const insp0 = (shoot.inspiration_paths as string[])[0];
      const inspImg = insp0 ? await download(sb, insp0).catch(() => null) : null;
      const dfltBrief = /^(Portrait beauté naturel, de face\.|Natural beauty portrait\.)$/.test(String(shoot.prompt ?? "").trim());
      parts = [{ text: baBeforePrompt({ tp, brief: dfltBrief ? "" : String(shoot.prompt ?? ""), panel: String(aspect), hasInspiration: !!inspImg, analysis: String(shoot.analysis ?? "").split(ANALYSIS_SEP)[0] ?? "", pair: Math.floor(image.variant_index / 2) }) }, ...(inspImg ? [imgPart(inspImg.buf, inspImg.mime)] : [])];
      nInsp = inspImg ? 1 : 0;
    } else {
      // Une inspiration par variante : l'image i suit SON inspiration (pose, cadrage, lumière, style) ; elles tournent s'il y a plus de variantes que d'inspirations.
      // Carrousel : la même inspiration pour toutes les slides (cohérence de la série).
      const allInsp = shoot.inspiration_paths as string[];
      const pick = vtype === "carousel" ? 0 : allInsp.length > 1 ? Math.floor(image.variant_index / plan.slots) % allInsp.length : 0; // avec plusieurs produits, chaque inspiration sert à chaque cas (chaque produit seul, tous ensemble)
      let inspirations: Img[] = await Promise.all((allInsp.length > 1 ? [allInsp[pick]] : allInsp).map((p) => download(sb, p)));
      const perAnalysis = String(shoot.analysis ?? "").split(ANALYSIS_SEP);
      const analysisFor = allInsp.length > 1 && perAnalysis.length === allInsp.length ? perAnalysis[pick] : (shoot.analysis ?? "");
      // Mannequin(s) : un par image, ou tous ensemble sur la même image
      const modelRefs: { buf: Buffer; mime: string }[] = [];
      const descs: string[] = [];
      const together = shoot.model_mode === "together" && (shoot.model_ids ?? []).length > 1;
      // mains seulement : pas de photo du mannequin (son visage ne doit pas apparaître), la carnation est donnée en texte
      const ids: string[] = noPeople || handsOnly ? [] : together ? (shoot.model_ids as string[]).slice(0, 3) : [((image as any).model_id ?? shoot.model_id) as string].filter(Boolean);
      for (const mid of ids) {
        const { data: m } = await sb.from("models").select("name, path, description").eq("id", mid).single();
        if (m?.path) { modelRefs.push(await download(sb, m.path)); if (m.description) descs.push(together ? `${m.name}: ${m.description}` : m.description); }
      }
      // Carrousel : les slides suivantes reprennent la première photo du carrousel (même personne, décor, lumière)
      let series: { buf: Buffer; mime: string } | null = null;
      // Avant / après : chaque paire a sa personne, jamais de reprise d'une autre image
      const campaign = !!tp.pilot && vtype !== "carousel" && vtype !== "ba";
      let seriesMode: "carousel" | "campaign" | "sketch" | "sketchLoose" | undefined;
      // Ce que la série garde de l'image pilote : son décor, sa lumière et son stylisme (en texte) et, pour un mannequin
      // créé par l'IA, son visage. La photo pilote entière n'est plus donnée en modèle : l'IA la recopiait.
      let look = "";
      const usePilot = async (vi: number) => {
        const pil = await latestVersionPath(sb, shoot.id, vi);
        if (!pil) return;
        const t = await ensurePilotLook(sb, shoot, pil);
        // mannequin créé par l'IA : il faut son visage ; sans lui (ou sans description), on revient à la photo pilote entière
        const aiPerson = !modelRefs.length && !noPeople && !handsOnly;
        const face = aiPerson && t.pilot_face_path ? await download(sb, t.pilot_face_path).catch(() => null) : null;
        if (t.pilot_look && (!aiPerson || face)) {
          look = t.pilot_look;
          if (face) { modelRefs.push(face); descs.push("a fictional model created for this campaign; the MODEL REFERENCE is a photo of her taken for this campaign (her face only: ignore its background and framing)"); }
        } else { series = await download(sb, pil).catch(() => null); seriesMode = vtype === "carousel" ? "carousel" : "campaign"; }
      };
      if (campaign && image.variant_index > 0) {
        await usePilot(0);
      } else if (campaign && tp.sketch_path && !redo) {
        // Image pilote : elle reprend l'esquisse choisie par le client
        series = await download(sb, tp.sketch_path).catch(() => null); seriesMode = "sketch";
      }
      if (vtype === "carousel") {
        const { data: firsts } = await sb.from("images").select("variant_index, path").eq("shoot_id", shoot.id).eq("kind", "generated").is("deleted_at", null).order("variant_index", { ascending: true }).order("created_at", { ascending: true }).limit(1);
        const a0 = firsts?.[0];
        if (a0 && a0.variant_index < image.variant_index) {
          // Parcours guidé : la couverture validée par le client (sa dernière version) ; sinon la première photo du carrousel
          if (tp.pilot) await usePilot(a0.variant_index);
          else if (a0.path) { series = await download(sb, a0.path).catch(() => null); seriesMode = "carousel"; }
        } else if (tp.pilot && tp.sketch_path && !redo) {
          // Couverture du carrousel : l'univers de l'esquisse choisie, la composition décrite pour la slide
          series = await download(sb, tp.sketch_path).catch(() => null); seriesMode = "sketchLoose";
        }
      }
      if (!series) seriesMode = undefined;
      // « Autre idée » sur l'image pilote : l'esquisse ne donne plus que l'univers, la composition suit la nouvelle idée
      if (seriesMode === "sketch" && idea) seriesMode = "sketchLoose";
      // Mannequin créé par l'IA : une seule et même personne sur toute la série (celle de l'esquisse, puis du pilote ou de la couverture)
      const sameAi = !modelRefs.length && !noPeople && !handsOnly && seriesMode
        ? `The human model: exactly the same fictional person as in the ${seriesMode === "campaign" ? "PILOT IMAGE" : seriesMode === "carousel" ? "SERIES REFERENCE" : "CHOSEN SKETCH"} (same face, skin tone, hair colour and hairstyle), shown as a real person with real skin.`
        : null;
      // Avant / après avec un mannequin créé par l'IA : un casting dans le style des mannequins de la marque
      // (sinon la consigne décrivait toujours la même personne générique, sans rapport avec la marque)
      let casting: string | null = null;
      if (vtype === "ba" && !modelRefs.length && !noPeople) {
        // Brief laissé vide (texte par défaut) : une personne naturelle, sans type imposé. Sinon : la personne décrite par le client, telle quelle.
        const noBrief = /^(Portrait beauté naturel, de face\.|Natural beauty portrait\.)$/.test(String(shoot.prompt ?? "").trim());
        casting = noBrief
          ? "The model: a naturally beautiful, photogenic young woman with natural, harmonious features (nothing exaggerated or surgical-looking), her hair away from her face, no sunglasses. Her skin is bare (no foundation) so that its real condition shows."
          : "The model: exactly the person the client brief describes (age, origin, skin tone, hair, style) and no other type of person; a real, natural-looking face with harmonious features. Her skin is bare (no foundation) unless the brief says otherwise, so that its real condition shows.";
      }
      // Mannequin choisi : les visages des inspirations sont floutés pour ne jamais se mélanger avec le sien
      if (modelRefs.length && inspirations.length) inspirations = await Promise.all(inspirations.map(blurFaces));
      const nSlides = normalizeSlides(tp.slides).length || 1;
      // Photo de la texture du soin (couleur, rendu sur la peau) : une par produit de l'image qui en a une, le produit principal d'abord.
      // La texture du soin peut servir même sur une image sans emballage (gros plan de texture) : celle du produit principal.
      const texProducts = !noProduct ? [loaded.product, ...others.map((o) => o.product)] : cast && !shoot.no_product ? [loaded.product] : [];
      const textures = (await Promise.all(texProducts.filter((p) => p.texture_path).map(async (p) => ({ name: p.name, img: await download(sb, p.texture_path as string).catch(() => null) }))))
        .flatMap((t) => (t.img ? [{ name: t.name, img: t.img }] : []));
      const mainTexture = textures.some((t) => t.name === loaded.product.name);
      // Image pilote : c'est l'esquisse choisie par le client, en version finale (jamais une autre prise de vue).
      // Pour la formule du soin, la photo de texture l'emporte sur l'esquisse (une esquisse peut l'avoir mal rendue).
      const heroShot = seriesMode === "sketch" ? heroShotLine(textures.length > 0) : null;
      // mains seulement : la carnation vient de la fiche du mannequin de cette image
      let handsDesc = "";
      if (handsOnly) {
        const mid = ((image as any).model_id ?? shoot.model_id) as string | null;
        if (mid) { const { data: hm } = await sb.from("models").select("description").eq("id", mid).single(); handsDesc = String(hm?.description ?? "").slice(0, 300); }
      }
      // Refaire la photo : la consigne du shooting + les remarques du client ; la photo précédente n'est montrée que comme « à ne pas refaire »
      let prev: { buf: Buffer; mime: string } | null = null;
      if (redo && image.parent_id) {
        const { data: par } = await sb.from("images").select("path").eq("id", image.parent_id).single();
        if (par?.path) prev = await download(sb, par.path).catch(() => null);
      }
      const redoBrief = redo ? `\n\nTHIS IS A NEW TAKE replacing a previous attempt the client rejected. Client's remarks to apply: ${String(prm0.instruction || image.feedback || "")}${prev ? " The LAST image is that rejected previous attempt: do NOT copy its composition, pose or framing where the client asked for a change; keep only what the client did not criticise (same person, same product, same style)." : ""}` : "";
      const prompt = buildPrompt({
        product, rules, userPrompt: shoot.prompt + redoBrief, aspect, analysis: analysisFor, textures: textures.map((t) => t.name),
        shot: ((s) => {
          const lookLine = look ? `CAMPAIGN LOOK, set by the pilot image the client approved (identical in every image: same set and materials, same light and colour grade, same styling): ${look}\nThis image is ANOTHER photograph of the same campaign, not the pilot again: it has its own framing, camera distance, angle, pose and product placement${s || vtype === "carousel" ? ", exactly as described for it" : ""}.` : "";
          const head = [tp.direction ? `CAMPAIGN ART DIRECTION (shared by every image): ${tp.direction}` : "", lookLine].filter(Boolean).join("\n");
          return head && s ? `${head}\nTHIS IMAGE: ${s}` : head || s;
        })(heroShot ?? ((idea && vtype !== "carousel" ? idea : (tp.shots ?? [])[image.variant_index]) || undefined)) || undefined,
        inspMode: tp.inspMode === "copy" ? "copy" : tp.inspMode === "loose" ? "loose" : undefined,
        layoutLine: vtype === "ad" ? textZoneLine(tp.textZone) : undefined,
        seriesRef: !!series, seriesMode,
        others: others.map((o, k) => ({ product: o.product, n: 1, real: !!otherReals[k] })), hasRealPhoto: !!mainReal, variation: sameAi ?? casting ?? variationHint(image.variant_index, noPeople), nProductImages: imagePaths.length,
        hasModelRef: modelRefs.length > 0, nModelRefs: modelRefs.length, modelDescription: descs.join(" / "), noPeople, noProduct, handsOnly, handsOf: handsOnly ? handsDesc : undefined,
        formula: noProduct && cast && !shoot.no_product && (loaded.product.applied_look || mainTexture) ? `"${loaded.product.name}"${loaded.product.applied_look ? `: ${loaded.product.applied_look}` : ""}${mainTexture ? " (its colour and finish are exactly those of its TEXTURE REFERENCE, which is right wherever a description or another image differs)" : ""}` : undefined,
        ...(vtype === "photo" ? {} : { typeLine: typeLine(vtype, tp, image.variant_index, nSlides), hasStyleRef: inspirations.length > 0, realism: vtype === "ba" ? REALISM_NATURAL : undefined }),
      });
      nInsp = inspirations.length;
      parts = [{ text: prompt + (prev ? "\n(The very last image after the style reference is the rejected previous attempt.)" : "") }, ...packshots.map((p) => imgPart(p.buf, p.mime)), ...textures.map((t) => imgPart(t.img.buf, t.img.mime)), ...modelRefs.map((r) => imgPart(r.buf, r.mime)), ...(series ? [imgPart(series.buf, series.mime)] : []), ...inspirations.map((p) => imgPart(p.buf, p.mime)), ...(prev ? [imgPart(prev.buf, prev.mime)] : [])];
      if (prev) nInsp = 0; // le repli « sans inspiration » retirerait la photo précédente
    }
  } else {
    if (!image.parent_id) throw new Error("Image parente manquante");
    const { data: parent } = await sb.from("images").select("path").eq("id", image.parent_id).single();
    if (!parent?.path) throw new Error("Image parente introuvable");
    const prev = await download(sb, parent.path);
    model = IMAGE_MODEL;
    const meta = await sharp(prev.buf).metadata();
    const W = meta.width ?? 0, H = meta.height ?? 0;
    const prm = (image.params ?? {}) as Record<string, any>;
    // Images de référence fournies par l'utilisateur (capture, photo d'exemple)
    const refImgs = await Promise.all(((prm.refs as string[] | undefined) ?? []).slice(0, 3).map((p) => download(sb, p).catch(() => null)));
    const refs = refImgs.filter(Boolean) as { buf: Buffer; mime: string }[];
    // Photo d'origine (avant toutes les corrections) : sert à restaurer un élément qui a disparu
    let original: { buf: Buffer; mime: string } | null = null;
    if (image.kind === "correction") {
      let pid: string | null = image.parent_id, rootPath: string | null = null;
      for (let k = 0; k < 6 && pid; k++) {
        const res: { data: { path: string | null; parent_id: string | null } | null } = await sb.from("images").select("path, parent_id").eq("id", pid).single();
        if (!res.data) break;
        rootPath = res.data.path; pid = res.data.parent_id;
      }
      if (rootPath && rootPath !== parent.path) original = await download(sb, rootPath).catch(() => null);
    }
    prevImg = prev; origImg = original;
    let instruction: string = prm.instruction ?? image.feedback ?? "";
    let region: Zone | null = prm.region ?? null;
    let editMode: "edit" | "label" = image.kind === "label" ? "label" : "edit";
    const zonesIn = ((prm.zones as (Zone & { note?: string })[] | undefined) ?? (prm.zone ? [prm.zone as Zone] : [])) as (Zone & { note?: string })[];

    // Plusieurs zones : chacune est comprise et retouchée séparément (en parallèle), puis recollée sur l'image d'origine
    // Plusieurs demandes (une par ligne) : chacune est traitée à sa manière, puis recollées sur la même image
    // Interprétation déjà validée par le client avant de payer : on l'applique telle quelle
    const pre = prm.pre as Interpretation | undefined;
    let productTarget = pre?.target === "product";
    if (pre && image.kind === "correction") {
      instruction = pre.instruction; region = pre.region ?? null;
      if (!pre.useOriginal) { original = null; origImg = null; }
      if (pre.intent === "label") { editMode = "label"; skipChangeCheck = true; region = await locateProduct(prev); }
    }
    const tasks = image.kind === "correction" && zonesIn.length === 0 && !pre ? splitTasks(image.feedback ?? "") : [];
    if (tasks.length >= 2 && W && H) {
      const its = await Promise.all(tasks.map((t) => interpretCorrection(prev, t, null, prm.avoid, refs, original, product.real_size)));
      const items = its.map((it, k) => ({ it, k }));
      const labelTasks = items.filter(({ it }) => it.intent === "label");
      const localTasks = items.filter(({ it }) => it.intent !== "label" && it.region);
      const globalTasks = items.filter(({ it }) => it.intent !== "label" && !it.region);
      // 1) retouches locales ET réparation d'étiquette en parallèle (le total dépend de la plus lente, pas de la somme)
      if (labelTasks.length) skipChangeCheck = true;
      const labelJob = labelTasks.length ? (async () => {
        const z = await locateProduct(prev);
        if (!z) return null;
        const r = await repairLabel({ prev: prev.buf, W, H, region: z, instruction: "", mode: "label", product, rules, refs: [], packshots, original: null, model, signal, timeoutMs: left() });
        return r ? { ...r, region: z } : null;
      })() : Promise.resolve(null);
      const [edits, labelRes] = await Promise.all([
        Promise.all(localTasks.map(async ({ it, k }) => {
          const r = await localEditCrop({ productTarget: it.target === "product", clientWords: tasks[k], prev: prev.buf, W, H, region: it.region!, instruction: it.instruction, mode: "edit", product, rules, refs: [], packshots, original: it.useOriginal ? original : null, model, signal, timeoutMs: left() });
          return r ? { ...r, region: it.region!, k } : null;
        })),
        labelJob,
      ]);
      let acc: Buffer = prev.buf;
      for (const e of edits) if (e) acc = await pasteBack(acc, e.edited, e.box, e.region, W, H);
      if (labelRes) acc = await pasteBack(acc, labelRes.edited, labelRes.box, labelRes.region, W, H); // l'étiquette en dernier
      // 2) changements globaux (lumière, fond entier…) : seulement s'il reste du temps
      if (globalTasks.length && left() > 120_000) {
        const gOrig = globalTasks.some(({ it }) => it.useOriginal) ? original : null;
        const gp: Part[] = [{ text: correctionPrompt({ product, rules, feedback: globalTasks.map(({ it }) => it.instruction).join(" Also: "), mode: "edit", hasOriginal: !!gOrig }) }, imgPart(acc, "image/png"), ...(gOrig ? [imgPart(gOrig.buf, gOrig.mime)] : []), ...packshots.map((p) => imgPart(p.buf, p.mime))];
        void gp; // photo entière bordée au format OpenAI : rien n'est déformé ni décalé
        try { const gb = await maskEditOpenAI({ prev: acc, W, H, region: null, instruction: globalTasks.map(({ it }) => it.instruction).join(" Also: "), product, rules, refs: [], packshots, signal, timeoutMs: left() }); if (gb) acc = gb; } catch { /* on garde les retouches locales */ }
      }
      // Tâches qui n'ont pas pu être appliquées : on le dit
      const notDone = [
        ...localTasks.filter(({ k }, n) => !edits[n]).map(({ k }) => tasks[k]),
        ...(labelTasks.length && !labelRes ? [tasks[labelTasks[0].k]] : []),
        ...(labelRes?.errors.length ? [`Étiquette : mots encore douteux (${labelRes.errors.join(", ")})`] : []),
        ...(globalTasks.length && left() <= 120_000 ? globalTasks.map(({ k }) => tasks[k]) : []),
      ];
      if (acc !== prev.buf) {
        buf = acc;
        await sb.from("images").update({ params: { ...prm,
          instruction: its.map((it, k) => `${k + 1}. ${it.instruction}`).join(" "),
          understood: its.map((it, k) => `${k + 1}. ${it.understood}`).join(" · "),
          ...(notDone.length ? { not_applied: notDone } : {}),
        } }).eq("id", image.id);
      }
    }

    if (image.kind === "correction" && zonesIn.length >= 2 && W && H && !buf && !pre) {
      const outs = await Promise.all(zonesIn.slice(0, 5).map(async (z) => {
        const it = await interpretCorrection(prev, (z.note ?? "").trim() || image.feedback || "", z, prm.avoid, refs, original, product.real_size);
        const reg: Zone = it.region ?? z;
        const r = await localEditCrop({ productTarget: it.target === "product", clientWords: (z.note ?? "").trim() || image.feedback || "", prev: prev.buf, W, H, region: reg, instruction: it.instruction, mode: "edit", product, rules, refs, packshots, original: it.useOriginal ? original : null, model, signal });
        return r ? { ...r, region: reg, understood: it.understood, instruction: it.instruction } : null;
      }));
      const okOuts = outs.map((o, k) => ({ o, k })).filter((x) => x.o) as { o: NonNullable<(typeof outs)[number]>; k: number }[];
      if (okOuts.length) {
        let acc: Buffer = prev.buf;
        for (const { o } of okOuts) acc = await pasteBack(acc, o.edited, o.box, o.region, W, H);
        buf = acc;
        await sb.from("images").update({ params: { ...prm,
          instruction: okOuts.map(({ o, k }) => `Zone ${k + 1}: ${o.instruction}`).join(" "),
          understood: okOuts.map(({ o, k }) => `Zone ${k + 1} : ${o.understood}`).join(" · "),
        } }).eq("id", image.id);
      }
    }

    if (image.kind === "correction" && !prm.instruction && !pre && !buf) {
      // Filet de sécurité : demande non interprétée à la création
      const it = await interpretCorrection(prev, image.feedback ?? "", zonesIn[0] ?? null, prm.avoid, refs, original, product.real_size);
      instruction = it.instruction; region = it.region; productTarget = it.target === "product";
      if (!it.useOriginal) { original = null; origImg = null; } // on ne remet la version d'origine que si le client le demande
      if (it.intent === "label") { editMode = "label"; skipChangeCheck = true; const z = await locateProduct(prev); region = z; }
      await sb.from("images").update({ params: { ...prm, instruction, understood: it.understood, region } }).eq("id", image.id);
    } else if (image.kind === "label") {
      // Réparation d'étiquette : on repère le produit et on ne retouche que lui
      try {
        const r = await gemini(MODELS.text, [{ text: LOCATE_PRODUCT_PROMPT }, imgPart(prev.buf, prev.mime)], { purpose: "localisation produit", json: true, timeoutMs: 40_000 });
        const z = zoneFromBox(parseJson<{ box?: unknown }>(firstText(r)).box, 0.01);
        if (z && z.w * z.h < 0.85) region = z;
      } catch { region = null; }
    }

    // Test « retouche au masque » (photo entière + masque, sans découpe déformée)
    if (!buf && prm.maskEdit && editMode === "edit" && image.kind === "correction" && W && H) {
      try { buf = await maskEditOpenAI({ prev: prev.buf, W, H, region, instruction, product, rules, refs, packshots, signal, timeoutMs: left() }); } catch { buf = null; }
    }
    // Retouche LOCALE : seule la zone est modifiée, le reste de l'image est strictement conservé.
    if (!buf && region && W && H && image.kind !== "format") {
      const lr = { productTarget, clientWords: image.kind === "correction" ? String(prm.original ?? image.feedback ?? "") : "", prev: prev.buf, W, H, region, instruction, mode: editMode, product, rules, refs: [], packshots, original, model, signal } as Parameters<typeof localEditCrop>[0];
      const r = editMode === "label" ? await repairLabel(lr) : await localEditCrop(lr);
      if (r) {
        buf = await pasteBack(prev.buf, r.edited, r.box, region, W, H);
        if ((r as { errors?: string[] }).errors?.length) await sb.from("images").update({ params: { ...prm, not_applied: [`Étiquette : mots encore douteux (${(r as unknown as { errors: string[] }).errors.join(", ")})`] } }).eq("id", image.id);
      }
    }
    // Retouche globale (lumière, fond entier…) : photo entière bordée au format OpenAI, pour qu'elle ne soit ni recadrée ni décalée
    if (!buf && image.kind !== "format" && W && H) {
      try { buf = await maskEditOpenAI({ prev: prev.buf, W, H, region: null, instruction, product, rules, refs, packshots, signal, timeoutMs: left() }); } catch { buf = null; }
    }
    if (!buf) {
      // Modification globale (lumière, fond entier…) ou repli : régénération complète de l'image
      const prompt = image.kind === "format"
        ? formatPrompt({ product, rules, aspect })
        : correctionPrompt({ product, rules, feedback: instruction, mode: editMode, hasOriginal: !!original });
      parts = [{ text: prompt }, imgPart(prev.buf, prev.mime), ...(original ? [imgPart(original.buf, original.mime)] : []), ...packshots.map((p) => imgPart(p.buf, p.mime))];
    }
  }

  let lastErr: unknown;
  let noImage = "";
  const purposeOf = (suffix = "") => (image.kind === "generated" ? "génération" : image.kind === "format" ? "déclinaison format" : "retouche globale") + suffix;
  const base = nInsp > 0 ? parts.slice(0, parts.length - nInsp) : parts;
  const insps = nInsp > 0 ? parts.slice(parts.length - nInsp) : [];
  // Essai normal ; si Google bloque (filtre de sécurité), on retire UNE photo d'inspiration à la fois pour trouver celle qui bloque
  // (un appel bloqué coûte ~0,01 €), en gardant toutes les autres et la même résolution. En dernier recours, sans aucune inspiration.
  const run = async (p: Part[], label: string) => {
    try {
      // Photo neuve : on garde l'image entière de l'IA (pas de coupe à l'aveugle), le recadrage se fait ensuite autour du sujet
      const resp = await gemini(model, p, { purpose: purposeOf(label), image: true, aspect, size: shoot.size, signal, noFit: image.kind === "generated" || redo });
      buf = firstImage(resp);
      if (!buf) noImage = noImageReason(resp);
    } catch (e) { lastErr = e; }
  };
  if (!buf) await run(parts, "");
  if (!buf && image.kind !== "generated") await run(parts, "");
  if (!buf && noImage && image.kind === "generated" && nInsp > 0) {
    for (let k = 0; k < nInsp && !buf; k++) {
      if (nInsp < 2) break;
      await run([...base, ...insps.filter((_, j) => j !== k)], ` (sans inspiration ${k + 1})`);
    }
    if (!buf) await run(base, " (sans inspirations)");
  }
  if (!buf) throw lastErr instanceof Error ? lastErr : new Error(`Google n'a renvoyé aucune image (${noImage || "raison inconnue"})`);

  // Image pilote : vérifiée par les faits avant d'être montrée. Un défaut MESURÉ (produit trop grand ou trop petit,
  // visage en très gros plan sur un avant/après) → elle est refaite une seule fois, avec la raison donnée à l'IA.
  let autoRetry: string | null = null;
  const tpP = (shoot.type_params ?? {}) as TypeParams;
  if (buf && image.kind === "generated" && tpP.pilot === "pending" && left() > 110_000 && !(String(shoot.visual_type) === "ba" && tpP.baZone)) {
    const first: Buffer = buf;
    try {
      const f = await factCheck({ buf: first, mime: "image/png" }, { hasProduct: !noProduct, realSize: product.real_size, people: !noPeople });
      const fm = await sharp(first).metadata();
      const [aw, ah] = String(aspect).split(":").map(Number);
      const keptH = fm.width && fm.height && aw && ah ? Math.min(1, (fm.width * ah) / aw / fm.height) : 1; // part de la hauteur gardée après recadrage
      const closeUp = String(shoot.visual_type) === "ba" && !tpP.baZone && (f.face_frac ?? 0) / keptH > 0.5;
      const why = f.scale === "big" ? "the product was TOO LARGE compared with the hand or the face. Make it clearly smaller, at its real size"
        : f.scale === "small" ? "the product was TOO SMALL compared with the hand or the face. Make it larger, at its real size"
        : closeUp ? "the face filled the frame in an extreme close-up, which distorts it. Step back: a head-and-shoulders portrait where the head takes about half of the image height" : null;
      if (why) {
        buf = null;
        await run([{ text: `${(parts[0] as { text: string }).text}\n\nA PREVIOUS ATTEMPT WAS REJECTED because ${why}. Everything else stays as described.` }, ...parts.slice(1)], " (2e essai automatique)");
        if (buf) autoRetry = f.scale === "big" ? "produit trop grand" : f.scale === "small" ? "produit trop petit" : "visage en trop gros plan";
        else buf = first;
      }
    } catch { buf = first; /* vérification facultative : on garde la première image */ }
  }
  if (!buf) throw new Error("Aucune image produite");

  // Annulée entre-temps : on ne l'enregistre pas et on ne la compte pas
  const { data: cur } = await sb.from("images").select("state, params").eq("id", image.id).single();
  if (!cur || cur.state !== "generating" || (cur.params as any)?.cancelled) return;

  // Retouche sans effet ? (comparaison de pixels gratuite) → 2e tentative renforcée, avec la taille réelle du produit
  let unchanged = false;
  if (image.kind === "correction" && !skipChangeCheck && !/étiquette|etiquette|texte|orthograph|faute|écriture|ecriture|typo/i.test(image.feedback ?? "") && prevImg && buf && !(await hasChanged(prevImg.buf, buf))) {
    const instr = String((cur.params as any)?.instruction ?? image.feedback ?? "");
    const strong = correctionPrompt({
      product, rules, mode: "edit", hasOriginal: !!origImg,
      feedback: `${instr}\nCRITICAL: a previous attempt returned the photo practically unchanged, which is a failure. This time the change MUST be obvious at first glance. ${sizeLine(product)} Redraw the affected elements from scratch if needed, keeping everything else (person, face, hair, background, light, product design and printed texts) the same.`,
    });
    const sp: Part[] = [{ text: strong }, imgPart(prevImg.buf, prevImg.mime), ...(origImg ? [imgPart(origImg.buf, origImg.mime)] : []), ...packshots.map((p) => imgPart(p.buf, p.mime))];
    try {
      void sp;
      const pm = await sharp(prevImg.buf).metadata();
      const nb = await maskEditOpenAI({ prev: prevImg.buf, W: pm.width ?? 0, H: pm.height ?? 0, region: null, instruction: `${instr}\nCRITICAL: a previous attempt returned the photo practically unchanged. This time the change MUST be obvious at first glance. ${sizeLine(product)}`, product, rules, refs: [], packshots, signal, timeoutMs: left() });
      if (nb && (await hasChanged(prevImg.buf, nb))) buf = nb; else unchanged = true;
    } catch { unchanged = true; }
  }

  // Recadrage au format du shooting, autour du sujet repéré ; l'image entière est gardée pour pouvoir recadrer autrement
  let extraParams: Record<string, unknown> = {};
  if (image.kind === "generated" || redo) {
    const mm = await sharp(buf).metadata();
    const MW = mm.width ?? 0, MH = mm.height ?? 0;
    const [aw, ah] = String(aspect).split(":").map(Number);
    if (MW && MH && aw && ah && Math.abs(MW / MH - aw / ah) > 0.01) {
      const subject = sameCrop ? null : await locateSubject({ buf, mime: "image/png" });
      const tz = String(shoot.visual_type) === "ad" ? String((shoot.type_params as TypeParams | null)?.textZone ?? "") : "";
      const fromBefore = (c: { x: number; y: number; w: number; h: number }) => {
        const width = Math.min(MW, Math.max(1, Math.round(c.w * MW))), height = Math.min(MH, Math.max(1, Math.round(c.h * MH)));
        return { left: Math.min(MW - width, Math.max(0, Math.round(c.x * MW))), top: Math.min(MH - height, Math.max(0, Math.round(c.y * MH))), width, height, fits: true };
      };
      const win = sameCrop ? fromBefore(sameCrop) : cropWindow(MW, MH, String(aspect), subject, { textZone: tz });
      const masterPath = `generated/${shoot.id}/${image.id}_m.jpg`;
      const master = await sharp(buf).jpeg({ quality: 94, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer();
      const upM = await sb.storage.from(BUCKET).upload(masterPath, master, { contentType: "image/jpeg", upsert: true });
      buf = await cropTo(buf, win);
      extraParams = { ...(upM.error ? {} : { master_path: masterPath }), crop: { x: win.left / MW, y: win.top / MH, w: win.width / MW, h: win.height / MH }, subject, ...(win.fits ? {} : { subject_cut: true }) };
    }
  }

  if (autoRetry) extraParams = { ...extraParams, auto_retry: autoRetry };
  // Image finale en JPEG haute qualité (≈ 1 Mo au lieu de 3-7 Mo en PNG) + miniature WebP pour les grilles
  const full = await sharp(buf).jpeg({ quality: 94, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer();
  const thumb = await sharp(buf).resize({ width: 640, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
  const path = `generated/${shoot.id}/${image.id}.jpg`;
  const thumbPath = `generated/${shoot.id}/${image.id}_t.webp`;
  const [up, upT] = await Promise.all([
    sb.storage.from(BUCKET).upload(path, full, { contentType: "image/jpeg", upsert: true }),
    sb.storage.from(BUCKET).upload(thumbPath, thumb, { contentType: "image/webp", upsert: true }),
  ]);
  if (up.error) throw new Error("Enregistrement de l'image impossible : " + up.error.message);
  await sb.from("images").update({ path, thumb_path: upT.error ? null : thumbPath, state: "done", model_used: model, error: null, aspect, ...(Object.keys(extraParams).length ? { params: { ...((cur.params as Record<string, unknown>) ?? {}), ...extraParams } } : {}), ...(unchanged ? { qc: UNCHANGED_QC, verdict: "rejected", score: 0 } : {}) }).eq("id", image.id);
  await sb.from("usage_events").insert({ user_id: userId, kind: image.kind, units: 1, model });
  // Avant / après « preuve » : dès qu'une photo de la paire est (re)faite et que les deux existent, le montage est assemblé (sans IA)
  if (String(shoot.visual_type) === "ba" && tpP.baZone && image.kind !== "format") {
    try { await makeBAComposite(sb, shoot, Math.floor(image.variant_index / 2), userId); } catch { /* le montage peut être refait depuis la page */ }
  }
}

function verdict(qc: QC, correction = false) {
  const wrong = qc.texts.filter((t) => t.status === "wrong").length;
  const unread = qc.texts.filter((t) => t.status === "unreadable").length;
  const h = qc.human;
  const humanBad = !!h && h.present !== false && [h.hands_ok, h.fingers_count_ok, h.grip_ok, h.face_ok, h.limbs_ok, h.body_ok, h.accessories_ok].some((x) => x === false);
  const anatomyBad = !qc.anatomy_ok || humanBad;

  const unwanted = !!qc.unwanted_changes && !/^(none|aucun|n\/a|-)?$/i.test(qc.unwanted_changes.trim());
  // Une correction est jugée sur sa demande et sur les dégâts qu'elle cause, pas sur les défauts déjà présents avant :
  // texte du produit faux, main déformée ailleurs, etc. passent en « à vérifier » (le bouton Étiquette sert à les réparer).
  const measured = qc.facts?.scale === "big" || qc.facts?.scale === "small" || qc.framing_ok === false;
  // « ressemble au mannequin » n'a de sens que si un visage est visible (une nature morte ou un détail de mains n'en montre pas)
  const faceSeen = !!qc.facts ? (qc.facts.face_frac ?? 0) > 0 : qc.human?.present !== false;
  const deviant = qc.artifacts_ok === false || (qc.face_matches_model === false && faceSeen);
  const hard = correction
    ? qc.instruction_followed === false || qc.ghost_or_duplicate === true || qc.foreign_logo || qc.matches_reference === false || (qc.edit_quality_0_10 ?? 10) < 5
    : measured || deviant || wrong > 0 || qc.added_text === true || (!!qc.expected_count && !!qc.product_count && qc.product_count !== qc.expected_count) || qc.instruction_followed === false || qc.ghost_or_duplicate === true || qc.all_copies_exact === false || qc.label_orientation_ok === false || !qc.color_ok || !qc.shape_ok || qc.foreign_logo || anatomyBad;
  const soft = qc.text_zone_clear === false || unwanted || (correction && (qc.sharpness_ratio ?? 1) < 0.8) || (correction && (deviant || (qc.edit_quality_0_10 ?? 10) < 8 || wrong > 0 || qc.all_copies_exact === false || anatomyBad || !qc.color_ok || !qc.shape_ok || qc.label_orientation_ok === false))
    || qc.subject_cut === true || qc.skin_natural === false || unread > 1 || !qc.proportion_ok || !qc.angle_ok || (qc.product_height_pct ?? 100) < 8 || qc.realism_0_10 < 6;
  const w = correction ? 0.25 : 1; // poids des défauts hérités dans le score d'une correction
  const score = Math.max(0, Math.min(100, Math.round(
    qc.realism_0_10 * 6 - wrong * 12 * w - unread * 3 * w - (qc.color_ok ? 0 : 20 * w) - (qc.shape_ok ? 0 : 15 * w) - (qc.foreign_logo ? 20 : 0)
    - (anatomyBad ? 15 * w : 0) - (qc.artifacts_ok === false ? 10 * w : 0) - (qc.face_matches_model === false ? 25 : 0) - (correction ? Math.max(0, 8 - (qc.edit_quality_0_10 ?? 8)) * 6 : 0) - (qc.matches_reference === false ? 30 : 0) - (qc.instruction_followed === false ? 40 : 0) - (qc.ghost_or_duplicate ? 20 : 0) - (unwanted ? 10 : 0) - (qc.skin_natural === false ? 15 : 0)
    - (qc.all_copies_exact === false ? 20 * w : 0) - (qc.label_orientation_ok === false ? 15 * w : 0) - (qc.proportion_ok ? 0 : 8) - (qc.angle_ok ? 0 : 5) + 40)));
  let finalScore = score;
  if (correction) {
    // Pour une correction, le score mesure la RETOUCHE (réussite + qualité) ; les défauts hérités de l'image d'origine pèsent peu
    const inherited = Math.min(12, (wrong > 0 ? 3 : 0) + (anatomyBad ? 3 : 0) + (!qc.color_ok ? 3 : 0) + (!qc.shape_ok ? 3 : 0) + (qc.all_copies_exact === false ? 3 : 0));
    let sc = (qc.edit_quality_0_10 ?? 5) * 10 - (qc.ghost_or_duplicate ? 20 : 0) - (unwanted ? 10 : 0) - ((qc.sharpness_ratio ?? 1) < 0.8 ? 15 : 0) - (qc.matches_reference === false ? 30 : 0) - (deviant ? 10 : 0) - inherited;
    if (qc.instruction_followed === false) sc = Math.min(sc, 30);
    finalScore = Math.max(0, Math.min(100, Math.round(sc)));
  }
  return { verdict: (hard ? "rejected" : soft ? "review" : "valid") as ImageRow["verdict"], score: finalScore };
}
export const qualityCheck = async (sb: SupabaseClient, image: ImageRow) => {
  const { data: { user } } = await sb.auth.getUser();
  return withAiCtx({ sb, userId: user?.id ?? "", shootId: image.shoot_id, imageId: image.id }, () => qualityCheckInner(sb, image));
};

async function qualityCheckInner(sb: SupabaseClient, image: ImageRow) {
  if (!image.path) throw new Error("Pas d'image à contrôler");
  const { data: shoot } = await sb.from("shoots").select("product_id, product_ids, product_mode, no_people, no_product, type_params, visual_type").eq("id", image.shoot_id).single();
  const qCast = imageCast(shoot!, image);
  const qPlan = qCast ? { mainId: qCast.products[0] ?? shoot!.product_id, otherIds: qCast.products.slice(1, 4), slots: 1 } : productPlan(shoot!, image);
  const qNoPeople = qCast ? qCast.person === "none" : !!shoot!.no_people;
  const { product, imagePaths } = await loadProduct(sb, qPlan.mainId);
  const pack = await download(sb, product.real_photo_path || imagePaths[0]).catch(() => download(sb, imagePaths[0]));
  const qcOthers: Product[] = [];
  const extraPacks: { buf: Buffer; mime: string }[] = [];
  for (const oid of qPlan.otherIds) {
    try { const o = await loadProduct(sb, oid); qcOthers.push(o.product); extraPacks.push(await download(sb, o.product.real_photo_path || o.imagePaths[0])); } catch { /* ignoré */ }
  }
  let modelRef: { buf: Buffer; mime: string } | null = null;
  const mid = (image as any).model_id as string | null;
  if (mid && !qNoPeople && qCast?.person !== "hands") {
    const { data: m } = await sb.from("models").select("path").eq("id", mid).single();
    if (m?.path) modelRef = await download(sb, m.path).catch(() => null);
  }
  const gen = await download(sb, image.path);
  let before: { buf: Buffer; mime: string } | null = null;
  const instr = (image.params as any)?.instruction as string | undefined;
  // Photo refaite : contrôlée comme une nouvelle photo (tout a changé volontairement)
  if (image.kind === "correction" && image.parent_id && instr && !(image.params as any)?.redo) {
    const { data: par } = await sb.from("images").select("path").eq("id", image.parent_id).single();
    if (par?.path) before = await download(sb, par.path);
  }
  const qcRefs = before ? (await Promise.all((((image.params as any)?.refs as string[] | undefined) ?? []).slice(0, 3).map((p) => download(sb, p).catch(() => null)))).filter(Boolean) as { buf: Buffer; mime: string }[] : [];
  const noProduct = qCast ? qCast.products.length === 0 : !!shoot!.no_product;
  const { data: sa } = await sb.from("shoots").select("analysis, prompt, visual_type, type_params").eq("id", image.shoot_id).single();
  const textZone = sa?.visual_type === "ad" ? String((sa?.type_params as any)?.textZone ?? "") : "";
  const overlay = wantsPhoneUi(String(sa?.analysis ?? ""), String(sa?.prompt ?? ""));
  const qcParts = noProduct
    ? [{ text: qcPromptNoProduct(before ? { instruction: instr!, refCount: qcRefs.length } : undefined, { modelRef: !!modelRef, overlay, formulaOk: !!qCast && !shoot!.no_product }) }, imgPart(gen.buf, gen.mime), ...(before ? [imgPart(before.buf, before.mime)] : []), ...qcRefs.map((r) => imgPart(r.buf, r.mime)), ...(modelRef ? [imgPart(modelRef.buf, modelRef.mime)] : [])]
    : [{ text: qcPrompt(product, before ? { instruction: instr!, refCount: qcRefs.length } : undefined, { modelRef: !!modelRef, others: qcOthers, overlay, textZone }) }, imgPart(pack.buf, pack.mime), imgPart(gen.buf, gen.mime), ...(before ? [imgPart(before.buf, before.mime)] : []), ...qcRefs.map((r) => imgPart(r.buf, r.mime)), ...extraPacks.map((r) => imgPart(r.buf, r.mime)), ...(modelRef ? [imgPart(modelRef.buf, modelRef.mime)] : [])];
  // Les faits mesurés (taille du produit, part du visage) : lancés en parallèle, ils priment sur le jugement à l'œil
  const factsJob = factCheck(gen, { hasProduct: !noProduct, realSize: product.real_size, people: !qNoPeople }).catch(() => null);
  let r: any;
  try { r = await gemini(MODELS.vision, qcParts, { purpose: "contrôle qualité", json: true, timeoutMs: 70_000 }); }
  catch { r = await gemini(MODELS.text, qcParts, { purpose: "contrôle qualité (secours)", json: true, timeoutMs: 35_000 }); } // modèle plus rapide si le premier est trop lent
  const qc = parseJson<QC>(firstText(r));
  qc.texts = qc.texts ?? [];
  if (!noProduct && qcOthers.length) qc.expected_count = 1 + qcOthers.length; // plusieurs produits ensemble : un de chaque, pas plus
  // Un seul produit : un seul exemplaire, sauf si la consigne en demande plusieurs
  else if (!noProduct && !/(plusieurs|deux|trois|quatre|[2-9])\s+(tubes?|flacons?|produits?|exemplaires?|copies?|pots?)/i.test(String(sa?.prompt ?? ""))) qc.expected_count = 1;
  if (noProduct) Object.assign(qc, { texts: [], color_ok: true, shape_ok: true, all_copies_exact: true, label_orientation_ok: true, product_height_pct: 100, hero_foreground: true, proportion_ok: true, angle_ok: true });
  if (before) {
    try { const [a, b] = await Promise.all([sharpness(before.buf), sharpness(gen.buf)]); if (a > 0) qc.sharpness_ratio = Math.round((b / a) * 100) / 100; } catch { /* mesure facultative */ }
  }
  const facts = await factsJob;
  if (facts) {
    qc.facts = facts;
    qc.issues = (qc.issues ?? []) as string[];
    if (facts.scale) {
      // la mesure remplace l'avis à l'œil sur la taille
      qc.proportion_ok = facts.scale === "ok";
      qc.issues = qc.issues.filter((t) => !/trop (grand|gros|petit)|surdimensionn|taille|échelle|echelle/i.test(t));
    }
    // Avant / après : un visage en très gros plan paraît déformé
    if (sa?.visual_type === "ba" && !(sa?.type_params as TypeParams | null)?.baZone && (facts.face_frac ?? 0) > 0.5) { qc.framing_ok = false; facts.issues.push(`Visage en très gros plan (${Math.round((facts.face_frac ?? 0) * 100)} % de la hauteur) : cadrage trop serré, le visage paraît déformé.`); }
    // Pas de visage visible (produit seul, détail de mains, dos) : rien à comparer au mannequin
    if (!(facts.face_frac ?? 0)) { if (qc.face_matches_model === false) qc.face_matches_model = true; qc.issues = qc.issues.filter((t) => !/mannequin|identité|visage (est )?hors cadre/i.test(t)); }
    qc.issues = [...facts.issues, ...qc.issues].slice(0, 6);
  }
  // Le recadrage au format n'a pas pu garder tout le sujet : on le signale (le bouton « Formats » permet de recadrer)
  if ((image.params as any)?.subject_cut) { qc.subject_cut = true; qc.issues = [...((qc.issues ?? []) as string[]), "Le sujet est coupé par le recadrage : ouvrez « Formats » pour choisir le cadrage."].slice(0, 6); }
  const v = verdict(qc, !!before);
  await sb.from("images").update({ qc, verdict: v.verdict, score: v.score }).eq("id", image.id);
  return v;
}
