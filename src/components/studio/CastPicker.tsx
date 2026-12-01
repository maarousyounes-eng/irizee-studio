"use client";

import { CAST_PERSONS, type Cast } from "@/lib/visualTypes";

/** Ce qu'on voit sur UNE image : les produits (parmi ceux de la campagne) et la présence humaine. */
export default function CastPicker({ value, onChange, products, canPerson, name }: {
  value: Cast; onChange: (c: Cast) => void; products: { id: string; name: string }[]; canPerson: boolean; name: string;
}) {
  const chip = (on: boolean) => `px-2.5 py-1.5 rounded-full text-xs border transition ${on ? "bg-[#EBF2FF] border-[#2B6EE8] text-[#1F55BC] font-semibold" : "bg-white border-[#E4E4E7] text-[#52525B] hover:bg-[#F4F4F5]"}`;
  const none = value.products.length === 0;
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`Ce qu'on voit, ${name}`}>
      <span className="text-[11px] font-semibold text-[#52525B] mr-0.5">On y voit :</span>
      {products.map((p) => {
        const on = value.products.includes(p.id);
        return <button key={p.id} type="button" aria-pressed={on} className={chip(on)} onClick={() => onChange({ ...value, products: on ? value.products.filter((x) => x !== p.id) : [...value.products, p.id] })}>{p.name}</button>;
      })}
      {products.length > 0 && <button type="button" aria-pressed={none} className={chip(none)} onClick={() => onChange({ ...value, products: [] })}>Sans produit</button>}
      {canPerson && (
        <select aria-label={`Personne, ${name}`} className="ml-1 rounded-full border border-[#E4E4E7] bg-white text-xs px-2.5 py-1.5" value={value.person} onChange={(e) => onChange({ ...value, person: e.target.value as Cast["person"] })}>
          {CAST_PERSONS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
      )}
    </div>
  );
}
