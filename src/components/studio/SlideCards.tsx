"use client";

import { INPUT } from "@/components/ui";
import { SLIDE_LAYOUTS, SLIDE_ZONES, type Slide } from "@/lib/visualTypes";
import CastPicker from "./CastPicker";

/** Les slides d'un carrousel, modifiables : mise en page, place du texte, photo à créer, ce qu'on y voit, titre et texte. */
export default function SlideCards({ slides, onChange, products = [], canPerson = false }: {
  slides: Slide[]; onChange: (slides: Slide[]) => void;
  /** Produits et personne disponibles pour ce carrousel : chaque slide photo choisit les siens */
  products?: { id: string; name: string }[]; canPerson?: boolean;
}) {
  const set = (i: number, p: Partial<Slide>) => onChange(slides.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const pick = products.length > 0 || canPerson;
  return (
    <div className="space-y-2">
      {slides.map((x, i) => {
        const text = x.layout === "text";
        return (
          <div key={i} className={`rounded-2xl border p-3 space-y-2 ${text ? "border-[#E7DFD2] bg-[#FAF7F2]" : "border-[#E4E4E7] bg-white"}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold w-14 shrink-0">Slide {i + 1}</span>
              <select aria-label={`Mise en page de la slide ${i + 1}`} className={INPUT + " !w-auto !py-1.5 text-xs"} value={x.layout} onChange={(e) => set(i, { layout: e.target.value as Slide["layout"] })}>
                {SLIDE_LAYOUTS.filter((l) => i > 0 || l.id !== "text").map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
              <select aria-label={`Place du texte, slide ${i + 1}`} className={INPUT + " !w-auto !py-1.5 text-xs"} value={x.zone} onChange={(e) => set(i, { zone: e.target.value as Slide["zone"] })}>
                {SLIDE_ZONES.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
              </select>
              {text && <span className="text-[11px] text-[#6B6B72]">Pas de photo : rien à payer pour cette slide.</span>}
            </div>
            {!text && (
              <input className={INPUT} value={x.photo} onChange={(e) => set(i, { photo: e.target.value })} aria-label={`Photo de la slide ${i + 1}`}
                placeholder={i === 0 ? "Photo : ex. le tube posé sur une pierre claire, lumière douce" : "Photo à créer (vide : l'IA décide)"} />
            )}
            {!text && pick && (
              <CastPicker name={`slide ${i + 1}`} products={products} canPerson={canPerson}
                value={{ products: (x.products ?? []).filter((id) => products.some((p) => p.id === id)), person: canPerson ? x.person ?? "none" : "none" }}
                onChange={(c) => set(i, { products: c.products, person: c.person })} />
            )}
            <div className="grid sm:grid-cols-[1fr_1.4fr] gap-2 items-start">
              <input className={INPUT} value={x.title} maxLength={80} onChange={(e) => set(i, { title: e.target.value })} aria-label={`Titre de la slide ${i + 1}`} placeholder="Titre" />
              <textarea className={INPUT + (text ? " min-h-[92px]" : " min-h-[44px]")} rows={text ? 4 : 1} value={x.body} maxLength={360} onChange={(e) => set(i, { body: e.target.value })} aria-label={`Texte de la slide ${i + 1}`}
                placeholder={text ? "L'explication : un point par ligne\n• premier point\n• deuxième point" : "Petit texte (facultatif)"} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
