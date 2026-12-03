"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Pencil, Trash2 } from "lucide-react";
import { Btn, Card, INPUT, Lightbox, Spinner } from "@/components/ui";
import { imgUrl, uploadImage, useSupabase } from "@/lib/client";

interface Item { id: string; path: string; competitor: string }

/** Rayon « Concurrents » : les captures de pubs concurrentes, rangées par marque, à relancer avec nos produits. */
export default function CompetitorShelf({ initial, userId }: { initial: Item[]; userId: string }) {
  const sb = useSupabase();
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>(initial);
  const [brand, setBrand] = useState("");
  const brandRef = useRef(brand);
  brandRef.current = brand;
  const [adding, setAdding] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);

  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    items.forEach((x) => m.set(x.competitor, [...(m.get(x.competitor) ?? []), x]));
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0], "fr"));
  }, [items]);

  async function addFiles(files: File[]) {
    const list = files.filter((f) => f.type.startsWith("image/")).slice(0, 12);
    if (!list.length) return;
    const competitor = brandRef.current.trim() || "Sans nom";
    setErr(null); setAdding((n) => n + list.length);
    for (const f of list) {
      try {
        const path = await uploadImage(sb, `inspirations/${userId}`, f, 1400);
        const { data, error } = await sb.from("inspiration_library").insert({ path, competitor }).select("id, path, competitor").single();
        if (error) throw new Error(error.message);
        if (data) setItems((all) => [data as Item, ...all]);
      } catch (e) { setErr(e instanceof Error ? e.message : "Ajout impossible"); }
      setAdding((n) => n - 1);
    }
  }
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => { const fs = Array.from(e.clipboardData?.files ?? []); if (fs.length) { e.preventDefault(); addFiles(fs); } };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function remove(id: string) {
    const { error } = await sb.from("inspiration_library").delete().eq("id", id);
    if (error) return setErr(error.message);
    setItems((all) => all.filter((x) => x.id !== id));
  }
  async function rename(old: string) {
    const name = window.prompt("Nom de la marque", old)?.trim();
    if (!name || name === old) return;
    const { error } = await sb.from("inspiration_library").update({ competitor: name }).eq("competitor", old);
    if (error) return setErr(error.message);
    setItems((all) => all.map((x) => (x.competitor === old ? { ...x, competitor: name } : x)));
  }
  function launch(path: string, inspMode: "loose" | "copy") {
    // Le parcours « Nouvelle campagne » s'ouvre avec cette capture en inspiration, dans le mode choisi
    sessionStorage.setItem("wizard:prefill", JSON.stringify({ inspirations: [path], inspMode }));
    router.push("/studio");
  }

  return (
    <section className="mt-10">
      <h2 className="text-base font-semibold text-[#0A0A0B] tracking-tight">Concurrents</h2>
      <p className="text-sm text-[#6B6B72] mt-0.5 max-w-2xl">Rangez ici les captures des pubs de vos concurrents, par marque. Le Studio reprend leur style ou leur mise en scène avec vos produits, jamais leur produit, leur logo ni leur mannequin.</p>

      <Card className="p-4 mt-4 flex flex-wrap items-center gap-3">
        <input className={INPUT + " max-w-[240px]"} placeholder="Marque (ex. Typology)" value={brand} onChange={(e) => setBrand(e.target.value)} list="competitor-brands" aria-label="Marque concurrente" />
        <datalist id="competitor-brands">{groups.map(([g]) => <option key={g} value={g} />)}</datalist>
        <Btn variant="ghost" onClick={() => fileRef.current?.click()}><ImagePlus size={15} /> Ajouter des captures</Btn>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        <span className="text-xs text-[#A0A0A8]">ou collez une capture d&apos;écran ici (Ctrl + V)</span>
        {adding > 0 && <span className="text-xs text-[#6B6B72] flex items-center gap-1.5"><Spinner /> Ajout…</span>}
        {err && <span className="text-xs text-red-600">{err}</span>}
      </Card>

      {!groups.length && !adding && <p className="text-sm text-[#A0A0A8] mt-4">Aucune capture pour l&apos;instant. Écrivez le nom d&apos;une marque, puis ajoutez ou collez ses pubs.</p>}

      {groups.map(([name, list]) => (
        <div key={name} className="mt-6">
          <div className="flex items-center gap-2 mb-2">
            <h3 className="text-sm font-semibold text-[#0A0A0B]">{name}</h3>
            <span className="text-xs text-[#A0A0A8]">{list.length} capture{list.length > 1 ? "s" : ""}</span>
            <button type="button" aria-label={`Renommer ${name}`} title="Renommer" onClick={() => rename(name)} className="text-[#A0A0A8] hover:text-[#0A0A0B]"><Pencil size={13} /></button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {list.map((x) => (
              <Card key={x.id} className="overflow-hidden flex flex-col">
                <div className="relative">
                  <button type="button" onClick={() => setZoom(imgUrl(x.path))} className="block w-full" aria-label="Agrandir la capture">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={imgUrl(x.path)} alt={`Pub ${name}`} loading="lazy" className="w-full aspect-[4/5] object-cover bg-[#F4F4F5]" />
                  </button>
                  <button type="button" aria-label="Supprimer la capture" onClick={() => remove(x.id)} className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-black/75"><Trash2 size={13} /></button>
                </div>
                <div className="p-2 flex flex-col gap-1.5">
                  <Btn size="sm" variant="ghost" className="w-full justify-center" onClick={() => launch(x.path, "loose")}>Même style</Btn>
                  <Btn size="sm" className="w-full justify-center leading-tight" onClick={() => launch(x.path, "copy")}>Même pub avec mon produit</Btn>
                </div>
              </Card>
            ))}
          </div>
        </div>
      ))}
      <Lightbox src={zoom} onClose={() => setZoom(null)} />
    </section>
  );
}
