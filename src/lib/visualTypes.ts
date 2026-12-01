// Types de visuel du Shooting : partagé entre le formulaire (client) et la génération (serveur).

export type VisualType = "photo" | "social" | "ad" | "carousel" | "ba" | "free";

export const VISUAL_TYPES: { id: VisualType; name: string; desc: string }[] = [
  { id: "photo", name: "Shooting photo", desc: "Photos produit ou mannequin, comme avant." },
  { id: "social", name: "Visuel réseaux", desc: "Post organique : naturel, esthétique, sans air de pub." },
  { id: "ad", name: "Visuel pub", desc: "Pub payante : produit en vedette, zone vide pour le texte." },
  { id: "carousel", name: "Carrousel", desc: "3 à 10 images qui se suivent, même style et même mannequin." },
  { id: "ba", name: "Avant / après", desc: "Même personne, même cadrage : seule la peau change." },
  { id: "free", name: "Libre", desc: "Décrivez n'importe quelle image, avec ou sans produit." },
];

export const isVisualType = (x: unknown): x is VisualType => VISUAL_TYPES.some((t) => t.id === x);
export const typeName = (x: string | null | undefined) => VISUAL_TYPES.find((t) => t.id === x)?.name ?? "Shooting photo";

export const SOCIAL_STYLES: { id: string; label: string; en: string }[] = [
  { id: "feed", label: "Feed esthétique", en: "an aesthetic, curated Instagram feed photo: natural soft light, harmonious colours, authentic and elegant, never a studio advertising look" },
  { id: "ugc", label: "Spontané, style smartphone", en: "a spontaneous smartphone photo (UGC style): shot on a phone, candid, natural slightly imperfect framing, real home setting, still sharp and flattering" },
  { id: "life", label: "Lifestyle", en: "a lifestyle photo: a real moment of daily life in a natural setting, candid and warm" },
  { id: "flat", label: "Flat lay (vue du dessus)", en: "a flat lay: top-down view of objects arranged on a surface, graphic, balanced and aesthetic" },
];

export const TEXT_ZONES: { id: string; label: string; en: string }[] = [
  { id: "top", label: "Haut", en: "the top third" },
  { id: "bottom", label: "Bas", en: "the bottom third" },
  { id: "left", label: "Gauche", en: "the left side" },
  { id: "right", label: "Droite", en: "the right side" },
  { id: "none", label: "Pas de zone", en: "" },
];

export const BA_CHANGES: { id: string; label: string; before: string; after: string }[] = [
  { id: "terne", label: "Teint terne → lumineux", before: "a dull, tired, uneven-looking complexion lacking radiance", after: "a fresh, radiant, luminous complexion" },
  { id: "taches", label: "Taches → teint unifié", before: "visible dark spots and uneven pigmentation", after: "a more even skin tone with the dark spots faded (still natural, not erased)" },
  { id: "imperf", label: "Imperfections → peau nette", before: "a few visible blemishes and some redness", after: "clearer, calmer skin with less redness" },
  { id: "rougeurs", label: "Rougeurs → peau apaisée", before: "diffuse redness on the cheeks and around the nose", after: "calmer skin, clearly less red and more even (still natural)" },
  { id: "autre", label: "Autre (à décrire)", before: "", after: "" },
];

