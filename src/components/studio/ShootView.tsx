"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lightbulb, Archive, BookmarkPlus, Check, Download, LayoutTemplate, MessageSquare, Pencil, RotateCcw, Send, Trash2, Type, X } from "lucide-react";
import { Badge, Btn, Card, INPUT, Label, Lightbox, Modal, Spinner } from "@/components/ui";
import Comments from "./Comments";
import CorrectionModal, { type NoteZone } from "./CorrectionModal";
import CropModal from "./CropModal";
import CastPicker from "./CastPicker";
import { api, apiJob, signUrls, useSignedUrls, usePipeline, useSupabase } from "@/lib/client";
import { FORMATS, FORMAT_PACKS, type ImageRow, type Role } from "@/types";
import { imageLabel, normalizeSlides, normalizeCast, typeName, type Cast } from "@/lib/visualTypes";
import { carouselToItems } from "@/components/ads3/fromCarousel";

interface Props {
  shoot: { id: string; prompt: string; aspect: string; product_id: string; created_by: string; created_at: string; analysis: string | null; inspiration_paths: string[]; engine: string; size: string; no_people?: boolean; visual_type?: string | null; type_params?: { slides?: unknown; shots?: string[]; direction?: string; pilot?: string; count?: number } | null };
  productName: string;
  /** Les produits de la campagne : chaque image peut en montrer certains, ou aucun */
  castProducts?: { id: string; name: string }[];
  modelNames: string[];
  me: { id: string; name: string; role: Role };
  initialImages: ImageRow[];
}

const VERDICT: Record<string, { label: string; tone: "gray" | "amber" | "red" }> = {
  valid: { label: "Rien signalé", tone: "gray" },
  review: { label: "Défaut possible", tone: "amber" },
  rejected: { label: "Défauts signalés", tone: "red" },
};
const REVIEW: Record<string, { label: string; tone: "gray" | "blue" | "green" | "red" }> = {
  draft: { label: "Brouillon", tone: "gray" },
  pending: { label: "À valider", tone: "blue" },
  approved: { label: "Approuvée", tone: "green" },
  rejected: { label: "Refusée", tone: "red" },
};