/** Avant / après « preuve » : un gros plan sur une zone de peau, comme les photos de cabinet ou de clientes. */
export const BA_ZONES: { id: string; label: string; en: string }[] = [
  { id: "joue", label: "Joue (profil ou trois-quarts)", en: "the cheek seen in profile or three-quarter view: from the temple down to the jaw, with the ear and part of the nose and mouth at the edges of the frame" },
  { id: "demi", label: "Demi-visage", en: "one half of the face seen from the front: one eye, half of the nose and mouth, and the whole cheek up to the ear" },
  { id: "bas", label: "Bas du visage", en: "the lower face seen from the front: from just under the eyes down to the chin (nose, both cheeks, mouth, chin); the eyes are out of the frame" },
  { id: "front", label: "Front", en: "the forehead and temples seen from the front: from the hairline down to the eyebrows and the top of the nose" },
  { id: "face", label: "Visage entier de face", en: "the whole face seen from the front, from the hairline to the chin, neutral expression, hair held back" },
];
export const BA_INTENSITIES: { id: string; label: string; en: string }[] = [
  { id: "leger", label: "Léger", en: "mild but clearly noticeable" },
  { id: "moyen", label: "Moyen", en: "moderate, obvious at first glance" },
  { id: "marque", label: "Marqué", en: "pronounced, covering a large part of the framed zone" },
];
export const BA_AGES: { id: string; label: string; en: string }[] = [
  { id: "20-30", label: "20 à 30 ans", en: "a woman in her twenties" },
  { id: "30-40", label: "30 à 40 ans", en: "a woman in her thirties" },
  { id: "40-55", label: "40 à 55 ans", en: "a woman between 40 and 55, with the fine lines of her age" },
];
export const BA_SKINS: { id: string; label: string; en: string }[] = [
  { id: "claire", label: "Peau claire", en: "fair skin" },
  { id: "mate", label: "Peau mate", en: "olive or light-brown skin" },
  { id: "foncee", label: "Peau foncée", en: "dark-brown skin" },
];
export const BA_STYLES: { id: string; label: string; en: string }[] = [
  { id: "cabinet", label: "Cabinet (lumière neutre)", en: "taken in a skincare clinic by the practitioner: neutral, even, slightly flat light, a plain white wall behind, the hair held back by a white headband or a clip; an ordinary camera or phone, documentary quality" },
  { id: "bain", label: "Salle de bain, au téléphone", en: "taken at home with a phone, in a bathroom: ordinary indoor light, slightly warm, a plain wall or tiles behind, a little grain; a customer's own photo" },
  { id: "neutre", label: "Fond neutre, lumière du jour", en: "taken against a plain light-grey wall in soft daylight from a window: simple and neutral" },
];
export const BA_LAYOUTS: { id: string; label: string }[] = [
  { id: "cote", label: "Côte à côte" },
  { id: "haut", label: "Haut / bas" },
];
/** Format d'origine de chaque photo (celui que l'IA sait produire) selon le montage final : moitiés hautes, carrées ou larges. */
export function baPanelAspect(finalAspect: string, layout: string): "2:3" | "1:1" | "3:2" {
  const [w, h] = finalAspect.split(":").map(Number);
  if (!w || !h) return "2:3";
  const r = layout === "haut" ? w / (h / 2) : w / 2 / h;
  return r < 0.85 ? "2:3" : r > 1.2 ? "3:2" : "1:1";
}

export const CAROUSEL_STYLES: { id: string; label: string; en: string }[] = [
  { id: "edu", label: "Éducatif (les bienfaits)", en: "educational: a cover with a strong promise, then one benefit or key fact per slide, then a closing slide with a call to action" },
  { id: "routine", label: "Routine étape par étape", en: "step-by-step routine: a cover, then one step of the routine per slide (how to use the product), then a closing slide" },
  { id: "ingredient", label: "Ingrédient star", en: "star ingredient: a cover, then what the ingredient is, where it comes from, what it does in the product, then a closing slide" },
  { id: "myths", label: "Idées reçues / vérités", en: "myths vs truths: a cover, then one common misconception per slide with the truth, then a closing slide" },
  { id: "mood", label: "Ambiance (photos, peu de texte)", en: "mood / aesthetic: mostly photos telling a visual story, very short text or none" },
];

export type SlideLayout = "overlay" | "band" | "text";
export type SlideZone = "top" | "bottom" | "center";
/**
 * Ce qu'on voit sur UNE image : quels produits (aucun possible) et quelle présence humaine.
 * Décidé image par image par l'idée, plus par un réglage unique pour toute la campagne.
 */
export type CastPerson = "none" | "hands" | "model";
export interface Cast { products: string[]; person: CastPerson }
export const CAST_PERSONS: { id: CastPerson; label: string }[] = [
  { id: "none", label: "Sans personne" },
  { id: "hands", label: "Mains seulement" },
  { id: "model", label: "Avec le mannequin" },
];
/** Texte de la première image quand elle reprend l'esquisse choisie */
export const HERO_SHOT = "Image principale : l'esquisse que vous avez choisie, en version finale (même sujet, même pose, même cadrage).";
export function normalizeCast(x: unknown, allowed?: string[]): Cast | null {
  if (!x || typeof x !== "object") return null;
  const o = x as { products?: unknown; person?: unknown };
  const products = (Array.isArray(o.products) ? o.products : []).filter((p): p is string => typeof p === "string" && (!allowed || allowed.includes(p))).slice(0, 4);
  const person: CastPerson = o.person === "hands" || o.person === "model" ? o.person : "none";
  return { products: Array.from(new Set(products)), person };
}

export interface Slide { photo: string; title: string; body: string; layout: SlideLayout; zone: SlideZone; products?: string[]; person?: CastPerson }
export const SLIDE_LAYOUTS: { id: SlideLayout; label: string }[] = [
  { id: "overlay", label: "Texte sur la photo" },
  { id: "band", label: "Photo + bandeau de couleur" },
  { id: "text", label: "Slide texte : explication (sans photo)" },
];
export const SLIDE_ZONES: { id: SlideZone; label: string; en: string }[] = [
  { id: "top", label: "Texte en haut", en: "the top third" },
  { id: "bottom", label: "Texte en bas", en: "the bottom third" },
  { id: "center", label: "Texte au centre", en: "the centre" },
];
export const emptySlide = (): Slide => ({ photo: "", title: "", body: "", layout: "overlay", zone: "top" });

/** Accepte l'ancien format (une phrase par slide) et le nouveau (photo + textes + mise en page). */
export function normalizeSlides(raw: unknown): Slide[] {
  if (!Array.isArray(raw)) return [];
  const cut = (x: unknown, n: number) => String(x ?? "").trim().slice(0, n);
  return raw.slice(0, 10).map((x: any) => typeof x === "string" ? { ...emptySlide(), photo: cut(x, 300) } : {
    photo: cut(x?.photo, 300), title: cut(x?.title, 80), body: String(x?.body ?? "").trim().slice(0, 360),
    ...(Array.isArray(x?.products) ? { products: x.products.filter((p: unknown) => typeof p === "string").slice(0, 4) } : {}),
    ...(x?.person === "none" || x?.person === "hands" || x?.person === "model" ? { person: x.person } : {}),
    layout: (SLIDE_LAYOUTS.some((l) => l.id === x?.layout) ? x.layout : "overlay") as SlideLayout,
    zone: (SLIDE_ZONES.some((z) => z.id === x?.zone) ? x.zone : "top") as SlideZone,
  });
}

export interface TypeParams {
  socialStyle?: string;
  textZone?: string;
  carouselStyle?: string;
  slides?: Slide[] | string[];
  shots?: string[];
  /** Contenu de chaque image (même index que shots / slides) ; absent sur les anciens shootings */
  cast?: (Cast | null)[];
  direction?: string;
  pilot?: "pending" | "validated";
  count?: number;
  sketch_path?: string;
  /** Décor, lumière et stylisme de l'image pilote validée (texte), repris par toutes les images suivantes */
  pilot_look?: string;
  /** Visage du mannequin créé par l'IA, découpé dans l'image pilote */
  pilot_face_path?: string;
  inspMode?: "copy" | "loose";
  baChange?: string;
  baBefore?: string;
  baAfter?: string;
  /** Avant / après « preuve » (gros plan sur une zone de peau, montage en une image) */
  baZone?: string; baIntensity?: string; baAge?: string; baSkin?: string; baStyle?: string;
  baLayout?: string; baLabels?: boolean; baMention?: boolean; baPanel?: string;
}

/** Libellé d'une image selon le type du shooting (Slide 3, Avant, Après…). */
export function imageLabel(type: string | null | undefined, variantIndex: number) {
  if (type === "carousel") return `Slide ${variantIndex + 1}`;
  if (type === "ba") return `${variantIndex % 2 === 0 ? "Avant" : "Après"} · paire ${Math.floor(variantIndex / 2) + 1}`;
  return null;
}