export default function ShootView({ shoot, productName, castProducts = [], modelNames, me, initialImages }: Props) {
  const sb = useSupabase();
  const router = useRouter();
  const isStaff = me.role !== "creator";
  const [images, setImages] = useState<ImageRow[]>(initialImages);
  const [filter, setFilter] = useState<"all" | "valid" | "review" | "rejected" | "pending" | "approved">("all");
  const [hideRejected, setHideRejected] = useState(false);
  const [sortBy, setSortBy] = useState<"recent" | "score">("recent");
  const [grouped, setGrouped] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [zoom, setZoom] = useState<string | null>(null);
  const [fix, setFix] = useState<string | null>(null);
  const [compare, setCompare] = useState<string | null>(null);
  const [formatFor, setFormatFor] = useState<string | null>(null);
  const [formats, setFormats] = useState<string[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [showConcept, setShowConcept] = useState(false);
  const [conceptName, setConceptName] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [zipping, setZipping] = useState(false);
  const autoQc = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    const { data } = await sb.from("images").select("*").eq("shoot_id", shoot.id).is("deleted_at", null).order("created_at");
    if (data) setImages(data as ImageRow[]);
  }, [sb, shoot.id]);

  const { running, run, cancel, errors } = usePipeline(load);

  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(null), 4000); };

  // Carrousel : le plan (photo + textes de chaque slide) et le passage vers l'éditeur Ads
  const slideInfo = useMemo(() => normalizeSlides(shoot.type_params?.slides).map((x) => x.title || x.photo), [shoot.type_params]);
  const [dressing, setDressing] = useState(false);
  const [cropFor, setCropFor] = useState<ImageRow | null>(null);
  // Campagne avec image pilote : les autres images ne sont créées qu'après validation du pilote
  const [pilot, setPilot] = useState<string | undefined>(shoot.type_params?.pilot);
  const [continuing, setContinuing] = useState(false);
  const isCar = shoot.visual_type === "carousel", isBa = shoot.visual_type === "ba";
  const pilotVersions = images.filter((i) => i.variant_index === 0 && i.kind !== "format" && i.state === "done" && i.path && !i.params?.archived);
  const pilotImg = pilotVersions.sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0];
  const rest = Math.max(0, (shoot.type_params?.count ?? 1) - 1);
  async function validatePilot() {
    setContinuing(true);
    try {
      const r = await apiJob<{ imageIds: string[] }>(sb, `/api/shoots/${shoot.id}/continue`, {});
      setPilot("validated");
      // Avant / après : chaque « après » attend la fin de son « avant » ; sinon tout part en même temps
      if (isBa) { waiting.current = r.imageIds; await load(); } else { await load(); run(r.imageIds); }
      flash(isBa ? "Photo « avant » validée : l'« après » est en cours de création, à partir d'elle." : isCar ? `Couverture validée : ${r.imageIds.length} photo(s) en cours de création, dans le même univers.` : `Pilote validé : ${r.imageIds.length} image(s) en cours de création, dans le même univers.`);
    } catch (e) { flash(e instanceof Error ? e.message : "Erreur"); }
    setContinuing(false);
  }
  // Carrousel du parcours guidé : toutes les photos du plan sont terminées
  const carouselReady = useMemo(() => {
    const want = normalizeSlides(shoot.type_params?.slides).map((x, i) => (x.layout === "text" ? -1 : i)).filter((i) => i >= 0);
    return want.length > 0 && want.every((vi) => images.some((i) => i.variant_index === vi && i.kind !== "format" && i.state === "done" && i.path));
  }, [images, shoot.type_params]);
  // « Autre idée » : l'IA propose une nouvelle idée pour une image, on la lit (et la modifie) avant de payer
  const [ideaFor, setIdeaFor] = useState<ImageRow | null>(null);
  const [ideaHint, setIdeaHint] = useState("");
  const [ideaText, setIdeaText] = useState("");
  const [ideaBusy, setIdeaBusy] = useState<"" | "propose" | "create">("");
  // Ce qu'on voit sur la nouvelle image (produits, personne) : repris de l'image d'origine, modifiable
  const [ideaCast, setIdeaCast] = useState<Cast | null>(null);
  const [ideaCastSet, setIdeaCastSet] = useState(false);
  const sp = shoot as unknown as { no_people?: boolean; no_product?: boolean };
  const canPerson = !sp.no_people;
  function openIdea(img: ImageRow) {
    const tp = (shoot.type_params ?? {}) as { cast?: unknown[]; slides?: unknown };
    const slide = shoot.visual_type === "carousel" ? normalizeSlides(tp.slides)[img.variant_index] : null;
    const known = normalizeCast((img.params as { cast?: unknown } | null)?.cast ?? tp.cast?.[img.variant_index] ?? (slide?.products || slide?.person ? { products: slide.products ?? [], person: slide.person ?? "none" } : null));
    setIdeaCast(known ?? { products: castProducts.slice(0, 1).map((p) => p.id), person: canPerson ? "model" : "none" });
    setIdeaCastSet(!!known);
    setIdeaFor(img); setIdeaHint(""); setIdeaText("");
  }
  const ideaCastBody = () => (ideaCastSet && ideaCast ? { cast: ideaCast } : {});
  async function proposeIdea(hint?: string) {
    if (!ideaFor) return;
    setIdeaBusy("propose");
    try { const r = await api<{ idea: string }>(`/api/images/${ideaFor.id}/idea`, { action: "propose", hint: hint ?? ideaHint, ...ideaCastBody() }); setIdeaText(r.idea); }
    catch (e) { flash(e instanceof Error ? e.message : "Erreur"); }
    setIdeaBusy("");
  }
  async function createIdea() {
    if (!ideaFor || !ideaText.trim()) return;
    setIdeaBusy("create");
    try {
      const r = await api<{ imageId: string }>(`/api/images/${ideaFor.id}/idea`, { action: "create", idea: ideaText, ...ideaCastBody() });
      setIdeaFor(null); await load(); run([r.imageId]);
      flash("Nouvelle idée lancée : l'image arrive dans quelques instants");
    } catch (e) { flash(e instanceof Error ? e.message : "Erreur"); }
    setIdeaBusy("");
  }
  async function dressCarousel() {
    setDressing(true);
    try {
      const { data: kit } = await sb.from("brand_kit").select("fonts, colors, logo_path").eq("id", 1).single();
      const { items, missing } = await carouselToItems({ slides: shoot.type_params?.slides, images, kit: { fonts: kit?.fonts ?? "elegant", colors: kit?.colors ?? [], logo_path: kit?.logo_path ?? null }, aspect: shoot.aspect });
      if (!items.length) { flash("Aucune photo prête pour l'instant."); setDressing(false); return; }
      const fmt = ["4:5", "1:1", "9:16", "16:9"].includes(shoot.aspect) ? shoot.aspect : "4:5";
      const { data, error } = await sb.from("ad_designs").insert({ name: `Carrousel · ${shoot.prompt.slice(0, 40)}`, items, fmt }).select("id").single();
      if (error || !data) throw new Error(error?.message ?? "Création impossible");
      if (missing.length) sessionStorage.setItem(`dress-missing:${data.id}`, missing.join(", "));
      router.push(`/ads/d/${data.id}`);
    } catch (e) { flash(e instanceof Error ? e.message : "Erreur"); setDressing(false); }
  }

  // Lancement des générations demandées depuis le formulaire
  useEffect(() => {
    const key = `run:${shoot.id}`;
    const raw = sessionStorage.getItem(key);
    if (raw) {
      sessionStorage.removeItem(key);
      try {
        const ids = JSON.parse(raw) as string[];
        // Carrousel / avant-après : la slide 1 (ou l'« avant ») d'abord, les autres la reprennent ensuite
        if (shoot.visual_type === "carousel" || shoot.visual_type === "ba") { waiting.current = ids; load(); } else run(ids);
      } catch {}
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const waiting = useRef<string[]>([]);
  useEffect(() => {
    if (!waiting.current.length || !images.length) return;
    const byId = new Map(images.map((i) => [i.id, i]));
    const ready: string[] = [];
    waiting.current = waiting.current.filter((id) => {
      const im = byId.get(id);
      if (!im) return true;
      const firstVi = Math.min(...images.filter((x) => x.kind === "generated").map((x) => x.variant_index));
      const anchorVi = shoot.visual_type === "carousel" ? (im.variant_index === firstVi ? null : firstVi) : (im.variant_index % 2 === 0 ? null : im.variant_index - 1);
      if (anchorVi === null) { ready.push(id); return false; }
      const anc = images.find((x) => x.kind === "generated" && x.variant_index === anchorVi && !x.parent_id);
      if (!anc || (anc.state === "done" && anc.path) || anc.state === "error") { ready.push(id); return false; }
      return true;
    });
    if (ready.length) run(ready);
  }, [images, run, shoot.visual_type]);

  // Contrôle qualité manquant (page rechargée en cours de route)
  useEffect(() => {
    const todo = images.filter((i) => i.state === "done" && !i.qc && !running.has(i.id) && !autoQc.current.has(i.id));
    if (todo.length) { todo.forEach((i) => autoQc.current.add(i.id)); run(todo.map((i) => i.id), true); }
  }, [images, running, run]);

  // Anciennes images (avant les miniatures) : on crée leur miniature en arrière-plan, quelques-unes à la fois
  const thumbTried = useRef<Set<string>>(new Set());
  useEffect(() => {
    const todo = images.filter((i) => i.state === "done" && i.path && !i.thumb_path && !thumbTried.current.has(i.id)).slice(0, 4);
    todo.forEach((i) => { thumbTried.current.add(i.id); api(`/api/images/${i.id}/thumb`).then(load).catch(() => {}); });
  }, [images, load]);

  // Rafraîchissement tant que quelque chose est en cours
  const busy = images.some((i) => i.state === "generating" || (i.state === "done" && !i.qc));
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [busy, load]);

  const urls = useSignedUrls(images.flatMap((i) => [i.path, i.thumb_path]));
  const inspUrls = useSignedUrls(shoot.inspiration_paths);

  const visible = useMemo(() => {
    const list = images.filter((i) => {
      if (!showArchived && i.params?.archived) return false;
      if (hideRejected && i.verdict === "rejected") return false;
      if (filter === "all") return true;
      if (filter === "pending" || filter === "approved") return i.review_status === filter;
      return i.verdict === filter;
    });
    return sortBy === "recent"
      ? list.sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))
      : list.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.variant_index - b.variant_index || a.version - b.version);
  }, [images, filter, hideRejected, showArchived, sortBy]);

  // Regroupement : chaque image d'origine avec toutes ses versions (corrections, étiquette, formats) côte à côte
  const groups = useMemo(() => {
    const byId = new Map(images.map((i) => [i.id, i]));
    const rootOf = (i: ImageRow) => { let c = i; for (let k = 0; k < 12 && c.parent_id && byId.has(c.parent_id); k++) c = byId.get(c.parent_id)!; return c.id; };
    const m = new Map<string, ImageRow[]>();
    visible.forEach((i) => { const r = rootOf(i); m.set(r, [...(m.get(r) ?? []), i]); });
    const arr = Array.from(m.entries()).map(([rootId, items]) => ({ rootId, items: items.sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at)) }));
    const last = (g: { items: ImageRow[] }) => Math.max(...g.items.map((i) => +new Date(i.created_at)));
    const best = (g: { items: ImageRow[] }) => Math.max(...g.items.map((i) => i.score ?? -1));
    return arr.sort((a, b) => (sortBy === "recent" ? last(b) - last(a) : best(b) - best(a)));
  }, [images, visible, sortBy]);

  // La dernière image créée par une correction (pour s'y retrouver)
  const latestFixId = useMemo(() => images.filter((i) => i.kind === "correction" && !i.params?.archived).sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0]?.id, [images]);

  // Plus de relance automatique : chaque essai coûte, c'est vous qui décidez (bouton « Réessayer »).

  /** Annule des générations : elles sont écartées et ne sont pas facturées si l'IA n'a pas fini. */
  async function cancelImages(list: ImageRow[]) {
    if (!list.length) return;
    cancel(list.map((i) => i.id));
    await Promise.all(list.map((i) => sb.from("images").update({ state: "error", error: "Annulée", params: { ...i.params, cancelled: true, archived: true } }).eq("id", i.id)));
    await load();
    flash(list.length > 1 ? `${list.length} générations annulées` : "Génération annulée");
  }

  const archivedCount = images.filter((i) => i.params?.archived).length;
  const counts = useMemo(() => ({
    valid: images.filter((i) => i.verdict === "valid").length,
    review: images.filter((i) => i.verdict === "review").length,
    rejected: images.filter((i) => i.verdict === "rejected").length,
    pending: images.filter((i) => i.review_status === "pending").length,
    approved: images.filter((i) => i.review_status === "approved").length,
    generating: images.filter((i) => i.state === "generating").length,
  }), [images]);

  async function submitFix(img: ImageRow, mode: "edit" | "label", v?: { feedback: string; zones: NoteZone[]; remember: boolean; refs?: string[]; pre?: unknown; maskEdit?: boolean }, avoid?: string, round = 0) {
    try {
      const r = await api<{ imageIds: string[] }>(`/api/images/${img.id}/correct`, { mode, feedback: v?.feedback ?? "", zones: v?.zones ?? [], remember: !!v?.remember, refs: v?.refs ?? [], avoid, round, candidates: 1, pre: v?.pre ?? null, maskEdit: !!v?.maskEdit });
      setFix(null);
      await load(); run(r.imageIds);
      flash(mode === "label" ? "Réparation de l'étiquette lancée" : round > 0 ? `La correction n'a pas marché : je réessaie automatiquement (essai ${round + 1}/2) avec une consigne plus précise` : v?.remember ? "Correction lancée — consigne mémorisée pour ce produit" : "Correction lancée : le résultat sera vérifié automatiquement");
    } catch (e) { flash(e instanceof Error ? e.message : "Erreur"); }
  }

  /** Relance la correction depuis l'image d'origine, en disant à l'IA ce qui n'a pas marché la dernière fois. */
  /** Relance une déclinaison de format ratée : même image source, même format ; l'ancien essai est écarté. */
  async function retryFormat(img: ImageRow) {
    if (!img.parent_id || !img.aspect) return;
    try {
      const r = await api<{ imageIds: string[] }>(`/api/images/${img.parent_id}/formats`, { aspects: [img.aspect] });
      await sb.from("images").update({ params: { ...img.params, archived: true } }).eq("id", img.id);
      await load(); run(r.imageIds);
      flash("Déclinaison relancée");
    } catch (e) { flash(e instanceof Error ? e.message : "Erreur"); }
  }

  /** Refait le montage avant / après (gratuit, sans IA) : autre disposition, étiquettes, mention */
  async function remount(img: ImageRow, opts: { layout?: string; labels?: boolean; mention?: boolean }) {
    try {
      await api(`/api/shoots/${shoot.id}/ba-composite`, { pair: img.params?.pair ?? Math.floor(img.variant_index / 2), layout: opts.layout ?? img.params?.layout, labels: opts.labels ?? img.params?.labels, mention: opts.mention ?? img.params?.mention });
      await load(); flash("Montage refait");
    } catch (e) { flash(e instanceof Error ? e.message : "Erreur"); }
  }

  async function retryFix(img: ImageRow) {
    const parent = images.find((i) => i.id === img.parent_id);
    if (!parent) return;
    const q = img.qc;
    const issues = [
      q?.instruction_followed === false ? "the requested change was not clearly visible" : "",
      q?.ghost_or_duplicate ? "a ghost or duplicate of the old object was left" : "",
      q?.unwanted_changes ? `unrequested changes: ${q.unwanted_changes}` : "",
      q?.comment ?? "",
    ].filter(Boolean).join("; ");
    // les anciennes propositions sont écartées pour ne pas encombrer la page
    await archiveGroup(img, null);
    await submitFix(parent, "edit", { feedback: String(img.params?.original ?? img.feedback ?? ""), zones: ((img.params?.zones as NoteZone[]) ?? (img.params?.zone ? [{ ...(img.params.zone as object), note: "" } as NoteZone] : [])), remember: false, refs: (img.params?.refs as string[]) ?? [], pre: img.params?.redo ? img.params?.pre : undefined, maskEdit: !!img.params?.maskEdit }, issues || "the result did not match the request");
  }

  /** Garde cette proposition et écarte les autres essais du même groupe. */
  async function archiveGroup(keep: ImageRow, _unused: null | undefined = undefined) {
    const g = keep.params?.group;
    if (!g) return;
    const sibs = images.filter((i) => i.params?.group === g && i.id !== keep.id && !i.params?.archived);
    await Promise.all(sibs.map((s) => sb.from("images").update({ params: { ...s.params, archived: true } }).eq("id", s.id)));
    await load();
  }

  async function launchFormats() {
    if (!formatFor) return;
    try {
      const r = await api<{ imageIds: string[] }>(`/api/images/${formatFor}/formats`, { aspects: formats });
      setFormatFor(null); setFormats([]);
      await load(); run(r.imageIds);
      flash(`${r.imageIds.length} déclinaison(s) lancée(s)`);
    } catch (e) { flash(e instanceof Error ? e.message : "Erreur"); }
  }

  async function setReview(img: ImageRow, status: "pending" | "approved" | "rejected" | "draft", comment?: string) {
    const { error } = await sb.from("images").update({ review_status: status }).eq("id", img.id);
    if (error) return flash(error.message.includes("équipe") ? "Seule l'équipe Irizée peut valider" : error.message);
    if (comment?.trim()) await sb.from("comments").insert({ image_id: img.id, user_id: me.id, body: comment.trim(), author_name: me.name, author_role: me.role });
    if (status === "approved" || status === "rejected") fetch("/api/learn", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", keepalive: true }).catch(() => {});
    flash(status === "pending" ? "Soumise à validation" : status === "approved" ? "Image approuvée" : status === "rejected" ? "Image refusée" : "Remise en brouillon");
    load(); router.refresh();
  }

  /** Met des images à la corbeille (restaurables pendant 30 jours). */
  async function deleteImages(list: ImageRow[], ask = true) {
    if (!list.length) return;
    if (ask && !confirm(list.length === 1 ? "Mettre cette image à la corbeille ?" : `Mettre ces ${list.length} images à la corbeille ?`)) return;
    cancel(list.filter((i) => i.state === "generating").map((i) => i.id));
    await sb.from("images").update({ deleted_at: new Date().toISOString() }).in("id", list.map((i) => i.id));
    setSelected(new Set());
    await load();
    flash(list.length === 1 ? "Image mise à la corbeille" : `${list.length} images mises à la corbeille`);
  }
  const removeImage = (img: ImageRow) => deleteImages([img]);
  const toggleSel = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const failed = images.filter((i) => i.state === "error");


  const fileName = (img: ImageRow) => `irizee_${productName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}_${(img.aspect ?? shoot.aspect).replace(":", "x")}_${img.id.slice(0, 6)}.${img.path?.split(".").pop() ?? "jpg"}`;

  async function downloadZip(list: ImageRow[]) {
    setZipping(true);
    try {
      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();
      const u = await signUrls(sb, list.map((i) => i.path!));
      await Promise.all(list.map(async (i) => { const b = await (await fetch(u[i.path!])).blob(); zip.file(fileName(i), b); }));
      const blob = await zip.generateAsync({ type: "blob" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `irizee_${productName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}_${shoot.id.slice(0, 6)}.zip`; a.click();
    } finally { setZipping(false); }
  }

  async function saveConcept() {
    if (!conceptName.trim()) return;
    const { error } = await sb.from("concepts").insert({ name: conceptName.trim(), prompt: shoot.prompt, aspect: shoot.aspect, inspiration_paths: shoot.inspiration_paths, analysis: shoot.analysis, created_by: me.id });
    setShowConcept(false); setConceptName("");
    flash(error ? error.message : "Concept enregistré dans la bibliothèque");
  }

  async function deleteShoot() {
    if (!confirm("Mettre ce shooting à la corbeille ? Tu pourras le restaurer pendant 30 jours.")) return;
    await sb.from("shoots").update({ deleted_at: new Date().toISOString() }).eq("id", shoot.id);
    router.push("/trash"); router.refresh();
  }

  const approved = images.filter((i) => i.review_status === "approved" && i.path);
  const chip = (k: typeof filter, label: string, n?: number) => (
    <button key={k} onClick={() => setFilter(k)} className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${filter === k ? "bg-[#2B6EE8] text-white border-[#2B6EE8]" : "bg-white text-[#6B6B72] border-[#E4E4E7] hover:bg-[#F4F4F5]"}`}>
      {label}{n !== undefined ? ` · ${n}` : ""}
    </button>
  );

  return (
    <div>
      <div className="mb-5">
        <Link href="/shoots" className="text-xs text-[#6B6B72] hover:text-[#2B6EE8]">← Tous les shootings</Link>
        <div className="flex flex-wrap items-start justify-between gap-3 mt-1">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">{productName}</h1>
            <p className="text-sm text-[#6B6B72] max-w-3xl mt-0.5">{shoot.prompt}</p>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {shoot.visual_type && shoot.visual_type !== "photo" && <Badge tone="blue">{typeName(shoot.visual_type)}</Badge>}
              <Badge tone="blue">{FORMATS[shoot.aspect]?.short ?? shoot.aspect}</Badge>
              <Badge>{shoot.no_people ? "Sans personne" : modelNames.length ? `${modelNames.length > 1 ? "Mannequins" : "Mannequin"} : ${modelNames.join(", ")}` : (shoot.type_params?.pilot ? "Mannequin créé par l'IA" : "Mannequins variés (IA)")}</Badge>
              <Badge>{new Date(shoot.created_at).toLocaleDateString("fr-FR")}</Badge>
            </div>
          </div>
          <div className="flex gap-2 flex-wrap">
            {approved.length > 0 && <Btn size="sm" variant="soft" onClick={() => downloadZip(approved)} disabled={zipping}>{zipping ? <Spinner /> : <Archive size={13} />} ZIP des approuvées ({approved.length})</Btn>}
            {isStaff && shoot.visual_type === "carousel" && <Btn size="sm" onClick={dressCarousel} disabled={dressing}>{dressing ? <Spinner className="border-white/40 border-t-white" /> : <Type size={13} />} Habiller le carrousel</Btn>}
            <Link href={`/studio?again=${shoot.id}`}><Btn size="sm" variant="soft"><RotateCcw size={13} /> Recommencer</Btn></Link>
            {isStaff && <Btn size="sm" variant="ghost" onClick={() => setShowConcept(true)}><BookmarkPlus size={13} /> Enregistrer comme concept</Btn>}
            {isStaff && <Btn size="sm" variant="danger" onClick={deleteShoot}><Trash2 size={13} /></Btn>}
          </div>
        </div>
        {pilot === "pending" && (
          <div className="mt-3 bg-[#EBF2FF] border border-[#C9D9F8] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-[#1F3F7A] max-w-2xl">
              <b>{isBa ? "Étape 3 : la photo « avant »." : isCar ? "Étape 5 : la slide de couverture." : "Étape 4 : l'image pilote."}</b>{" "}
              {!pilotImg ? "Elle est en cours de création (1 à 2 minutes). Vous n'avez payé qu'une image."
                : isBa ? `Si elle vous plaît, validez-la : la photo « après » sera créée à partir d'elle (même personne, même cadrage, même lumière, seule la peau change), puis les deux seront assemblées en une seule image${rest > 1 ? `, puis les ${(rest - 1) / 2} autre(s) paire(s)` : ""}. Sinon, utilisez « Corriger » sous l'image.`
                : isCar ? `Si elle vous plaît, validez-la : les ${rest} autres photos du carrousel seront créées dans le même univers (même style, même lumière${shoot.no_people ? "" : ", même mannequin"}). Sinon, utilisez « Corriger » ou « Autre idée » sous l'image, ou changez de direction.`
                : `Si elle vous plaît, validez-la : les ${rest} autres images seront créées à partir d'elle (même décor, même lumière, même style). Sinon, utilisez « Corriger » ou « Autre idée » sous l'image, ou changez de direction.`}
              {pilotVersions.length > 1 && <span className="block mt-1 text-[12px]">Il y a {pilotVersions.length} versions : c&apos;est la plus récente qui sert de modèle. Mettez à la corbeille celles que vous ne voulez pas.</span>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Btn onClick={validatePilot} disabled={!pilotImg || continuing}>{continuing ? <Spinner className="border-white/40 border-t-white" /> : <Check size={14} />} {isBa ? (rest > 1 ? "Valider et créer l'« après » et les autres paires" : "Valider et créer l'« après »") : isCar ? `Valider et créer les ${rest} autres photos` : `Valider et créer les ${rest} autres`}</Btn>
              <Link href={`/studio?again=${shoot.id}`}><Btn variant="ghost">{isBa ? "Recommencer autrement" : "Changer de direction"}</Btn></Link>
            </div>
          </div>
        )}
        {isCar && pilot === "validated" && carouselReady && (
          <div className="mt-3 bg-[#E7F6EC] border border-[#BFE5CB] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-[#14532D] max-w-2xl"><b>Étape 6 : les textes.</b> Toutes les photos du carrousel sont prêtes. « Habiller le carrousel » pose les titres et les textes du plan sur chaque slide, dans l&apos;éditeur Ads : vous pourrez tout déplacer et modifier.</p>
            <Btn onClick={dressCarousel} disabled={dressing}>{dressing ? <Spinner className="border-white/40 border-t-white" /> : <Type size={14} />} Habiller le carrousel</Btn>
          </div>
        )}
        {shoot.type_params?.direction && <p className="mt-3 text-[12px] text-[#3F3F46] bg-white border border-[#E4E4E7] rounded-2xl px-4 py-3 max-w-4xl"><b>Direction artistique :</b> {shoot.type_params.direction}</p>}
        {shoot.visual_type === "carousel" && normalizeSlides(shoot.type_params?.slides).length > 0 && (
          <details className="mt-3 bg-white border border-[#E4E4E7] rounded-2xl px-4 py-3">
            <summary className="text-sm font-semibold cursor-pointer">Plan du carrousel ({normalizeSlides(shoot.type_params?.slides).length} slides)</summary>
            <ol className="mt-2 space-y-1.5 text-xs">
              {normalizeSlides(shoot.type_params?.slides).map((x, i) => (
                <li key={i} className="flex gap-2">
                  <span className="font-bold w-14 shrink-0">Slide {i + 1}</span>
                  <span className="min-w-0"><b>{x.title || "—"}</b>{x.body ? ` · ${x.body}` : ""}<span className="block text-[#6B6B72]">{x.layout === "text" ? "Slide texte seule (faite dans l'éditeur, sans photo)" : `Photo : ${x.photo || "au choix de l'IA"}`}</span></span>
                </li>
              ))}
            </ol>
          </details>
        )}
        {inspUrls && shoot.inspiration_paths.length > 0 && (
          <div className="flex gap-2 mt-3">
            {shoot.inspiration_paths.map((p) => inspUrls[p] && /* eslint-disable-next-line @next/next/no-img-element */ <img key={p} src={inspUrls[p]} alt="Inspiration" onClick={() => setZoom(inspUrls[p])} className="w-12 h-14 rounded-lg object-cover border border-[#E4E4E7] cursor-zoom-in" />)}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-5">
        {chip("all", "Toutes", images.length)}
        {chip("valid", "Rien signalé", counts.valid)}
        {chip("review", "Défaut possible", counts.review)}
        {chip("rejected", "Défauts signalés", counts.rejected)}
        <span className="w-px h-5 bg-[#E4E4E7] mx-1" />
        {chip("pending", "En validation", counts.pending)}
        {chip("approved", "Approuvées", counts.approved)}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!selectMode ? (
            <>
              {failed.length > 0 && <Btn size="sm" variant="danger" onClick={() => deleteImages(failed)}><Trash2 size={12} /> Corbeille : les échecs ({failed.length})</Btn>}
              <Btn size="sm" variant="ghost" onClick={() => setSelectMode(true)}><Check size={12} /> Sélectionner</Btn>
            </>
          ) : (
            <>
              <span className="text-xs text-[#6B6B72]">{selected.size} sélectionnée(s)</span>
              <Btn size="sm" variant="ghost" onClick={() => setSelected(selected.size === visible.length ? new Set() : new Set(visible.map((i) => i.id)))}>{selected.size === visible.length ? "Tout désélectionner" : "Tout sélectionner"}</Btn>
              <Btn size="sm" variant="danger" disabled={!selected.size} onClick={() => deleteImages(images.filter((i) => selected.has(i.id)))}><Trash2 size={12} /> Corbeille ({selected.size})</Btn>
              <Btn size="sm" variant="ghost" onClick={() => { setSelectMode(false); setSelected(new Set()); }}>Terminer</Btn>
            </>
          )}
        </div>
        <label className="flex items-center gap-1.5 text-xs text-[#6B6B72]"><input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> Regrouper les versions d&apos;une même image</label>
        <label className="flex items-center gap-1.5 text-xs text-[#6B6B72]">Trier :
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as "recent" | "score")} className="rounded-lg border border-[#E4E4E7] bg-white px-2 py-1 text-xs">
            <option value="recent">Plus récentes d&apos;abord</option>
            <option value="score">Meilleur score d&apos;abord</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-xs text-[#6B6B72]"><input type="checkbox" checked={hideRejected} onChange={(e) => setHideRejected(e.target.checked)} /> Masquer celles avec défauts</label>
        {archivedCount > 0 && <label className="flex items-center gap-1.5 text-xs text-[#6B6B72]"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Afficher les essais écartés ({archivedCount})</label>}
      </div>
      <p className="text-[11px] text-[#6B6B72] -mt-3 mb-4">Le contrôle automatique signale des faits (texte de l&apos;étiquette, taille du produit, mains, visage). « Rien signalé » ne veut pas dire que la photo est bonne : c&apos;est vous qui jugez.</p>
      {counts.generating > 0 && <div className="text-xs text-[#6B6B72] mb-3 flex flex-wrap items-center gap-3"><span className="flex items-center gap-2"><Spinner /> {counts.generating} image(s) en cours de génération — tu peux rester sur cette page.</span><Btn size="sm" variant="danger" onClick={() => { if (confirm(`Annuler les ${counts.generating} générations en cours ?`)) cancelImages(images.filter((i) => i.state === "generating")); }}><X size={12} /> Tout annuler</Btn></div>}

      {(() => {
        const renderCard = (img: ImageRow) => {
          const url = img.path ? urls[img.path] : undefined;
          const generating = img.state === "generating";
          const stuck = generating && !running.has(img.id) && Date.now() - new Date(img.created_at).getTime() > 180_000;
          const v = img.verdict ? VERDICT[img.verdict] : null;
          const qc = img.qc;
          const mine = img.created_by === me.id;
          return (
            <Card key={img.id} className={`overflow-hidden flex flex-col relative ${selectMode ? "cursor-pointer" : ""} ${selected.has(img.id) ? "ring-2 ring-[#2B6EE8]" : ""}`} onClick={selectMode ? () => toggleSel(img.id) : undefined}>
              {selectMode && (
                <span className={`absolute top-2 right-2 z-10 w-6 h-6 rounded-md border-2 flex items-center justify-center text-white text-sm font-bold ${selected.has(img.id) ? "bg-[#2B6EE8] border-[#2B6EE8]" : "bg-white/90 border-[#C0C0C8]"}`}>{selected.has(img.id) ? "✓" : ""}</span>
              )}
              <div className="relative bg-[#F4F4F5]" style={{ aspectRatio: (img.aspect ?? shoot.aspect).replace(":", " / ") }}>
                {img.state === "error" ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center">
                    <p className="text-sm font-semibold text-[#E8444A]">Échec</p>
                    <p className="text-[11px] text-[#6B6B72]">{(errors[img.id] ?? img.error ?? "").slice(0, 160)}</p>
                    <Btn size="sm" variant="ghost" onClick={() => { sb.from("images").update({ state: "generating", error: null }).eq("id", img.id).then(() => { load(); run([img.id]); }); }}><RotateCcw size={12} /> Relancer</Btn>
                    <Btn size="sm" variant="danger" onClick={() => deleteImages([img], false)}><Trash2 size={12} /> Supprimer</Btn>
                  </div>
                ) : generating ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-[#6B6B72]">
                    <Spinner className="w-6 h-6" /> Génération…
                    <Btn size="sm" variant="ghost" onClick={() => cancelImages([img])}><X size={12} /> Annuler</Btn>
                    {stuck && <Btn size="sm" variant="ghost" onClick={() => run([img.id])}><RotateCcw size={12} /> Relancer</Btn>}
                  </div>
                ) : url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={img.thumb_path && urls[img.thumb_path] ? urls[img.thumb_path] : url} alt="" loading="lazy" decoding="async" onClick={() => setZoom(url)} className="w-full h-full object-cover cursor-zoom-in" />
                ) : <div className="absolute inset-0 flex items-center justify-center"><Spinner /></div>}
                {img.state === "done" && (
                  <div className="absolute top-2 left-2 right-2 flex justify-between items-start gap-1">
                    <div className="flex flex-col gap-1 items-start">
                      {v ? <Badge tone={v.tone} className="bg-white/95">{v.label}</Badge> : <Badge tone="gray" className="bg-white/95"><Spinner className="w-3 h-3" /> Contrôle…</Badge>}
                      {(img.kind !== "generated" || img.version > 1) && <Badge tone="blue" className="bg-white/95">{img.params?.composite ? "Montage avant / après" : img.kind === "format" ? `Format ${FORMATS[img.aspect ?? ""]?.short ?? img.aspect}` : img.params?.n > 1 ? `Proposition ${img.params.i}/${img.params.n}` : `Version ${img.version}`}</Badge>}
                      {imageLabel(shoot.visual_type, img.variant_index) && <Badge tone="gray" className="bg-white/95">{imageLabel(shoot.visual_type, img.variant_index)}{shoot.visual_type === "carousel" && slideInfo[img.variant_index] ? ` · ${slideInfo[img.variant_index].slice(0, 40)}` : ""}</Badge>}
                      {img.id === latestFixId && <Badge tone="blue" className="bg-white/95">★ Dernière corrigée</Badge>}
                      {img.params?.archived && <Badge tone="gray" className="bg-white/95">Écartée</Badge>}
                    </div>
                    {/* plus de note sur 100 : le contrôle signale des défauts, il ne juge pas la qualité */}
                  </div>
                )}
              </div>

              {img.state === "done" && (
                <div className="p-3.5 flex flex-col gap-2.5 text-[12px] flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={REVIEW[img.review_status].tone}>{REVIEW[img.review_status].label}</Badge>
                    {img.feedback && <span className="text-[11px] text-[#A0A0A8] truncate" title={img.feedback}>{img.feedback}</span>}
                  </div>
                  {img.kind === "generated" && (img.params?.idea || shoot.type_params?.shots?.[img.variant_index]) && <p className="text-[#3F3F46] bg-[#F4F4F5] rounded-lg px-2.5 py-1.5 leading-snug"><span className="font-semibold">Idée :</span> {String(img.params?.idea ?? shoot.type_params?.shots?.[img.variant_index])}</p>}
                  {img.params?.auto_retry && <p className="text-[#52525B] bg-[#F4F4F5] rounded-lg px-2.5 py-1.5 leading-snug">Image refaite une fois automatiquement avant de vous être montrée : le premier essai avait un défaut mesuré ({String(img.params.auto_retry)}).</p>}
                  {img.params?.subject_cut && <p className="text-[#7A4B00] bg-[#FFF4D6] rounded-lg px-2.5 py-1.5 leading-snug">Le sujet ne tient pas en entier dans ce format. Ouvrez « Formats » pour choisir le cadrage ou un autre format.</p>}
                  {img.params?.understood && <p className="text-[#2B6EE8] bg-[#EBF2FF] rounded-lg px-2.5 py-1.5 leading-snug"><span className="font-semibold">Compris :</span> {String(img.params.understood)}</p>}
                  {img.kind === "correction" && qc && qc.instruction_followed !== undefined && (
                    <p className={`leading-snug font-semibold ${qc.instruction_followed && !qc.ghost_or_duplicate ? "text-[#16A249]" : "text-[#E8444A]"}`}>
                      {qc.instruction_followed && !qc.ghost_or_duplicate ? "✓ Ta demande a été faite" : qc.ghost_or_duplicate ? "✗ Un reste de l'ancien élément est visible" : "✗ Ta demande n'est pas visible"}
                      {qc.unwanted_changes && !/^(none|aucun|-)?$/i.test(qc.unwanted_changes.trim()) && <span className="block font-normal text-[#B45309]">Autres changements : {qc.unwanted_changes}</span>}
                    </p>
                  )}
                  {img.params?.not_applied?.length > 0 && (
                    <p className="text-[#E8444A] bg-red-50 rounded-lg px-2.5 py-1.5 leading-snug"><span className="font-semibold">Non appliqué :</span> {(img.params.not_applied as string[]).join(" · ")}</p>
                  )}
                  {qc?.issues && qc.issues.length > 0 && (
                    <div className="text-[#E8444A] bg-red-50 rounded-lg px-2.5 py-1.5 leading-snug">
                      <p className="font-semibold">Problèmes détectés :</p>
                      <ul className="list-disc pl-4">{qc.issues.slice(0, 5).map((t, k) => <li key={k}>{t}</li>)}</ul>
                    </div>
                  )}
                  {img.kind === "correction" && qc?.sharpness_ratio !== undefined && qc.sharpness_ratio < 0.8 && (
                    <p className="text-[#B45309] bg-amber-50 rounded-lg px-2.5 py-1.5 leading-snug"><span className="font-semibold">Netteté en baisse :</span> cette version est {Math.round((1 - qc.sharpness_ratio) * 100)} % moins nette que l&apos;image corrigée. Compare avec « Avant / après » : la version précédente reste intacte.</p>
                  )}
                  {img.kind === "correction" && qc?.edit_quality_0_10 !== undefined && qc.edit_quality_0_10 < 8 && (
                    <p className="text-[#B45309] bg-amber-50 rounded-lg px-2.5 py-1.5 leading-snug"><span className="font-semibold">Qualité de la retouche : {qc.edit_quality_0_10}/10.</span> {qc.edit_defects || "À vérifier à l'œil."}</p>
                  )}
                  {img.kind === "correction" && qc?.instruction_followed && qc.texts.some((t) => t.status === "wrong") && (
                    <p className="text-[#B45309] bg-amber-50 rounded-lg px-2.5 py-1.5 leading-snug">Le texte du produit est faux (ce n&apos;est pas dû à cette correction). Clique sur <b>Étiquette</b> pour le réparer.</p>
                  )}
                  {qc?.comment && <p className="text-[#6B6B72] leading-snug">{qc.comment}</p>}
                  {qc && (
                    <details className="text-[#6B6B72]">
                      <summary className="cursor-pointer text-[11px] font-semibold text-[#A0A0A8]">Détail du contrôle</summary>
                      <ul className="mt-1.5 space-y-0.5">
                        {qc.texts.map((t, k) => (
                          <li key={k} className={t.status === "ok" ? "text-[#16A249]" : t.status === "wrong" ? "text-[#E8444A]" : t.status === "hidden" ? "text-[#A0A0A8]" : "text-[#B45309]"}>
                            {t.status === "ok" ? "✓" : t.status === "wrong" ? "✗" : t.status === "hidden" ? "–" : "?"} {t.expected}{t.status === "wrong" ? ` → lu « ${t.read} »` : t.status === "hidden" ? " (masqué : normal)" : ""}
                          </li>
                        ))}
                        <li>{qc.color_ok ? "✓" : "✗"} couleur / matière · {qc.shape_ok ? "✓" : "✗"} forme · {qc.anatomy_ok ? "✓" : "✗"} mains / visage</li>
                        {qc.human && qc.human.present !== false && (
                          <li>{qc.human.fingers_count_ok !== false && qc.human.hands_ok !== false ? "✓" : "✗"} doigts / mains · {qc.human.grip_ok !== false ? "✓" : "✗"} prise du produit · {qc.human.face_ok !== false ? "✓" : "✗"} visage · {qc.human.limbs_ok !== false ? "✓" : "✗"} membres · {qc.human.body_ok !== false ? "✓" : "✗"} corps · {qc.human.accessories_ok !== false ? "✓" : "✗"} accessoires</li>
                        )}
                        {qc.face_matches_model !== undefined && <li>{qc.face_matches_model ? "✓" : "✗"} ressemble au mannequin choisi</li>}
                        {qc.artifacts_ok !== undefined && <li>{qc.artifacts_ok ? "✓" : "✗"} pas d&apos;artefact (textures fondues, objets fusionnés, produit coupé)</li>}
                        <li>{qc.hero_foreground ? "✓" : "✗"} produit en héros ({qc.product_height_pct}% de la hauteur) · {qc.proportion_ok ? "✓" : "✗"} échelle</li>
                      </ul>
                    </details>
                  )}

                    <div className="flex flex-wrap gap-1.5 mt-auto">
                      {img.params?.composite ? (
                        <>
                          <Btn size="sm" variant="ghost" onClick={() => remount(img, { layout: img.params?.layout === "haut" ? "cote" : "haut" })}>{img.params?.layout === "haut" ? "Mettre côte à côte" : "Mettre haut / bas"}</Btn>
                          <Btn size="sm" variant="ghost" onClick={() => remount(img, { labels: !img.params?.labels })}>{img.params?.labels ? "Sans étiquettes" : "Avec étiquettes"}</Btn>
                          <Btn size="sm" variant="ghost" onClick={() => remount(img, { mention: !img.params?.mention })}>{img.params?.mention ? "Sans « Illustration »" : "Mention « Illustration »"}</Btn>
                        </>
                      ) : <Btn size="sm" variant="ghost" onClick={() => setFix(img.id)}><Pencil size={12} /> Corriger</Btn>}
                      {img.kind !== "format" && shoot.visual_type !== "ba" && <Btn size="sm" variant="ghost" onClick={() => openIdea(img)} title="Une autre idée de photo pour cette image"><Lightbulb size={12} /> Autre idée</Btn>}
                      {img.kind === "correction" && img.params?.n > 1 && !img.params?.archived && <Btn size="sm" onClick={() => { archiveGroup(img); flash("Proposition gardée, les autres sont écartées"); }}><Check size={12} /> Garder celle-ci</Btn>}
                      {img.kind === "format" && !img.params?.composite && !img.params?.archived && <Btn size="sm" variant="ghost" onClick={() => retryFormat(img)} title="Refait cette déclinaison depuis la même image"><RotateCcw size={12} /> Réessayer</Btn>}
                      {img.kind === "correction" && !img.params?.archived && <Btn size="sm" variant="ghost" onClick={() => retryFix(img)} title="Relance en tenant compte de ce qui n'a pas marché"><RotateCcw size={12} /> Réessayer</Btn>}
                      {img.path && <Btn size="sm" variant="ghost" onClick={() => setCropFor(img)} title="Recadrer ou créer un autre format, à la souris (gratuit)"><LayoutTemplate size={12} /> Formats</Btn>}
                      <details className="relative">
                        <summary className="list-none cursor-pointer inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-xl border border-[#E4E4E7] bg-white hover:bg-[#F4F4F5]">Plus</summary>
                        <div className="absolute z-20 bottom-full mb-1 left-0 w-64 bg-white border border-[#E4E4E7] rounded-xl shadow-lg p-1.5 flex flex-col gap-0.5">
                          {img.parent_id && img.kind !== "format" && <button type="button" className="text-left text-xs px-2.5 py-2 rounded-lg hover:bg-[#F4F4F5]" onClick={() => setCompare(img.id)}>Comparer avant / après</button>}
                          <button type="button" className="text-left text-xs px-2.5 py-2 rounded-lg hover:bg-[#F4F4F5]" onClick={() => submitFix(img, "label")}>Réparer le texte de l&apos;étiquette (1 image payante)</button>
                          <button type="button" className="text-left text-xs px-2.5 py-2 rounded-lg hover:bg-[#F4F4F5]" onClick={() => { setFormatFor(img.id); setFormats([]); }}>Faire redessiner dans un autre format par l&apos;IA (payant)</button>
                          {url && <a href={url} download={fileName(img)} className="text-left text-xs px-2.5 py-2 rounded-lg hover:bg-[#F4F4F5] text-[#0A0A0B]">Télécharger l&apos;image</a>}
                        </div>
                      </details>
                      {(isStaff || mine) && <Btn size="sm" variant="ghost" onClick={() => setOpen({ ...open, [img.id]: !open[img.id] })}><MessageSquare size={12} /></Btn>}
                      {isStaff && <Btn size="sm" variant="danger" onClick={() => removeImage(img)}><Trash2 size={12} /></Btn>}
                    </div>

                  {/* Validation */}
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#F0F0F1]">
                    {img.review_status === "draft" && <Btn size="sm" variant="soft" onClick={() => setReview(img, "pending")}><Send size={12} /> Soumettre à validation</Btn>}
                    {img.review_status === "pending" && !isStaff && <Btn size="sm" variant="ghost" onClick={() => setReview(img, "draft")}>Retirer de la validation</Btn>}
                    {isStaff && img.review_status !== "approved" && <Btn size="sm" onClick={() => setReview(img, "approved")}><Check size={12} /> Approuver</Btn>}
                    {isStaff && img.review_status !== "rejected" && <Btn size="sm" variant="danger" onClick={() => { const c = prompt("Motif du refus (visible dans les commentaires) :"); if (c !== null) setReview(img, "rejected", c); }}><X size={12} /> Refuser</Btn>}
                    {isStaff && img.review_status !== "draft" && <Btn size="sm" variant="ghost" onClick={() => setReview(img, "draft")}>Brouillon</Btn>}
                  </div>
                  {open[img.id] && <Comments imageId={img.id} me={me} />}
                </div>
              )}
            </Card>
          );
        };
        if (!grouped) return <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{visible.map((img) => <div key={img.id}>{renderCard(img)}</div>)}</div>;
        return (
          <div className="space-y-6">
            {groups.map((g, gi) => (
              <section key={g.rootId}>
                <p className="text-xs font-semibold text-[#6B6B72] mb-2">Image {(images.find((x) => x.id === g.rootId)?.variant_index ?? groups.length - gi - 1) + 1} · {g.items.length} version{g.items.length > 1 ? "s" : ""}{g.items.length > 1 ? " (de l'originale à la plus récente, de gauche à droite)" : ""}</p>
                <div className="flex gap-4 overflow-x-auto pb-3">
                  {g.items.map((img) => <div key={img.id} className="w-[300px] sm:w-[340px] flex-shrink-0">{renderCard(img)}</div>)}
                </div>
              </section>
            ))}
          </div>
        );
      })()}
      {visible.length === 0 && <p className="text-sm text-[#6B6B72] text-center py-10">Aucune image dans ce filtre.</p>}

      <Lightbox src={zoom} onClose={() => setZoom(null)} />
      {fix && (() => {
        const img = images.find((i) => i.id === fix);
        if (!img?.path) return null;
        // Chaîne des versions (de l'originale à l'image courante) : on peut repartir d'une version précédente
        const chain: ImageRow[] = []; let cur: ImageRow | undefined = img;
        for (let k = 0; cur && k < 8; k++) { if (cur.path) chain.unshift(cur); cur = images.find((i) => i.id === cur!.parent_id); }
        const bases = chain.map((c, k) => ({ id: c.id, label: k === 0 && !c.parent_id ? "Originale" : `Version ${c.version}`, url: (c.thumb_path && urls[c.thumb_path]) || urls[c.path!] })).filter((b) => b.url);
        return bases.length ? (
          <CorrectionModal bases={bases} currentId={img.id} aspect={img.aspect ?? shoot.aspect} isStaff={isStaff} onClose={() => setFix(null)}
            onSubmit={(v) => submitFix(images.find((i) => i.id === v.baseId) ?? img, "edit", v)} />
        ) : null;
      })()}
      {compare && (() => { const img = images.find((i) => i.id === compare); const par = images.find((i) => i.id === img?.parent_id); const a = par?.path ? urls[par.path] : undefined; const b = img?.path ? urls[img.path] : undefined; return img && a && b ? (
        <Modal title="Avant / après" onClose={() => setCompare(null)} wide>
          <div className="grid grid-cols-2 gap-3">
            <div><p className="text-[11px] font-semibold text-[#A0A0A8] uppercase tracking-widest mb-1.5">Avant</p>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={a} alt="Avant" className="w-full rounded-xl border border-[#E4E4E7]" /></div>
            <div><p className="text-[11px] font-semibold text-[#2B6EE8] uppercase tracking-widest mb-1.5">Après</p>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={b} alt="Après" className="w-full rounded-xl border border-[#2B6EE8]" /></div>
          </div>
          {img.feedback && <p className="text-sm text-[#6B6B72] mt-3">Demande : {img.feedback}</p>}
        </Modal>
      ) : null; })()}
      {cropFor && cropFor.path && (
        <CropModal image={{ id: cropFor.id, path: cropFor.path, aspect: cropFor.aspect ?? shoot.aspect, params: cropFor.params }} onClose={() => setCropFor(null)}
          onDone={async (m) => { setCropFor(null); await load(); flash(m); }} />
      )}
      {ideaFor && (
        <Modal title={`Autre idée${imageLabel(shoot.visual_type, ideaFor.variant_index) ? ` · ${imageLabel(shoot.visual_type, ideaFor.variant_index)}` : ""}`} onClose={() => setIdeaFor(null)}>
          <div className="space-y-3">
            {ideaCast && (castProducts.length > 0 || canPerson) && (
              <CastPicker name="nouvelle image" products={sp.no_product ? [] : castProducts} canPerson={canPerson} value={ideaCast} onChange={(c) => { setIdeaCast(c); setIdeaCastSet(true); }} />
            )}
            <div>
              <Label>Une envie pour la nouvelle idée ? (facultatif)</Label>
              <input className={INPUT} value={ideaHint} onChange={(e) => setIdeaHint(e.target.value)} placeholder="Ex : plutôt une main qui étale le masque, fond bleu cobalt" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {([["Plus comme ça", "Garde le même univers, le même décor et la même lumière que l'image actuelle, avec une autre prise de vue."], ["Autre angle", "Même scène, mais un angle de caméra et un cadrage nettement différents."], ["Autre décor", "Même produit et même attitude, dans un décor et des matières différents."], ["Autre couleur", "Même idée, avec une autre palette de couleurs."]] as const).map(([l, h]) => (
                <button key={l} type="button" disabled={!!ideaBusy} onClick={() => { setIdeaHint(h); proposeIdea(h); }} className="px-3 py-2 rounded-full text-xs font-semibold border border-[#C9D9F8] bg-[#EBF2FF] text-[#1F55BC]">{l}</button>
              ))}
            </div>
            <Btn variant="ghost" onClick={() => proposeIdea()} disabled={!!ideaBusy}>{ideaBusy === "propose" ? <Spinner /> : <Lightbulb size={13} />} {ideaText ? "Proposer une autre idée" : "Proposer une idée (gratuit)"}</Btn>
            {ideaText && (
              <div>
                <Label>L&apos;idée (modifiable)</Label>
                <textarea className={INPUT + " min-h-[90px]"} value={ideaText} onChange={(e) => setIdeaText(e.target.value)} />
              </div>
            )}
            <p className="text-[11px] text-[#6B6B72]">Vous pouvez aussi écrire votre propre idée directement. La nouvelle image garde le même brief et la même place{shoot.visual_type === "carousel" ? " dans le carrousel (avec les mêmes textes)" : ""}. L&apos;ancienne image reste visible.</p>
            {!ideaText && <button type="button" className="text-xs text-[#2B6EE8] font-semibold" onClick={() => setIdeaText(" ")}>Écrire mon idée moi-même</button>}
            <div className="flex gap-2">
              <Btn onClick={createIdea} disabled={!!ideaBusy || !ideaText.trim()}>{ideaBusy === "create" ? <Spinner className="border-white/40 border-t-white" /> : null} Générer cette idée (1 image payante)</Btn>
              <Btn variant="ghost" onClick={() => setIdeaFor(null)}>Annuler</Btn>
            </div>
          </div>
        </Modal>
      )}
      {formatFor && (
        <Modal title="Décliner en formats" onClose={() => setFormatFor(null)}>
          <p className="text-sm text-[#6B6B72] mb-3">La photo est recomposée dans chaque format en gardant le produit entier et la direction artistique. Chaque déclinaison est contrôlée.</p>
          <div className="flex flex-wrap gap-2 mb-3">
            {FORMAT_PACKS.map((pk) => {
              const cur = images.find((i) => i.id === formatFor)?.aspect;
              return (
                <Btn key={pk.label} size="sm" variant="soft" onClick={() => setFormats(pk.aspects.filter((a) => a !== cur))} title={pk.hint}>{pk.label}</Btn>
              );
            })}
            <Btn size="sm" variant="ghost" onClick={() => setFormats([])}>Tout décocher</Btn>
          </div>
          <div className="space-y-1.5 mb-4">
            {Object.entries(FORMATS).map(([k, f]) => {
              const cur = images.find((i) => i.id === formatFor)?.aspect === k;
              return (
                <label key={k} className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border text-sm cursor-pointer ${cur ? "opacity-40" : "hover:bg-[#F4F4F5]"} ${formats.includes(k) ? "border-[#2B6EE8] bg-[#EBF2FF]" : "border-[#E4E4E7]"}`}>
                  <input type="checkbox" disabled={cur} checked={formats.includes(k)} onChange={(e) => setFormats(e.target.checked ? [...formats, k] : formats.filter((x) => x !== k))} />
                  <span className="font-semibold whitespace-nowrap">{f.label}</span><span className="text-xs text-[#6B6B72] ml-auto text-right">{cur ? "format actuel" : f.usage}</span>
                </label>
              );
            })}
          </div>
          <Btn className="w-full" onClick={launchFormats} disabled={!formats.length}>Générer {formats.length || ""} déclinaison(s)</Btn>
        </Modal>
      )}
      {showConcept && (
        <Modal title="Enregistrer comme concept" onClose={() => setShowConcept(false)}>
          <p className="text-sm text-[#6B6B72] mb-3">Les images d&apos;inspiration, la consigne et le format seront réutilisables sur n&apos;importe quel produit.</p>
          <Label>Nom du concept</Label>
          <input className={INPUT} value={conceptName} onChange={(e) => setConceptName(e.target.value)} placeholder="Ex : Monochrome rayons contre-plongée" autoFocus />
          <Btn className="w-full mt-4" onClick={saveConcept} disabled={!conceptName.trim()}>Enregistrer</Btn>
        </Modal>
      )}
      {toast && <div className="fixed bottom-5 left-1/2 -translate-x-1/2 bg-[#0A0A0B] text-white text-sm px-4 py-2.5 rounded-xl z-50 max-w-[90vw]">{toast}</div>}
    </div>
  );
}
