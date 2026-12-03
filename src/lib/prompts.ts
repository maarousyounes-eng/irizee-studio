import type { Product } from "@/types";
import { SOCIAL_STYLES, TEXT_ZONES, BA_CHANGES, BA_ZONES, BA_INTENSITIES, BA_AGES, BA_SKINS, BA_STYLES, CAROUSEL_STYLES, SLIDE_ZONES, normalizeSlides, type TypeParams } from "./visualTypes";

const VARIATIONS = [
  "a young woman with a sharp black bob and fringe",
  "a woman with a sleek slicked-back low bun and bold eyebrows",
  "a woman with short curly textured hair",
  "a woman with a long straight high ponytail",
  "a woman with a platinum pixie cut",
  "a woman with wavy shoulder-length chestnut hair",
  "a man with short cropped hair and a clean look",
  "a woman with braids pulled back",
  "a woman with a voluminous natural afro",
  "a woman with a sleek shoulder-length lob and a side parting",
  "a woman with a shaved side and a long fringe",
  "a woman with a soft low ponytail and natural makeup",
];

export function variationHint(i: number, noPeople: boolean) {
  if (noPeople) return `Variation ${i + 1}: no person in the image. Change small scene details (prop placement, shadow direction, camera tilt) while keeping the same concept.`;
  return `The human model: ${VARIATIONS[i % VARIATIONS.length]} (fictional person, clearly different from anyone in the inspiration).`;
}

/** Qualité peau & détails : rendu campagne beauté/mode glamour, mais peau réelle (pas de lissage « IA »). */
export const REALISM =
  "PHOTOGRAPHIC QUALITY: indistinguishable from a real photograph by an expert beauty photographer: real lens and depth of field, real light sources, physically correct shadows and reflections, fine natural grain, true colours with a subtle editorial grade. " +
  "Real skin when a person appears: visible pores and texture, natural micro-imperfections, light professional retouching only; never plastic, waxy, airbrushed or doll-like. " +
  "Avoid every AI tell: over-smoothing, HDR glow, perfect symmetry, melted details, objects merging, a pasted or floating product, a CGI look.";

/** Style voulu par le client (inspiration avec interface de téléphone) : le contrôle ne doit pas le refuser. */
/** Interface de téléphone voulue : vraiment visible sur l'inspiration, ou demandée dans la consigne. */
export const wantsPhoneUi = (analysis: string, brief: string) =>
  /PHONE UI:\s*yes/i.test(analysis) || /interface (du |de |d'un )?t[ée]l[ée]phone|mode photo|appareil photo de l'iphone|écran de l'appareil photo|grille (de l'appareil|photo)/i.test(brief);
const OVERLAY_OK = "INTENDED STYLE: the client deliberately asked for a phone camera interface overlay (viewfinder grid, camera icons, phone frame). It is NOT a defect: never count it as added text, graphic element, artifact or issue, and do not lower any score for it.";
/** Toujours un rendu réel (demande permanente du client) : jamais un graphisme. */
export const REAL_LOOK = "This is a real photograph of real physical things. The product is a real manufactured object you can hold: its packshot is only a clean studio render that shows its DESIGN (shape, colours, logo, label layout), not what it looks like in real life. In the photo it is photographed like everything else in the scene: its material catches the light the way the real material does (imperfect, slightly uneven highlights, fine grain, soft reflections of what surrounds it), the print sits on its surface and follows its curve, and it has weight and contact with what holds or supports it. It is a new, full, intact product: it looks real through the light and the material, not through creases, dents or wear.";
/** La taille réelle du produit, dite de la même façon à l'esquisse et à l'image finale (sans mesure sur la fiche : un ordre de grandeur). */
export const realSizeLine = (p: { real_size?: string | null }) => p.real_size?.trim()
  ? `Real size: ${p.real_size.replace(/\n/g, ", ")}.`
  : "Real size: a standard hand-held cosmetic of this kind (a tube about 15 cm long and 4 to 5 cm wide): held in a hand, it is about three quarters of the length of that hand and about half as wide as the palm; it is clearly smaller than the face.";
/** Le texte imprimé ne doit jamais sortir à l'envers (effet miroir des selfies). */
export const NO_MIRROR = "Every text printed on the product reads normally, left to right, NEVER mirrored or reversed, even in a selfie, a front-camera shot or a mirror reflection.";
/** Pendant une retouche, le produit ne change jamais. */
const PRODUCT_LOCK = "The product keeps exactly its packshot design and colours: the logo, the printed texts, the tube and the cap colours never change (a black logo stays black).";

const numbered = (rules: string[]) => rules.map((r, i) => `${i + 1}. ${r}`).join("\n");
const textsBlock = (p: Product) => (p.texts ?? []).map((t) => `- ${t}`).join("\n");

export function buildPrompt(a: {
  product: Product; rules: string[]; userPrompt: string; aspect: string; analysis: string;
  others?: { product: Product; n: number; real?: boolean }[]; hasRealPhoto?: boolean; variation: string; nProductImages: number; hasModelRef: boolean; modelDescription?: string; noPeople: boolean; noProduct?: boolean;
  nModelRefs?: number; seriesRef?: boolean; typeLine?: string; realism?: string; hasStyleRef?: boolean; hasTexture?: boolean; shot?: string; inspMode?: "copy" | "loose"; layoutLine?: string; seriesMode?: "carousel" | "campaign" | "sketch" | "sketchLoose";
  /** Image sans visage : seulement les mains (carnation donnée en texte) */
  handsOnly?: boolean; handsOf?: string;
  /** Image sans emballage mais où le soin lui-même (sa texture) peut apparaître */
  formula?: string;
}) {
  const nModels = a.hasModelRef ? Math.max(1, a.nModelRefs ?? 1) : 0;
  // Version courte et cohérente : chaque consigne n'apparaît qu'une fois, sans ordres contradictoires.
  const oth = a.others ?? [];
  const products = [a.product, ...oth.map((o) => o.product)];
  const productBlock = (p: Product) => [
    `"${p.name}"${p.look ? `: ${p.look}` : ""}`,
    realSizeLine(p),
    p.applied_look ? `The formula itself (out of the tube or applied on skin): ${p.applied_look}. Always show this exact colour and texture.` : "",
    p.texts?.length ? `Printed texts, spelled exactly:\n${textsBlock(p)}` : "",
  ].filter(Boolean).join("\n");
  const roles = [
    a.noProduct ? "" : a.hasRealPhoto
      ? `Image 1: a REAL PHOTO of the product "${a.product.name}": the product exactly as it is (its shape, its cap, its material and sheen). Use it only for the product: ignore its background and the surface it lies on. Image${a.nProductImages > 1 ? `s 2 to ${a.nProductImages + 1}` : " 2"}: its label artwork (a clean render and other views): use ${a.nProductImages > 1 ? "them" : "it"} to read the printed texts and their layout; wherever ${a.nProductImages > 1 ? "they differ" : "it differs"} from the real photo (cap, material, surface), the REAL PHOTO is right.`
      : (a.nProductImages > 1 ? `Images 1 to ${a.nProductImages}: the product "${a.product.name}": image 1 is its packshot (the design reference), the other${a.nProductImages > 2 ? "s are" : " is"} an additional view of the same product, never a scene to reproduce.` : `Image 1: packshot of the product "${a.product.name}".`),
    ...oth.map((o) => o.real ? `Next ${o.n + 1} images: a REAL PHOTO (the product exactly as it is; ignore its background), then the label artwork, of the product "${o.product.name}".` : `Next ${o.n} image(s): packshot of the product "${o.product.name}".`),
    a.hasTexture ? "Next image: TEXTURE REFERENCE = how the formula of the product looks (colour, finish) out of the tube or on skin. Use it only for the formula, never as packaging." : "",
    nModels === 1 ? "Next image: the MODEL REFERENCE (the person to show)." : nModels > 1 ? `Next ${nModels} images: the MODEL REFERENCES (the ${nModels} persons to show, one image per person).` : "",
    !a.seriesRef ? ""
      : a.seriesMode === "sketch" ? "Next image: the CHOSEN SKETCH = a rough draft the client picked: keep its set, materials, colour palette, light and overall composition, and turn it into a finished, real photograph. Ignore its flaws (wrong label text, rough product): the product comes from the packshot."
      : a.seriesMode === "sketchLoose" ? "Next image: the CHOSEN SKETCH = a rough draft of the art direction the client picked: keep its set, materials, colour palette and light, and make a finished, real photograph. The subject and the composition are the ones described for this image, not necessarily those of the sketch. Ignore its flaws (wrong label text, rough product): the product comes from the packshot."
      : a.seriesMode === "campaign" ? `Next image: the PILOT IMAGE of this campaign, approved by the client: same set, materials, colour palette, light, colour grade and photographic style (${a.hasModelRef ? "the person is always the one of the MODEL REFERENCE, even if the pilot shows someone else" : "and the same person, if a person appears"}). Create a DIFFERENT shot of the same campaign, as described in the idea for this image: never a copy of the pilot.`
      : "Next image: the SERIES REFERENCE = the first image of the same series: match its art direction, colour grade and photographic quality (and its person, if a person appears in both), but NEVER copy its subject, set or composition: this image shows what is described for it below.",
    a.hasStyleRef === false ? "" : "Last image(s): the STYLE REFERENCE.",
  ].filter(Boolean).join(" ");
  const person = a.noPeople
    ? "There is no person in the image."
    : a.handsOnly
      ? `HANDS ONLY: the image shows only the hands (at most the forearms) of a woman${a.handsOf ? ` matching this description for her skin tone and nails: ${a.handsOf}` : ""}. No face, no head and no body in the frame.`
    : nModels > 1
      ? `PEOPLE: exactly the ${nModels} persons of the MODEL REFERENCES, each appearing once (same faces, skin tones, hair colours and hairstyles)${a.modelDescription ? `: ${a.modelDescription}` : ""}. Take only poses, gestures and expressions from the style reference, never the faces or hair of the people shown there.`
      : a.hasModelRef
      ? `PERSON: exactly the person of the MODEL REFERENCE (same face, skin tone, hair colour and hairstyle)${a.modelDescription ? `: ${a.modelDescription}` : ""}. Take only the pose, gesture and expression from the style reference, never the face or hair of the person shown there.`
      : `PERSON: ${a.variation}`;
  // Consigne réécrite : une seule idée par bloc, dans l'ordre de priorité. Le brief du client passe avant tout.
  const phone = wantsPhoneUi(a.analysis, a.userPrompt);
  const cliche = /fleur|rose|plante|serviette|bougie|spa|feuille|pétale|petale|flower|towel|plant|candle/i.test(`${a.userPrompt} ${a.shot ?? ""}`);
  const one = products.length > 1 ? `exactly ONE of each of the ${products.length} products (${products.length} product objects in total, no other bottle, tube or jar)` : "exactly ONE copy of the product (unless the brief asks for several)";
  return [
    "You are an expert commercial beauty photographer shooting for the cosmetics brand Irizée. Produce ONE real-looking photograph, as shot on a professional set with a real camera, lens and light.",
    `REFERENCE IMAGES: ${roles}`,
    "",
    "PRIORITY ORDER when instructions conflict: 1) the client brief, 2) the idea for this image, 3) the product rules, 4) the style reference.",
    "",
    `1. CLIENT BRIEF: ${a.userPrompt}`,
    a.shot ? `\n2. IDEA FOR THIS IMAGE: ${a.shot}` : "",
    a.typeLine ? `\n${a.typeLine}` : "",
    "",
    ...(a.noProduct
      ? ["3. NO PRODUCT: this image shows no product at all (no bottle, tube, jar, packaging, brand name or logo), even if a reference shows one." + (a.formula ? ` The skincare formula itself can appear when the idea asks for it, out of any packaging: ${a.formula}.` : "")]
      : [
        `3. PRODUCT: ${one}. Any product mentioned elsewhere but not listed here must NOT appear.`,
        products.map(productBlock).join("\n\n"),
        `${a.hasRealPhoto || oth.some((o) => o.real) ? "The REAL PHOTO is the product: keep its silhouette, proportions, cap, material and sheen exactly; the label artwork gives the printed texts, the logo and their layout. The photo shows this real object" : "The packshot gives the DESIGN of each product: its silhouette, proportions, cap, colours, logo, label layout and text direction. The photo shows the real object with this design"}, whole in the frame and at its real size (held in a hand it is never longer than that hand, even in a close-up or in the foreground). Products seen in the style reference belong to other brands: never copy their design.`,
        NO_MIRROR,
      ]),
    "",
    `4. ${person}`,
    !a.noPeople && a.shot ? "When the idea for this image shows only hands, a silhouette, a person seen from behind or no person at all, follow the idea: the person is then partly visible or absent." : "",
    a.noPeople ? "" : a.noProduct ? "Hands are anatomically correct: five fingers, natural joints." : "Hands are anatomically correct: five fingers, natural joints, a firm and plausible grip on the product.",
    "",
    a.hasStyleRef === false ? "" : a.inspMode === "loose"
      ? "5. STYLE REFERENCE = MOOD ONLY: take its colour palette, type of light, level of styling and attitude. Do NOT reproduce its composition, framing, pose, set or props: create a clearly different photograph."
      : "5. STYLE REFERENCE: reproduce its composition, camera angle, pose, lighting, colour palette, background and the way the product is placed.",
    a.hasStyleRef === false ? "" : "The product, brand name, logo and printed words shown in the style reference belong to someone else: none of them appears in this photograph.",
    a.hasStyleRef === false || !a.analysis ? "" : `Description of the style reference:\n${a.analysis}`,
    "",
    a.layoutLine ?? "",
    a.realism ?? REALISM,
    "",
    "HARD RULES:",
    numbered([
      REAL_LOOK,
      ...a.rules, ...products.flatMap((p) => p.rules ?? []),
      phone ? "The smartphone camera interface asked for by the client is reproduced as described; no other graphic element." : "One single photograph: no phone interface, grid, icons, frame, split screen or collage.",
      `No added text, letters, logo or watermark${a.noProduct ? "" : ": the only text is what is printed on the real products"}${phone ? " (plus the labels of the phone interface)" : ""}.`,
      ...(cliche ? [] : ["No cliché props: no flowers, petals, plants, towels, candles or spa set dressing."]),
    ]),
  ].filter((l, i, arr) => l !== "" || arr[i - 1] !== "").join("\n");
}

const originalNote = "The image after Image 1 is the ORIGINAL version of this photo before earlier corrections: use it to restore any element the client says has disappeared or changed by mistake, copying it exactly as it was.";
const refNote = (n: number) =>
  `The next ${n} image(s) are REFERENCE image(s) supplied by the client to show what they want (a pose, a grip, an arrangement, a style, an element). Reproduce the IDEA they show (pose, arrangement, shape) in the requested change, but never copy any person, face, brand, logo or text from them: the person, the product and everything else stay as in Image 1.`;

/** Les images du produit jointes à une retouche : packshot(s) = le design ; photo réelle (si la fiche en a une) = l'aspect réel. */
const packNote = (p: Product) => p.real_photo_path
  ? "The following images = the product references: first a REAL PHOTO, the product exactly as it is (its shape, cap, material and sheen), then its label artwork (a clean render and other views) for the printed texts and their layout: wherever they differ, the REAL PHOTO is right. They are references only: never paste them or reproduce their background."
  : "The following image(s) = the product references: its packshot (a clean render that shows its DESIGN: shape, colours, logo, label layout, not what it looks like in real life) and any additional view of it. They are references only: never paste them or reproduce their background.";

export const sizeLine = (p: Product) => p.real_size ? `REAL SIZE of the product: ${p.real_size.replace(/\n/g, ", ")}. Respect this real scale relative to the hands and body (a hand-held product of this size is only about as long as the model's hand).` : "";

export function correctionPrompt(a: { product: Product; rules: string[]; feedback: string; mode: "edit" | "label"; refCount?: number; hasOriginal?: boolean }) {
  const head = [
    "You are retouching an advertising photo for the cosmetics brand Irizée.",
    "Image 1 = the photo to correct." + (a.hasOriginal ? ` ${originalNote}` : "") + (a.refCount ? ` ${refNote(a.refCount)}` : "") + " The following image(s) = the REAL product packshot(s).",
    "NON-NEGOTIABLE RULES:", numbered([...a.rules, ...(a.product.rules ?? [])]), "",
  ];
  const texts = a.product.texts?.length ? `Texts that must appear exactly:\n${textsBlock(a.product)}` : "";
  if (a.mode === "label") {
    return [...head,
      "TASK: keep the photo EXACTLY as it is (person, pose, background, lighting, product position, size and angle). Only fix the printed label of the product so that every word, logo and number matches the real packshot exactly, sharp and legible, with the same layout and colors.",
      texts].filter(Boolean).join("\n");
  }
  return [...head,
    `TASK: apply this correction requested by the client, and change nothing else: "${a.feedback}".`,
    "ANATOMY: the person has exactly two arms and two hands. Never add an extra hand, arm, finger or limb, and never leave the old hand pose behind: modify the EXISTING hand and fingers only.",
    "THE REQUESTED CHANGE MUST BE CLEARLY VISIBLE in the result: never return an unchanged copy of Image 1. If the request is a pose change (a hand holding an object, a different gesture), actually redraw the hand and fingers in the new pose and move the object accordingly, while everything else stays as it is.",
    PRODUCT_LOCK, NO_MIRROR,
    "The product must remain identical to the packshot (shape, color, every printed text). Keep the SAME person (same face, hair, eyewear, jewelry, outfit), the SAME background, the SAME camera framing and the SAME lighting: change only what the correction asks for, and keep every other element exactly as it is. If an object moves or is re-held, completely erase it from its old position (no ghost or duplicate).",
    sizeLine(a.product),
    "Keep the visible fine skin texture and individual eyebrow hair strokes: never smooth the skin.",
    texts].filter(Boolean).join("\n");
}

export function formatPrompt(a: { product: Product; rules: string[]; aspect: string }) {
  return [
    "You are adapting an approved advertising photo of the cosmetics brand Irizée to a new format.",
    "Image 1 = the approved photo. The following image(s) = the REAL product packshot(s).",
    "NON-NEGOTIABLE RULES:", numbered([...a.rules, ...(a.product.rules ?? [])]), "",
    `TASK: recreate this exact same photo in aspect ratio ${a.aspect}, with exactly the same subjects, styling, lighting, color palette and mood as Image 1.`,
    "ADD NOTHING that is not visible in Image 1: if Image 1 has no person there must be NO person, no hand, no face and no body part in the result; never add props, objects, textures or products that are not already there. Only extend or trim the background and surroundings to fit the new shape.",
    "Recompose and extend the scene naturally so that the whole product stays complete and fully visible, keeps the same relative scale to the person, and its label stays sharp and legible. Never crop the product. Do not add text or logos. Keep the visible fine skin texture and individual eyebrow hair strokes: never smooth the skin.",
    "The result must be ONE single continuous photograph that fills the whole frame: NO collage, NO split panels, NO inset or picture-in-picture photos, NO duplicated person or product, NO borders or empty bands. To fit a different shape, extend the background and surroundings naturally around the same subject; the person and the product are never repeated or tiled.",
    PRODUCT_LOCK, NO_MIRROR,
    a.product.texts?.length ? `Texts that must appear exactly on the product:\n${textsBlock(a.product)}` : "",
  ].filter(Boolean).join("\n");
}

export function modelSheetPrompt(a: { name: string; description: string }) {
  return [
    "Create a photorealistic high-end beauty editorial portrait of a FICTIONAL person for a brand casting sheet. This person must not resemble any real person or celebrity.",
    `Follow this appearance description EXACTLY, including makeup, hairstyle, eyewear, jewelry, nails and expression:\n${a.description || "natural, modern beauty"}`,
    "Head and shoulders (include the hands near the face if the description mentions nails or rings), soft studio light, plain light-grey background, no text, no watermark.",
    REALISM,
  ].join("\n");
}

/** Contrôle qualité d'une image SANS produit (peau, texture, ambiance…). */
export function qcPromptNoProduct(correction?: { instruction: string; refCount?: number }, opts?: { modelRef?: boolean; overlay?: boolean; formulaOk?: boolean }) {
  return [
    opts?.overlay ? OVERLAY_OK : "",
    "You are a strict quality inspector for the advertising photos of a cosmetics brand.",
    "Image 1 = a generated advertising photo that must contain NO product: no bottle, tube, jar, packaging, brand name or logo." + (opts?.formulaOk ? " The skincare formula itself (a cream, mask or serum: on skin, on a surface, as a texture) is ALLOWED and expected: never report it. Only a packaging, a brand name or a logo is an error." : "") + (correction ? " Image 2 = the same photo BEFORE a correction was applied." + (correction.refCount ? ` The next ${correction.refCount} image(s) are REFERENCE image(s) supplied by the client.` : "") : ""),
    correction ? `A correction was requested: "${correction.instruction}". Set instruction_followed to true ONLY if the requested change is clearly visible in image 1 compared with image 2. List in unwanted_changes what changed without being requested (empty string if none). ghost_or_duplicate = true if a leftover or duplicate of a moved or removed element is visible. edit_quality_0_10 = how natural the modification is (8+ only if publishable as is); edit_defects = short French sentence (empty if none).` : "",
    opts?.modelRef ? "The LAST image is the MODEL REFERENCE: face_matches_model = true only if the person in image 1 is clearly the same person." : "",
    opts?.formulaOk ? "foreign_logo = true only if a packaging (bottle, tube, jar), a brand name or a logo is visible in image 1." : "foreign_logo = true if ANY product, packaging, brand name or logo is visible in image 1.",
    "TOLERANCE: judge like a professional photo editor: shallow depth of field, shadows, cropping and natural skin texture are normal. Only flag what a client would call an error.",
    "HUMAN CHECK (if a person is visible; otherwise human.present=false and every other human field true): exactly 5 fingers per visible hand with natural joints, symmetric natural face, eyes, lips and teeth with NATURAL PROPORTIONS (set face_ok to false and add an issue in French starting with « Visage déformé », if the face looks distorted or caricatural: wide-angle close-up effect with a bulging or oversized forehead or nose, a face stretched too long or too wide, inflated or oversized lips, eyes too far apart, a jaw out of proportion), no extra or missing limb, plausible body, coherent hair, jewellery and clothing. artifacts_ok = false if you see melted textures, merged or floating objects or strange shapes.",
    "REALISM (be very demanding): realism_0_10 = would an expert photo editor believe this is a REAL photograph shot by a professional photographer? Give 8+ only if nothing betrays AI; give 5 or less for plastic, waxy or airbrushed skin, doll-like faces, an over-glossy CGI look, oversaturated glow, perfect symmetry, a product that looks pasted, floating or wrongly lit, missing contact shadows, or melted details. skin_natural = false if the skin has no visible pores and texture.",
    `Return JSON only: {"foreign_logo":bool,"added_text":bool,"anatomy_ok":bool,"skin_natural":bool,"human":{"present":bool,"hands_ok":bool,"fingers_count_ok":bool,"grip_ok":bool,"face_ok":bool,"limbs_ok":bool,"body_ok":bool,"accessories_ok":bool},"artifacts_ok":bool,"issues":[str] (short French sentences, max 5, empty if none)${opts?.modelRef ? ',"face_matches_model":bool' : ""},"realism_0_10":int,"comment":str (one short sentence in French)${correction ? ',"instruction_followed":bool,"unwanted_changes":str,"ghost_or_duplicate":bool,"edit_quality_0_10":int,"edit_defects":str' : ""}}`,
  ].filter(Boolean).join("\n");
}

export function qcPrompt(p: Product, correction?: { instruction: string; refCount?: number }, opts?: { modelRef?: boolean; others?: Product[]; overlay?: boolean; textZone?: string }) {
  const tz = TEXT_ZONES.find((x) => x.id === opts?.textZone)?.en;
  return [
    tz ? `TEXT AREA: ${tz} of image 2 must be empty plain background (reserved for a headline). Set text_zone_clear to false and add an issue in French if any product, prop, person or busy detail is in that area.` : "",
    opts?.overlay ? OVERLAY_OK : "",
    "You are a strict quality inspector for a cosmetics brand.",
    "Image 1 = the REAL product packshot. Image 2 = a generated advertising photo that must show this exact product." + (correction ? " Image 3 = the same photo BEFORE a correction was applied." + (correction.refCount ? ` The last ${correction.refCount} image(s) are REFERENCE image(s) supplied by the client showing what they wanted.` : "") : ""),
    correction ? `A correction was requested: "${correction.instruction}". Compare image 3 (before) and image 2 (after): set instruction_followed to true ONLY if the requested change is clearly and convincingly visible in image 2 (for example, if a hand must hold the product, the fingers must visibly wrap around it and it must not float). List in unwanted_changes every element that changed although it was NOT requested (face, outfit, background, product shape or text, framing...), or an empty string if none. Set ghost_or_duplicate to true if a leftover, ghost or duplicate of a moved or removed object is visible. BE A DEMANDING ART DIRECTOR about the quality of the modified or added element: edit_quality_0_10 = how natural and well executed it is (correct proportions and scale, perspective, lighting, shadows, depth of field and sharpness consistent with the scene, clean edges, no distortion, no artifacts, realistic like a real photograph). Give 8 or more ONLY if you would publish it without any retouching; give 4 or less if it looks fake, pasted, deformed or badly drawn. List the visible defects of the modification in edit_defects (short French sentence, empty if none).${correction.refCount ? " Set matches_reference to false if the result clearly does not look like what the reference shows (same kind, style, shape, colors); otherwise true." : ""}` : "",
    opts?.others?.length ? `MULTI-PRODUCT PHOTO: ${1 + opts.others.length} different products must appear together. After the reference images (if any), ${opts.others.length} extra packshot image(s) follow, one per product, in this order: ${opts.others.map((o) => `"${o.name}"`).join(", ")}. Judge EACH product separately against its own packshot (texts, shape, color, cap) and include in "texts" the expected texts of ALL products, not only the first. In this multi-product photo judge every product that is clearly visible, not only one hero product. Expected texts of the other products: ${JSON.stringify(opts.others.map((o) => ({ name: o.name, texts: o.texts ?? [] })))}. Their appearance: ${opts.others.map((o) => `${o.name}: ${o.look ?? ""}`).join(" | ")}. set shape_ok and all_copies_exact to false if any product is missing, merged with another, swapped or redesigned. EXACTLY ONE of each product must be visible: product_count = the number of product objects you see; set all_copies_exact to false and add an issue if a product appears twice or more, or if an extra bottle, tube or product appears.` : "",
    opts?.modelRef ? "The LAST image is the MODEL REFERENCE sheet of the person who must appear in the photo: set face_matches_model to true only if the person in image 2 is clearly the same person (same face shape, eyes, nose, lips, skin tone, hair colour)." : "",
    "TOLERANCE: judge like a professional photo editor, not like a pixel scanner. Natural photographic situations are NORMAL and must NEVER be flagged as defects: partial occlusion of the product by a hand, fingers, hair or arm; the product cropped by the frame edge on purpose; shallow depth-of-field blur on background or distant items; specular highlights and reflections on glossy packaging; the label foreshortened or partly invisible because the product is curved or seen from the side; natural shadows; motion or lens effects; the product shown at an angle. Only flag what a real client would call an error: wrong or invented words that are clearly visible, a distorted or invented product shape, impossible anatomy, objects that merge or float unnaturally, a wrong or missing mannequin identity. When in doubt about something you cannot see clearly, do NOT flag it.",
    "HUMAN CHECK (if a person is visible; otherwise human.present=false and every other human field true). Inspect very carefully and count: each visible hand has exactly 5 fingers (4 fingers + thumb) with natural joints, lengths and nails, and no fused, missing, extra, twisted or bent-backwards finger (fingers_count_ok / hands_ok); the grip on the product is physically plausible: fingers wrap around it, the thumb is opposed, the product does not float and no hand passes through an object (grip_ok); face: both eyes the same size, aligned and looking coherently, symmetrical features, natural lips and teeth with no extra or merged teeth, normal ears and brows, and NATURAL PROPORTIONS: set face_ok to false and add an issue in French starting with « Visage déformé » if the face looks distorted or caricatural, for example a wide-angle close-up effect (bulging or oversized forehead or nose, face stretched too long or too wide), inflated or oversized lips, eyes too far apart or too large, a jaw or chin out of proportion (face_ok); at most two arms and two hands, no extra or missing limb (limbs_ok); neck, shoulders and body proportions are plausible (body_ok); glasses, earrings, hair and clothing are coherent: no merging into skin or hair, no duplicated or asymmetrical accessory, no melted texture (accessories_ok). Also artifacts_ok = false if you see garbled or melted textures, objects that float or merge, a cropped or cut product, or strange shapes in the background.",
    `Expected printed texts on the product: ${JSON.stringify(p.texts ?? [])}.`,
    `Real size of the product: ${p.real_size ? p.real_size.replace(/\n/g, ", ") : "a standard hand-held cosmetic of this kind (a tube of about 15 cm)"}. SCALE CHECK (measure in the image, do not guess): when a hand holds or touches the product, compare the full length of the product (cap included) with the length of that hand from wrist to fingertips; when a face is at the same distance, compare it with the face from chin to hairline. A hand-held cosmetic is never longer than the hand that holds it, nor longer than the face. If it is, set proportion_ok to false and add the issue "Le produit est trop grand par rapport à la main" (or "au visage"). If it is shorter than half the hand, set proportion_ok to false and add "Le produit est trop petit par rapport à la main". With no hand, face or body to compare, leave proportion_ok true.`,
    p.look ? `Expected look: ${p.look}` : "",
    "Judge the texts ONLY on the largest, most prominent product of image 2 (the hero product): ignore small, distant, blurred or partially hidden copies for the text check. For each expected text, answer: 'ok' (visible and exactly right), 'wrong' (visible and legible but misspelled, garbled, mirrored or different), 'unreadable' (visible but too small or blurred to read), or 'hidden' (that part of the label is NOT visible in the photo, which is NORMAL and must never count against the image: covered by a hand, finger, hair or object, turned away from the camera, wrapped around the curve of the tube or bottle, cut by the edge of the frame, or lost in shadow or glare). Only a visible and legible text that is spelled differently counts as 'wrong'. Ignore differences of capitalization (upper/lower case), line breaks, spacing, hyphenation and apostrophe style when comparing with the expected text: only different, missing or invented letters or words count, and never report capitalization as an issue. Never mark 'wrong' a text you simply cannot see.",
    "added_text = true if the image contains text, letters, typography, a big logo or graphic shapes laid OVER the photo or invented as advertising lettering (slogans, giant brand letters, captions, watermarks). Text that physically belongs to an object of the set is normal and is NOT added text and NOT an issue: a numbered tag, a sign, a price label, a garment label, a book spine, a licence plate. Also judge: color/material/shape/cap versus the real packshot (shape_ok must be false if the bottle, cap, neck, collar or pipette differ from the packshot, or if the product's proportions or perspective are distorted compared with the packshot: a tube that is too wide, too flat, stretched, bent or with an impossible perspective, for example a different cap shape, a transparent neck where the packshot is opaque, or a redesigned bottle: then say so in issues); count how many product instances (bottles/tubes) are visible in total, and whether the other instances are faithful copies: set all_copies_exact to false ONLY if a copy has a clearly different silhouette, color, cap or logo layout than the real packshot; illegible or tiny text on small, blurred or background decorative copies is acceptable and must NOT cause a failure; whether the printed text direction on the product matches the packshot (not rotated or restyled); any foreign brand logo; natural anatomy of hands/fingers/face; whether the skin looks like real photographed skin (fine pores and texture still visible, brows with individual hair strokes, even with glamorous makeup and polished retouching) rather than plastic, blurred or AI-smooth skin; and composition (product height as % of the image height, product is a hero in the foreground, realistic scale versus hand/body, natural perspective).",
    "REALISM (be very demanding): realism_0_10 = would an expert photo editor believe this is a REAL photograph shot by a professional photographer? Give 8+ only if nothing betrays AI; give 5 or less for plastic, waxy or airbrushed skin, doll-like faces, an over-glossy CGI look, oversaturated glow, perfect symmetry, a product that looks pasted, floating or wrongly lit, missing contact shadows, or melted details. skin_natural = false if the skin has no visible pores and texture.",
    `Return JSON only: {"texts":[{"expected":str,"status":"ok|wrong|unreadable|hidden","read":str}],"color_ok":bool,"shape_ok":bool,"foreign_logo":bool,"anatomy_ok":bool,"skin_natural":bool,"product_count":int,"all_copies_exact":bool,"label_orientation_ok":bool,"product_height_pct":int,"hero_foreground":bool,"proportion_ok":bool,"angle_ok":bool,"human":{"present":bool,"hands_ok":bool,"fingers_count_ok":bool,"grip_ok":bool,"face_ok":bool,"limbs_ok":bool,"body_ok":bool,"accessories_ok":bool},"artifacts_ok":bool,"issues":[str] (every visible defect you found about the texts, proportions, anatomy, artifacts or product, as short French sentences, max 5, empty array if none)${opts?.modelRef ? ",\"face_matches_model\":bool" : ""},"realism_0_10":int,${tz ? "\"text_zone_clear\":bool," : ""}"comment":str (one short sentence in French)${correction ? ",\"instruction_followed\":bool,\"unwanted_changes\":str,\"ghost_or_duplicate\":bool,\"edit_quality_0_10\":int,\"edit_defects\":str" + (correction.refCount ? ",\"matches_reference\":bool" : "") : ""}}`,
  ].filter(Boolean).join("\n");
}

export const EXTRACT_PROMPT =
  'This is a packshot of a cosmetics product. Return JSON only: {"name":str (product name as printed, short),"texts":[every distinct printed text on the product, exactly as printed, accents included. Join the lines that belong to the same sentence or title into ONE string. Include the volume line and the brand logo word],"look":str (2 sentences in English: shape, material, colors, cap; and the layout of the printed text, including its direction relative to the product axis: horizontal, or vertical along the length, and the reading direction of the large logo),"realSize":str (estimated real-world size in English from the volume and shape, e.g. "about 9 cm tall, fits in the palm of one hand")}';

export const ANALYZE_PROMPT =
  "Describe this advertising photo in about 120 words, in English, as a brief for a photographer: camera angle and lens, composition, lighting, color palette, background, styling and mood. " +
  "PHONE INTERFACE: ONLY if a smartphone camera app interface is clearly drawn ON the image (camera mode labels such as PHOTO / VIDEO / PORTRAIT, a round shutter button, a thumbnail of the last photo, viewfinder grid lines), describe it precisely and END your answer with the exact line \"PHONE UI: yes\". Snow, particles, rain, light leaks, grain, filters, blur or a frame of the photo itself are part of the PHOTOGRAPH, not an interface: in that case, and in every other case, end with \"PHONE UI: no\". " +
  "Say how the product(s) are arranged (a single hero product or several copies, whether they float or are held) and how big the object appears relative to the person (for example \"about a third of the face height\", \"fits in the palm\", \"covers the chin\"), but refer to them only as \"the product\": do NOT describe the product's type, shape or packaging. " +
  "Do NOT describe the identity of any person and do NOT mention any brand names or text printed in the image.";

const RECIPES = [
  "RETOUCH RECIPES (apply the ones that fit the request, and write them into the instruction):",
  "- Holding the product: the hand pose MUST change (an open or spread hand must close and curl around the product): the fingers wrap naturally around the BODY of the product (thumb on one side, the other fingers on the opposite side, some fingertips visible in front), the product stays upright or slightly tilted, its label faces the camera and stays fully visible and unobstructed, at its real size compared with the hand; erase the product from its old position (no ghost, no duplicate) and add a soft contact shadow. Never turn it into a different object.",
  "- Hand anatomy: exactly five fingers, natural joints and proportions, consistent nails with the same polish.",
  "- Product too big / too small: resize it to its real-world size relative to the hand and body, keep the label legible.",
  "- Removing an element: erase it completely and rebuild what was behind it (skin, fabric, background) with the same lighting.",
  "- Changing a color: change only the named element, keep fabric folds, shadows and highlights.",
  "- Skin too smooth: restore visible fine pores and natural texture while keeping the glamorous makeup.",
].join("\n");

export function interpretPrompt(a: { realSize?: string; feedback: string; hasZone: boolean; avoid?: string; refCount?: number; hasOriginal?: boolean }) {
  return [
    "You help a photo retoucher understand a client's correction request on an advertising photo of a cosmetics product. The client writes casually in French and is not a technician: infer what they obviously mean.",
    "Image 1 = the photo to correct." + (a.hasOriginal ? " The next image is the ORIGINAL version of this photo, before any earlier correction." : "") + (a.hasZone ? " The next image is a zoomed crop of the area the client circled." : ""),
    "STRICT FIDELITY TO THE REQUEST: the instruction must contain ONLY what the client asked for, interpreted generously but never extended. Do NOT add any other change: no new clothes, shoes or accessories, no spelling fixes, no retouching or improvement that the client did not mention. If the client says that something disappeared, changed, or is missing compared to the main/original photo, the task is to RESTORE ONLY that named element exactly as it was in the ORIGINAL image. Every other difference between the current photo and the original is an intentional earlier correction and MUST be kept as it is.",
    a.refCount ? `The LAST ${a.refCount} image(s) are REFERENCE image(s) the client supplied only to EXPLAIN what they want (a pose, a grip, an arrangement, a style, an element). IMPORTANT: the retoucher will NEVER see these references and nothing from them must be pasted or copied into the photo. Describe in the instruction, in precise words, everything to reproduce: where the hand and each finger are, how they wrap around the object, the angle, the orientation, the arrangement, the proportions. Never describe or reuse the person's identity, brand, logo, text or background of the reference.` : "",
    a.realSize ? `REAL SIZE of the product: ${a.realSize.replace(/\n/g, ", ")}. If the request concerns the size or scale of the product, write the instruction with concrete proportions based on this real size (for example: the tube must be about as long as the model's hand, from wrist to fingertips, and clearly smaller than her face and shoulders).` : "",
    `Client request: "${a.feedback}"`,
    "READING COMPLAINTS: a complaint states the goal. \"On dirait pas un selfie\" means \"make it look MORE like a real selfie\"; \"ça fait faux\" means \"make it look more real\"; \"le tube est trop gros\" means \"make it smaller\". Never do the opposite of what the complaint implies.",
    "PRODUCT THAT LOOKS FAKE (\"on dirait un graphisme\", \"pas réel\", \"trop lisse\", \"fait faux\", \"rends-le plus réel\"): the client wants the product to look like the real object photographed in this scene instead of a computer render. Say exactly that, and let the retoucher judge how to get there: do not prescribe or forbid surface details yourself.",
    a.avoid ? `A previous attempt FAILED because: ${a.avoid}. Write the instruction so that this mistake does not happen again, with more explicit and concrete details.` : "",
    'Return JSON only: {"instruction": str, "understood": str, "scope": "local"|"global", "target": "product"|"other", "intent": "edit"|"label", "use_original": bool, "redo": bool, "risky": bool, "risk": str, "clarify": str, "boxes": [[ymin, xmin, ymax, xmax], ...]}.',
    "clarify = a short French question (max 30 words) ONLY when the request is too vague to know WHAT to change (e.g. \"tout est faux\", \"c'est nul\", \"refais\", \"pas bien\" with nothing specific); offer 3 or 4 concrete options seen in the photo (e.g. \"Qu'est-ce qui est faux : le tube (taille, forme), la main, la peau trop lisse, la lumière, le décor ?\"). Otherwise an empty string. Never guess a vague request.",
    "redo = true when the request changes the pose, the camera angle or viewpoint, the framing or composition, the setting or decor, or many big elements at once: a retouch cannot do that and the photo must be shot again with these changes. Otherwise false. When redo is true, the instruction describes the NEW photo to create (what to change and what to keep: same person, same product, same style).",
    "risky = true when redo is false but the request is of a kind that a local retouch usually fails at: making bigger, smaller or moving a product that a hand holds, changing the way a hand holds something, redrawing a face or a whole body part, or several different changes at once. risk = when risky, one short French sentence (max 25 words) telling the client why a retouch often fails here; otherwise an empty string.",
    "use_original = true ONLY when the client explicitly asks to bring back, undo or restore something that existed in the original version (for example \"remets la bague\", \"reviens à comme avant\", \"le mannequin d'origine\"). For any other request (change the background, the light, a pose, an object, a color...) use_original MUST be false: the retoucher must then work on Image 1 only and never copy back the original version.",
    "instruction = a clear English brief for the retoucher that carries the client's intention at FULL strength: what to change, in which element (hand, product, outfit, background, light, skin...), and the result the client wants to see, so that the change is obvious at first glance. Give the goal, not a cautious method: do NOT weaken it with precautions or with a list of things to preserve (the retoucher already knows that the rest of the photo stays as it is). Mention the product's shape, label text or logo only when the client asks about them.",
    "target = \"product\" when the request is about the product itself (how real it looks, its material, light, size, position, label); otherwise \"other\".",
    RECIPES,
    "intent = \"label\" ONLY when the request is solely about fixing the printed text, spelling or logo on the product so that it matches the packshot (e.g. \"corrige les erreurs d'écriture\", \"le texte du produit est faux\"); otherwise \"edit\".",
    "understood = one short French sentence (max 20 words) restating what will be changed, in simple words, so the client can check it was understood.",
    "scope = \"local\" when the change concerns ONE identifiable element or region (a hand, a finger, a face part, glasses, jewelry, an outfit piece, an object, the product), \"global\" only when it must affect the whole image (overall lighting or color grade, the whole background, the whole composition).",
    "boxes = for a local scope, one bounding box for EVERY element involved in the change, in Image 1, with integer coordinates from 0 to 1000 relative to Image 1 (ymin, xmin, ymax, xmax). Include the ENTIRE product whenever it must move, be resized or be held differently (its current position will have to be erased), and the part of the body concerned (hand, arm, face part). Cover each element completely, never partially. Use [[0,0,1000,1000]] for a global scope.",
  ].filter(Boolean).join("\n");
}

/** Retouche locale : le modèle ne voit qu'un recadrage et ne doit rien changer d'autre. */
export function localEditPrompt(a: { product: Product; rules: string[]; instruction: string; mode: "edit" | "label"; refCount?: number; hasOriginal?: boolean; productTarget?: boolean; clientWords?: string }) {
  const texts = a.product.texts?.length ? `Texts printed on the product:\n${textsBlock(a.product)}` : "";
  return [
    "You are retouching a CROPPED region of an advertising photo for the cosmetics brand Irizée.",
    "Image 1 = the crop to edit." + (a.hasOriginal ? " The next image is the same crop taken from the ORIGINAL version of the photo before earlier corrections: use it to restore any element that disappeared or changed by mistake." : "") + (a.refCount ? ` ${refNote(a.refCount)}` : "") + " " + packNote(a.product),
    a.rules.length || a.product.rules?.length ? `Brand rules:\n${numbered([...a.rules, ...(a.product.rules ?? [])])}` : "", "",
    a.mode === "label"
      ? "TASK: fix ONLY the printed label of the product visible in the crop so that every word, logo and number matches the packshot exactly, sharp and legible, with the same layout, text direction and colors." + (a.instruction ? ` ${a.instruction}` : "")
      : `TASK: ${a.instruction}`,
    a.mode === "edit" && a.clientWords ? `The client's own words (French): "${a.clientWords}". Give them what they are asking for: the change must be obvious at first glance, never a timid touch-up.` : "",
    "If the task moves, resizes or re-positions an object, erase it completely from its previous position and rebuild what was behind it: no ghost, duplicate or leftover.",
    a.mode === "label" ? "Everything else in the crop stays exactly as in Image 1 (same framing, same product position, same person, same background)."
      : a.productTarget
        ? "The product is what you work on: re-photograph it as freely as the task needs. Only its design stays the brand's (shape, colours, logo, label layout and printed texts). What surrounds it (framing, person, background, light of the scene) stays as in Image 1, so that the crop fits back into the photo."
        : "Work on what the task concerns. The rest of the crop (framing, scale, people, product, background, light) stays as in Image 1, so that the crop fits back into the photo: do not zoom, shift or re-compose.",
    a.mode === "edit" ? sizeLine(a.product) : "",
    a.mode === "edit" && a.productTarget ? REAL_LOOK : PRODUCT_LOCK,
    a.mode === "edit" && a.productTarget && a.product.look ? `The product "${a.product.name}": ${a.product.look}` : "",
    NO_MIRROR,
    "Skin keeps its visible fine texture.",
    texts,
  ].filter(Boolean).join("\n");
}

/** Repérage du produit principal pour la réparation d'étiquette. */
/** Lecture des textes imprimés sur le produit (contrôle bon marché de la réparation d'étiquette). */
export const READ_LABEL_PROMPT =
  'Read ALL the printed text visible on the cosmetic tube/product in this image, exactly letter by letter as printed, including small text. Do not correct spelling, do not guess: write what you actually see. Return JSON only: {"lines": [str, ...]}.';

export const LOCATE_PRODUCT_PROMPT =
  'Find the largest, most prominent cosmetic product (tube, bottle) in this advertising photo. Return JSON only: {"box": [ymin, xmin, ymax, xmax]} with integer coordinates from 0 to 1000 relative to the image, covering the whole product including its cap.';

/** Textes publicitaires : plusieurs angles, longueurs adaptées à Meta, TikTok et Google. */
export function adCopyPrompt(a: { product: Product; rules: string[]; idea: string; n: number; hasImage: boolean }) {
  return [
    "You are a senior performance copywriter for the French cosmetics brand Irizée. Write ad copy IN FRENCH for Meta (Instagram/Facebook), TikTok and Google.",
    a.hasImage ? "The attached image is the visual that will be used for the ad: write copy that matches it." : "",
    `Product: "${a.product.name}".`,
    a.product.texts?.length ? `Facts printed on the product (the ONLY product facts you may use): ${a.product.texts.join(" | ")}` : "",
    a.rules.length ? `Brand rules (mandatory):\n${a.rules.map((r, i) => `${i + 1}. ${r}`).join("\n")}` : "",
    `Client's idea for this ad: "${a.idea}"`,
    "COMPLIANCE (mandatory): no medical or therapeutic claims, no guaranteed results, no before/after promises, no body shaming. NEVER invent a price, a discount, a promo code, a number of customers, a rating, an ingredient, a percentage or a customer review: use them only if the client's idea gives them, word for word. If the idea contains a customer review, put it verbatim in quote (and the author if given), otherwise quote and quote_author are empty strings. badge is a very short sticker text (max 12 characters, e.g. \"-20 %\", \"Nouveau\") ONLY if the idea mentions a promo or a launch, otherwise an empty string.",
    `Write ${a.n} DIFFERENT angles (for example: benefit, emotion/self-care, routine, social proof only if given, offer only if given, curiosity).`,
    "Length limits (hard): hook ≤ 45 characters (big text on the image, punchy, no hashtags); headline ≤ 40; primary_text ≤ 300 with the key message in the first 125 characters, may include 1–2 emojis; bullets: exactly 3 short benefits ≤ 32 characters each, taken from the product facts; tiktok_caption ≤ 100 characters with 2–3 relevant hashtags; google.headlines: 5 different headlines ≤ 30 characters; google.long_headline ≤ 90; google.descriptions: 2 descriptions ≤ 90.",
    'cta is one of: "Découvrir", "Acheter", "Commander", "En savoir plus", "Essayer".',
    'Return JSON only: {"angles":[{"name":str (2-4 words in French describing the angle),"hook":str,"headline":str,"primary_text":str,"cta":str,"badge":str,"bullets":[str,str,str],"quote":str,"quote_author":str,"tiktok_caption":str,"google":{"headlines":[str,str,str,str,str],"long_headline":str,"descriptions":[str,str]}}]}',
  ].filter(Boolean).join("\n");
}

// ---------------------------------------------------------------- Types de visuel


/** Consigne propre au type de visuel (ajoutée après la consigne du client). */
export function typeLine(type: string, tp: TypeParams, vi: number, nSlides: number) {
  if (type === "social") {
    const s = SOCIAL_STYLES.find((x) => x.id === tp.socialStyle) ?? SOCIAL_STYLES[0];
    return `VISUAL TYPE: an ORGANIC social media post (not an advertisement): ${s.en}.`;
  }
  if (type === "ad") {
    const z = TEXT_ZONES.find((x) => x.id === tp.textZone);
    return [
      "VISUAL TYPE: a PAID SOCIAL AD visual: the product is the clear hero, bold and simple scroll-stopping composition, premium and clean, strong contrast.",
      // la zone de texte est imposée en fin de consigne (layoutLine), pour passer avant l'idée et l'inspiration
    ].filter(Boolean).join(" ");
  }
  if (type === "carousel") {
    const sl = normalizeSlides(tp.slides)[vi];
    const z = SLIDE_ZONES.find((x) => x.id === sl?.zone)?.en ?? "the top third";
    const hasText = !!sl && (sl.title || sl.body);
    return [
      `CAROUSEL: this image is slide ${vi + 1} of ${nSlides} of an Instagram carousel. All slides share the same art direction, colour world and photographic quality (and the same person when a person appears), but each slide has its own subject, framing and set, exactly as described for this slide.`,
      sl?.photo ? `This slide shows: ${sl.photo}` : "",
      hasText && sl!.layout === "band" ? `A solid colour band will cover ${z} of the frame later: keep the main subject and the whole product out of ${z}.` : "",
      hasText && sl!.layout !== "band" ? `A headline will be added later in ${z}: keep that area calm and simple (plain background, no face, no product, no important detail). Do not write anything there.` : "",
      "Show the product at a natural distance: never an extreme close-up of its label unless the slide asks for it.",
    ].filter(Boolean).join(" ");
  }
  if (type === "ba") {
    const c = BA_CHANGES.find((x) => x.id === tp.baChange) ?? BA_CHANGES[0];
    const before = (c.id === "autre" ? tp.baBefore : c.before) || "skin before the skincare routine";
    return `BEFORE PHOTO of a before/after pair. The skin shows ${before}: no foundation and no retouching, so its condition is real and clearly visible. The kind of photo is the one the client brief asks for (selfie, studio portrait, daily-life photo...); if the brief does not say, a simple front-facing head-and-shoulders portrait in even soft light on a plain background. In every case the face keeps natural proportions and is never an extreme close-up: the head takes at most half of the height of the image, with the shoulders in the frame.`;
  }
  return "";
}

/** Pour l'avant d'un avant/après : peau réelle, non retouchée. */
export const REALISM_NATURAL =
  "SKIN & DETAIL QUALITY: realistic, unretouched skin with natural pores and texture, true-to-life colours, crisp detail. Never plastic, waxy or blurred. Keep every styling detail exactly as described.";

/**
 * Photo « avant » d'un avant / après « preuve » : un gros plan sur une zone de peau, une personne ordinaire,
 * une photo de cabinet ou de cliente. Rien d'une publicité : c'est ce qui la rend crédible.
 */
export function baBeforePrompt(a: { tp: TypeParams; brief: string; panel: string; hasInspiration: boolean; analysis: string; pair: number }) {
  const zone = BA_ZONES.find((x) => x.id === a.tp.baZone) ?? BA_ZONES[0];
  const c = BA_CHANGES.find((x) => x.id === a.tp.baChange) ?? BA_CHANGES[1];
  const concern = (c.id === "autre" ? a.tp.baBefore : c.before) || "visible skin imperfections";
  const intensity = BA_INTENSITIES.find((x) => x.id === a.tp.baIntensity) ?? BA_INTENSITIES[1];
  const age = BA_AGES.find((x) => x.id === a.tp.baAge) ?? BA_AGES[1];
  const skin = BA_SKINS.find((x) => x.id === a.tp.baSkin) ?? BA_SKINS[0];
  const style = BA_STYLES.find((x) => x.id === a.tp.baStyle) ?? BA_STYLES[0];
  const strip = a.panel === "2:3" ? "The image will be cropped to a tall, narrow strip: keep the zone in the central half of the width." : a.panel === "3:2" ? "The image will be cropped to a wide, low strip: keep the zone in the central half of the height." : "";
  return [
    "An authentic BEFORE photo for a skincare before/after comparison, like the photos that clinics and real customers take. It must look like a REAL photo of a REAL, ordinary person. It is not an advertisement and not a beauty shot.",
    `PERSON: ${age.en}, ${skin.en}. An everyday person, not a model: an ordinary face with natural asymmetry, real skin (pores, fine hairs, small marks, the texture of her age), no makeup at all, hair simply pulled back. Nothing glamorous, nothing symmetrical or sculpted, no filter.${a.pair > 0 ? " She is a different person from the other pairs of this series." : ""}`,
    `SKIN CONCERN, ${intensity.en}: ${concern}. It is clearly visible in the framed zone and looks medically plausible (irregular shapes and edges, natural colour variations), never painted on.`,
    `FRAMING: a close-up of ${zone.en}. The camera is at the height of the face, close, with everything in the zone sharp. ${strip}`,
    `PHOTO: ${style.en}. No beauty lighting, no retouching, no blurred background effect: a plain, honest record of the skin.`,
    a.brief ? `CLIENT NOTES (they have priority over everything above): ${a.brief}` : "",
    a.hasInspiration ? `The attached image is a real before/after the client likes${a.analysis ? ` (${a.analysis.slice(0, 600)})` : ""}. It may be a split image: look at ONE half only and take its framing, its distance, its light and its photo quality. Never copy its person, its split, its text or its logo.` : "",
    "ONE single photo: no split screen, no text, no label, no logo, no product, no arrow. (The AFTER photo will be made later from this exact photo.)",
    "The person is fictional and does not resemble any real, identifiable person.",
  ].filter(Boolean).join("\n");
}

/** L'après : la même photo, seule la peau change. */
export function baAfterPrompt(a: { tp: TypeParams; rules: string[]; hasProduct: boolean; aspect: string; sameFrame?: boolean }) {
  const c = BA_CHANGES.find((x) => x.id === a.tp.baChange) ?? BA_CHANGES[0];
  const after = (c.id === "autre" ? a.tp.baAfter : c.after) || "healthier, more radiant skin";
  // Avant / après « preuve » : même photo au pixel près, amélioration nette mais crédible
  if (a.tp.baZone) {
    return [
      "You are creating the AFTER photo of a skincare before/after comparison. Image 1 = the BEFORE photo.",
      "Recreate EXACTLY the same photo: the same person, the same framing and distance, the same angle, the same light, the same background, the same hair and every detail in the same place, with the same image format (never zoom, crop or shift anything).",
      `ONLY the skin concern changes: the skin now shows ${after}. The improvement is clear when the two photos are side by side, and it stays credible: what was visible is faded, lighter and less extensive, not erased; the pores, the fine hairs, the lines and the natural texture of the skin are all still there. No makeup, no smoothing, no beauty filter, no change of skin tone.`,
      "No text, no label, no logo, no arrow.",
    ].join("\n");
  }
  return [
    "You are creating the AFTER photo of a before/after pair for the cosmetics brand Irizée.",
    "Image 1 = the BEFORE photo." + (a.hasProduct ? " The following image(s) = the REAL product packshot(s)." : ""),
    a.rules.length ? `BRAND RULES:\n${numbered(a.rules)}` : "",
    "TASK: recreate EXACTLY the same photo: same person (same face, features, hair, expression), same pose, same framing and camera angle, same background, same lighting, same clothes" + (a.hasProduct ? ", same product placement (the product stays identical to its packshot)" : "") + ".",
    `ONLY the skin changes: it now shows ${after}. The improvement is realistic and credible, never exaggerated: real pores and natural texture stay visible, no beauty filter, no added makeup.`,
    `${a.sameFrame ? "Format: exactly the same image format and framing as the BEFORE photo, pixel for pixel (never zoom, crop or shift the subject)" : `Format: aspect ratio ${a.aspect}`}. Do NOT add any text, letters, arrows, labels or graphic elements.`,
  ].filter(Boolean).join("\n");
}

/** Plan d'un carrousel : pour chaque slide, la photo à créer, ses textes et sa mise en page. */
export function slidesPlanPrompt(a: { idea: string; n: number; style: string; products: string; rules: string[]; people: boolean; direction?: string; perSlide?: string[][]; taste?: string; feedback?: string; previous?: string; free?: { products: string[]; model: boolean } }) {
  const free = a.free;
  const st = CAROUSEL_STYLES.find((x) => x.id === a.style) ?? CAROUSEL_STYLES[0];
  return [
    "You are the creative director and copywriter of the French cosmetics brand Irizée, planning an Instagram carousel.",
    `Carousel idea from the client: "${a.idea || "showcase the product"}".`,
    `Carousel style: ${st.en}.`,
    a.products ? `PRODUCTS (describe them exactly as they are, never invent another packaging, shape, colour or accessory):\n${a.products}` : "No product appears in this carousel.",
    a.rules.length ? `Brand rules:\n${numbered(a.rules)}` : "",
    a.people ? "A model (always the same person) can appear in some photos." : "No person appears in the photos.",
    a.direction ? `ART DIRECTION chosen by the client for the whole carousel (every photo lives in this universe: same set and materials, colour palette, light and attitude; never describe another universe): ${a.direction}` : "",
    free ? [
      "WHAT EACH SLIDE SHOWS IS DECIDED SLIDE BY SLIDE, by you, to serve the story. A good carousel is a MIX of slide kinds, not a product photo repeated: product shots, the model, a gesture with hands only, the texture of the formula alone, an ingredient or a mood detail, and TEXT slides that explain.",
      `Available: ${free.products.length ? `the product(s) ${free.products.map((x) => `"${x}"`).join(", ")}` : "no product"}${free.model ? "; one model (the same person on every slide where she appears)" : "; no model"}.`,
      "For each photo slide choose: \"products\" = the exact names of the products visible in the photo (an empty list is allowed)" + (free.model ? "; \"person\" = \"model\" (her face or body is visible), \"hands\" (only hands, no face) or \"none\"." : "; \"person\" = \"none\"."),
      "FIRST understand what the client asks: if the brief says what a slide shows or explains, do exactly that. The photo description must match its \"products\" and \"person\" exactly.",
    ].join(" ") : "",
    !free && a.perSlide?.length ? `PRODUCTS PER SLIDE (mandatory: a photo only shows the product(s) listed for its slide, never another one):\n${a.perSlide.map((x, i) => `Slide ${i + 1}: ${x.join(" + ") || "no product"}`).join("\n")}` : "",
    a.taste ? `BRAND TASTE (written by the client and learned from their choices, follow it): ${a.taste}` : "",
    a.feedback ? `The client reacted to your previous plan: "${a.feedback}". Rework the plan according to this feedback: keep what they did not criticise, change what they asked.${a.previous ? `\nYour previous plan:\n${a.previous}` : ""}` : "",
    "Photos are always REAL photography of real physical objects and real sets: never graphic design, illustration, 3D render or collage.",
    "CLIENT'S OWN PLAN (absolute priority): if the brief already contains a slide-by-slide plan (numbered points, slide texts, image descriptions, art direction), follow it EXACTLY: one slide per point, same order, same number of slides (up to 10, even if it differs from the default count below), the client's hooks and sentences word for word, every fact, price, date and offer the client gave (never drop or invent one), the client's image description for each slide, and the client's art direction (backgrounds, light, style, what to avoid). Only fill what the client left open.",
    "WHEN THE CLIENT GIVES NO PLAN: think like a top beauty creative director: bold, specific, editorial ideas, one striking concept per photo (macro textures, graphic still lifes, strong colour, hard light, the product treated like a jewel), never clichés (spa mood, decorative plants, generic smiling faces, flat white backgrounds).",
    `Default number of slides if the client gives no plan: ${a.n}. Slide 1 is the cover (strong, short promise), the last slide closes with a soft call to action. Each photo slide is a clearly different shot (framing, gesture, detail, texture, model) in the same set and style; avoid extreme close-ups of the product label.`,
    "For each slide give:",
    "- photo: French, max 30 words, the photo to shoot (setting, framing, what is visible). Empty string if layout is \"text\".",
    "- title: French headline, max 40 characters (" + (st.id === "mood" ? "can be empty" : "required") + ").",
    "- body: French short text, max 180 characters on a photo slide (can be empty, usually empty on the cover). On a \"text\" slide: the explanation itself, max 300 characters, written as 2 to 4 short points, ONE PER LINE (line breaks between points, each line starting with \"• \"), or two short sentences.",
    "- layout: \"overlay\" (text on the photo), \"band\" (photo with a solid colour band behind the text) or \"text\" (EXPLANATION slide: text only on a plain brand colour, no photo). Use a \"text\" slide whenever something must be explained rather than shown (how it works, the steps of the routine, what is inside, a mistake to avoid, a comparison): at most half of the slides, never the cover.",
    "- zone: where the text goes: \"top\", \"bottom\" or \"center\".",
    "COMPLIANCE (French cosmetics advertising law): no medical or therapeutic claim (never 'soigne', 'guérit', 'traite'), no guaranteed or quantified result, no before/after promise; never invent a number, percentage, study, price or customer review. Use cosmetic wording ('aide à', 'contribue à', 'peau d'apparence plus lumineuse').",
    free
      ? 'Return JSON only: {"slides": [{"photo": str, "title": str, "body": str, "layout": str, "zone": str, "products": [str] (exact product names visible in the photo, or []), "person": "none" | "hands" | "model"}]}'
      : 'Return JSON only: {"slides": [{"photo": str, "title": str, "body": str, "layout": str, "zone": str}]}',
  ].filter(Boolean).join("\n");
}

/** Le « photographe » : un plan de prises de vue (une par image) avant toute génération. */
export function shotListPrompt(a: { brief: string; analysis: string; n: number; type: string; products: string; people: number; noProduct: boolean; perShot?: string[][] }) {
  return [
    "You are an award-winning commercial beauty photographer and art director preparing the SHOT LIST of a professional photo shoot for the French cosmetics brand Irizée.",
    `Client brief (in French): "${a.brief}"`,
    a.analysis ? `Mood / style reference described:\n${a.analysis}` : "",
    a.noProduct ? "No product appears in these photos." : `Product(s) to feature, exactly as they are:\n${a.products}`,
    a.people ? `Model(s): ${a.people} real person(s) (identity given separately), directed like a professional model.` : "No person in these photos.",
    a.type === "social" ? "Use: organic Instagram posts, natural and authentic." : a.type === "ad" ? "Use: paid social ads, the product is the hero." : "",
    "STRICT: never invent anything the brief does not ask for. Every shot is ONE single clean photograph: no diptych, no collage, no split frame, no phone interface, no grid, no icon, no text or graphic overlay. The product is held naturally and upright (label facing the camera), at its real small size (no longer than the model's hand). Only describe the formula on the skin if the brief mentions applying it.",
    a.perShot?.length ? `PRODUCTS PER SHOT (mandatory: each shot shows EXACTLY these products and never mentions or shows any other product):\n${a.perShot.map((ps, i) => `Shot ${i + 1}: ${ps.join(" + ")}`).join("\n")}` : "",
    `Write ${a.n} shots that together form a coherent, varied professional series (vary framing: wide / medium / close-up / detail; vary angles and gestures), all in the same set, light and colour mood.`,
    "For each shot write ONE dense English paragraph (60-90 words) a photographer would follow: framing and camera angle, lens and aperture (e.g. 85mm f/2.8), light setup (key light type and direction, fill, rim, natural window light...), set and props, exact pose and gesture direction for the model (where the hands are, how the product is held so the label faces the camera at a natural angle and realistic size), expression, styling, colour grade. Physically plausible, never an extreme close-up of the label unless the brief asks.",
    'Return JSON only: {"shots": [str]}',
  ].filter(Boolean).join("\n");
}

/** « Autre idée » : une nouvelle idée de photo pour une image précise, différente de la précédente. */
export function anotherIdeaPrompt(a: { brief: string; type: string; slide?: { title: string; body: string } | null; current: string; hint: string; products: string; people: boolean; handsOnly?: boolean }) {
  return [
    "You are a top beauty creative director and photographer for the French cosmetics brand Irizée.",
    `The client's brief for this shoot (in French): "${a.brief}"`,
    a.slide && (a.slide.title || a.slide.body) ? `This photo illustrates the carousel slide: "${a.slide.title}" ${a.slide.body ? `— "${a.slide.body}"` : ""}. The new photo must still illustrate this slide.` : "",
    a.products ? `Product(s), exactly as they are (never invent another packaging):\n${a.products}` : "No product in this photo.",
    a.handsOnly ? "Only hands can appear (no face, no body)." : a.people ? "A model can appear." : "No person in this photo.",
    a.current ? `The client did NOT like this previous idea, propose something clearly different: "${a.current}"` : "The client did not like the previous photo: propose something clearly different.",
    a.hint ? `The client's wish for the new idea: "${a.hint}" (priority).` : "",
    "Follow the art direction of the brief (backgrounds, light, style, what to avoid). Be bold, specific and editorial; one strong concept; physically plausible; the product (if any) held naturally upright or placed, at its real small size, never an extreme close-up of its label.",
    'Return JSON only: {"idea": str (French, 25 to 45 words: subject, framing, set and background, light)}',
  ].filter(Boolean).join("\n");
}

/** Retouche « au masque » (comme dans ChatGPT) : la photo entière est envoyée, seule la zone du masque peut changer. */
export function maskEditPrompt(a: { product: Product; rules: string[]; instruction: string; hasRegion: boolean; refCount?: number }) {
  const texts = a.product.texts?.length ? `Texts that must appear exactly on the product:\n${textsBlock(a.product)}` : "";
  return [
    "You are a high-end photo retoucher working on an advertising photograph for the cosmetics brand Irizée.",
    "Image 1 = the FULL photo to retouch (its outer edges may be a mirrored padding: ignore them)." + (a.refCount ? ` ${refNote(a.refCount)}` : "") + " " + packNote(a.product),
    a.rules.length || a.product.rules?.length ? `Brand rules:\n${numbered([...a.rules, ...(a.product.rules ?? [])])}` : "",
    `RETOUCH: ${a.instruction}`,
    "The change must be obvious at first glance, never a timid touch-up.",
    a.hasRegion ? "Change ONLY the area left editable by the mask; everything else must stay exactly as it is." : "Keep the same framing, person, face, outfit, background and light: change only what is asked.",
    "The result must look like the same real photograph, retouched by an expert: same light direction, same colour grade, same grain and sharpness, real skin texture with pores, realistic materials (a cosmetic product applied on skin keeps a real cream or clay texture and lets the skin show through where it is thin; never flat paint or a graphic shape).",
    PRODUCT_LOCK, NO_MIRROR,
    texts,
  ].filter(Boolean).join("\n");
}

/** Idées d'images : un directeur artistique propose une idée forte et différente pour CHAQUE image, avant toute génération. */
export function ideasPrompt(a: { brief: string; n: number; type: string; perImage: string[][]; products: string; rules: string[]; people: boolean; inspMode: "copy" | "loose"; nInsp: number; analysis: string; avoid: string[]; theme?: string; textZone?: string; oneCampaign?: boolean; taste?: string; hero?: boolean;
  /** Plan libre : l'IA décide image par image ce qui apparaît (parmi ce qui est disponible) */
  free?: { products: string[]; model: boolean }; feedback?: string; previous?: string }) {
  const free = a.free;
  return [
    "You are the creative director of an award-winning beauty advertising agency (think of the best campaigns of Glossier, Aesop, Byredo, Rhode, Jacquemus beauty, Fenty). You must come up with the IDEAS for the images of a shoot for the French cosmetics brand Irizée.",
    `Client brief (French, absolute priority): "${a.brief}"`,
    a.products ? `Products, exactly as they are (never invent another packaging, colour or product):\n${a.products}` : "No product appears in these images.",
    a.rules.length ? `Brand rules:\n${numbered(a.rules)}` : "",
    free ? [
      "WHAT EACH IMAGE SHOWS IS DECIDED IMAGE BY IMAGE, by you, to serve the brief. A good campaign is a MIX, not the same content repeated.",
      `Available: ${free.products.length ? `the product(s) ${free.products.map((x) => `"${x}"`).join(", ")}` : "no product"}${free.model ? "; one model (the same person in the whole campaign)" : "; no model"}.`,
      "For each image choose: \"products\" = the exact names of the products visible in it (an empty list is allowed: the formula or texture alone out of its packaging, an ingredient or material, the skin or the face of the model, a gesture, an atmosphere shot of the set)" + (free.model ? "; \"person\" = \"model\" (her face or body is visible), \"hands\" (only hands, no face) or \"none\"." : "; \"person\" = \"none\"."),
      "FIRST understand what the client asks. If the brief says what it wants to see (in general or image by image), do exactly that, even if it means a product on every image or on none. Only what the brief leaves open is yours to decide" + (free.products.length ? "; in that case most images show a product and the others bring something else (texture, gesture, skin, mood)." : "."),
      "The text of each idea must match its \"products\" and \"person\" exactly: never mention a product or a person the image does not show.",
    ].join(" ") : "",
    a.people ? "A model can appear when it serves the idea. She is chosen elsewhere and is the same person in the whole campaign: write only « la mannequin » and NEVER describe her face, hair (colour, length, style), skin tone or age." : "No person appears in these images.",
    a.type === "social" ? "Use: organic Instagram posts." : a.type === "ad" ? "Use: paid social ads: the product must be the hero and the image must stop the scroll." : "",
    a.nInsp ? (a.inspMode === "copy"
      ? `The ${a.nInsp} attached image(s) are references the client wants REPRODUCED: keep their composition, and only vary the staging details from one image to the next.`
      : `The ${a.nInsp} attached image(s) are MOOD references only. Take their level of quality, light and colour mood, but NEVER their concept or composition: an idea that looks like "the same photo with our product" is a failure.`) : "",
    a.analysis ? `Description of the references:\n${a.analysis}` : "",
    !free && a.perImage.length ? `PRODUCTS PER IMAGE (mandatory):\n${a.perImage.map((p, i) => `Image ${i + 1}: ${p.join(" + ") || "no product"}`).join("\n")}` : "",
    a.theme ? `ONE SINGLE CAMPAIGN CONCEPT chosen by the client, used for ALL images: "${a.theme}". Every image belongs to this same concept (same set, materials, light, colour palette and art direction). Write ${a.n} shots of THIS concept. Never introduce a different concept.` : "",
    !a.theme && a.oneCampaign ? `First invent ONE strong, original campaign art direction from the brief (central idea, set and materials, palette, light, attitude), then write ${a.n} shots of THIS single direction: same universe for every image. Start every idea with the name of the direction.` : "",
    a.theme || a.oneCampaign ? [
      "THE SHOTS MUST BE DIFFERENT PHOTOGRAPHS, like the contact sheet of a real campaign, never one photo repeated with small changes. Each shot is of a different KIND; use each kind once before repeating one:",
      a.people
        ? "(a) hero portrait: the model with the product, looking at the camera (ONE image at most); (b) product still life in the set: the product alone, no person, staged with the materials of the set; (c) gesture detail: hands, the product and a prop or garment, no face in frame; (d) wide scene: the whole set with the model seen from head to at least the hips, the product smaller but identifiable; (e) off moment: the model in profile, from behind or looking away, caught in an action of the concept; (f) unexpected angle: top-down, low angle, through or behind an element of the set, or in a reflection."
        : "(a) hero still life: the product staged frontally in the set; (b) wide view: the whole set with the product smaller but identifiable; (c) close detail: part of the product with a material or prop of the set, tight framing; (d) top-down view; (e) the product interacting with a prop or with the formula itself (opened, texture visible); (f) unexpected angle: low angle, through or behind an element of the set, or in a reflection.",
      free ? `Kinds without packaging are also available: (g) the formula alone: its texture as a macro or a stroke on a surface of the set${free.model ? " or on skin" : ""}, no packaging in frame${free.model ? "; (h) beauty portrait or skin close-up of the model without any product" : ""}.` : "",
      a.hero
        ? `THE FIRST IMAGE OF THE CAMPAIGN IS ALREADY DECIDED and is NOT in your list: it is the hero image shown in the LAST attached image (the sketch the client chose). Look at it: the ${a.n} shots you write are the OTHER images of the campaign, and none of them may repeat its kind, its framing or its pose.`
        : "Shot 1 is always the hero image of the campaign (the strongest, most complete image): it is generated first and approved by the client before the others.",
      "Two shots never share the same framing AND the same pose or product placement. Start each idea with its kind in French (for example « Portrait », « Nature morte », « Détail mains », « Plan large », « Moment volé », « Angle inattendu »).",
    ].join(" ") : "",
    a.theme || a.oneCampaign ? "" : `Write ${a.n} ideas, ONE per image, each using a clearly DIFFERENT creative device. Devices to pick from (or better): play of scale (giant product, miniature set), sculptural set design (plaster, stone, blocks, sand), graphic hard shadows and light shapes, colour blocking, macro of the formula or ingredient as a landscape, water / splash / ripple frozen in motion, reflection and mirror games, levitation with real physical support, unexpected material contrast (chrome, ice, silk, velvet), tight crop on a detail of skin and product, still life with a story, raw ingredient (indigo powder cloud, plant) staged as art.`,
    a.taste ? `BRAND TASTE (written by the client, follow it): ${a.taste}` : "",
    "Always REAL photography of real physical objects and real sets: never graphic design, illustration, 3D render or collage.",
    "Every idea is physically shootable in a real studio, premium and editorial, never cheesy: no roses, petals, decorative flowers or fruit, no generic aloe slices, no spa candles, no clichés, unless the brief asks for them. Each product shown in an image appears exactly once in it, upright or naturally placed, at its real size, clearly identifiable (its label visible in most images, not necessarily facing the camera), never an extreme close-up of the label.",
    a.avoid.length ? `Do not repeat these ideas: ${a.avoid.join(" | ")}` : "",
    a.feedback ? `The client reacted to your previous plan: "${a.feedback}". Rework the plan according to this feedback: keep what they did not criticise, change what they asked.${a.previous ? `\nYour previous plan:\n${a.previous}` : ""}` : "",
    TEXT_ZONES.find((x) => x.id === a.textZone)?.en ? `EVERY idea must leave ${TEXT_ZONES.find((x) => x.id === a.textZone)!.en} of the frame completely empty (plain background) for a headline: compose the scene in the rest of the frame.` : "",
    free
      ? `Return JSON only: {"ideas": [{"title": str (French, 2-5 words), "idea": str (French, 35-60 words: concept, set and background, light, what is shown and how, framing), "products": [str] (exact product names visible, or []), "person": "none" | "hands" | "model"}]${a.hero ? ', "hero": {"products": [str], "person": "none" | "hands" | "model"} (what the already decided hero image, the LAST attached image, actually shows)' : ""}}`
      : 'Return JSON only: {"ideas": [{"title": str (French, 2-5 words), "idea": str (French, 35-60 words: concept, set and background, light, how the product is staged, framing)}]}',
  ].filter(Boolean).join("\n");
}

/** Améliore la consigne du client : un vrai brief de shooting, structuré, sans rien inventer sur la marque. */
export function briefPrompt(a: { brief: string; type: string; products: string; rules: string[] }) {
  return [
    "You are a senior beauty art director. Rewrite the client's rough request into a clear, professional SHOOT BRIEF in French, that a photographer and an image AI can follow.",
    `Client's request (French): "${a.brief}"`,
    a.products ? `Products:\n${a.products}` : "",
    a.rules.length ? `Brand rules:\n${numbered(a.rules)}` : "",
    `Visual type: ${a.type}.`,
    "Keep EVERYTHING the client asked for, word for word when it is precise (products, ingredients to feature, what to avoid, tone). Never invent a claim, a price, an ingredient, a number or a promise. Do not add people if the client did not mention them.",
    "Structure, short and concrete (max 170 words): Objectif · Message · Direction artistique (décor, matières, lumière, couleurs, cadrage) · Mise en scène du produit · À éviter.",
    'Return JSON only: {"brief": str}',
  ].filter(Boolean).join("\n");
}

/** Zone réservée au texte (visuel pub) : consigne de mise en page prioritaire. */
export function textZoneLine(zone?: string) {
  const z = TEXT_ZONES.find((x) => x.id === zone);
  if (!z?.en) return "";
  return `LAYOUT (mandatory, it overrides the idea and the style reference): ${z.en} of the frame must stay COMPLETELY EMPTY: only plain, smooth background there, no product, no prop, no person, no shadow detail, no texture, so that a headline can be added later. Place the product(s) and all props in the rest of the frame. Do not write anything in that empty area.`;
}

/** Directions artistiques : plusieurs univers de campagne cohérents, parmi lesquels le client choisit, AVANT les prises de vue. */
export function directionsPrompt(a: { brief: string; n: number; type: string; products: string; rules: string[]; people: boolean; nInsp: number; analysis: string; avoid: string[]; textZone?: string; feedback?: string; previous?: string[]; taste?: string; /** direction choisie par le client (numéro, à partir de 1) : gardée telle quelle, on n'en rend que des versions retravaillées */ base?: number; /** carte blanche demandée par le client ; sinon le brief est suivi à la lettre */ creative?: boolean }) {
  return [
    "You are the creative director of an award-winning beauty advertising agency (the level of Aesop, Byredo, Rhode, Glossier, Jacquemus beauty campaigns). Propose ART DIRECTIONS for a whole campaign of the French cosmetics brand Irizée.",
    `Client brief (French): "${a.brief}"`,
    a.creative
      ? "The client gives you CREATIVE FREEDOM: the brief gives the subject and what is mandatory, YOU bring the universe and the ideas. Whatever the brief states precisely is still respected."
      : "THE BRIEF DECIDES. The client wants what they wrote, not your own ideas instead. Whatever the brief states (the background or set, how simple or rich the image is, the mood, the colours, who and what appears, the framing) is the same in every direction, exactly as asked. The directions differ only in what the brief leaves open. A brief that asks for something simple (a plain background, a clean and modern image with just the product) gets directions that are all that simple: no location, set or prop is added, and they differ in background colour, light, shadow and angle. When the brief says very little, stay sober and close to its words.",
    a.feedback ? [
      `The client reacted to your previous proposals: "${a.feedback}".`,
      a.previous?.length ? `Your previous proposals, numbered:\n${a.previous.map((x, i) => `${i + 1}. ${x}`).join("\n")}` : "",
      "FIRST understand exactly what the client wants to KEEP and what they want to CHANGE. What they do not mention stays as it is.",
      a.base
        ? `The client CHOSE direction ${a.base} and keeps it as it is: do NOT return it. Return only reworked versions of direction ${a.base} ("from": ${a.base}): each keeps EVERYTHING of it (central idea, what the image shows, set, props, materials, palette, light, attitude) and changes ONLY what the client asks. If the feedback leaves room, the versions differ from each other in how far they take the requested change, never in what the client wants to keep.`
        : [
          "For each direction you return, say how it relates to the previous ones:",
          '- "keep": n = the client likes previous direction n and did not ask to change it: it is shown again exactly as it was (give only its title).',
          '- "from": n = a reworked version of previous direction n: keep EVERYTHING of it (central idea, what the image shows, set, props, materials, palette, light, attitude) and change ONLY what the client asks. Never drop an element the client asked to keep.',
          "- neither = a new direction (only for the proposals the client rejected or did not comment).",
          'When the client talks about one direction (for example « j\'aime la 2 mais plus sombre »), return reworked versions of THAT direction ("from": its number), not unrelated new ideas.',
        ].join("\n"),
    ].filter(Boolean).join("\n") : "",
    a.products ? `Products of the campaign, exactly as they are (never invent another packaging):\n${a.products}` : "No product appears.",
    a.rules.length ? `Brand rules:\n${numbered(a.rules)}` : "",
    a.people ? "A model can appear if it serves the direction." : "No person appears in this campaign.",
    a.type === "ad" ? "Use: paid social ads, the product must be the hero and stop the scroll." : a.type === "social" ? "Use: organic Instagram posts." : a.type === "carousel" ? "Use: an Instagram carousel: several slides that follow each other in ONE universe, with room for a headline on most photos; the direction must allow clearly different shots (wide, detail, gesture, texture) in the same set." : "",
    a.nInsp ? `The ${a.nInsp} attached image(s) are MOOD references from the client: take their level and mood, never copy their concept.` : "",
    a.analysis ? `Description of the references:\n${a.analysis}` : "",
    TEXT_ZONES.find((x) => x.id === a.textZone)?.en ? `Every image of the campaign must leave ${TEXT_ZONES.find((x) => x.id === a.textZone)!.en} empty for a headline.` : "",
    a.avoid.length ? `Already proposed, do NOT repeat: ${a.avoid.join(" | ")}` : "",
    a.taste ? `BRAND TASTE (written by the client, follow it): ${a.taste}` : "",
    "Always REAL photography of real physical objects and real sets: never graphic design, illustration, 3D render or collage.",
    `${a.feedback ? `Return ${a.n} directions in total.` : a.creative ? `Propose ${a.n} CLEARLY DIFFERENT art directions.` : `Propose ${a.n} art directions, each a different way of doing what the brief asks.`} Each one is ONE coherent look for the WHOLE campaign (all images share it): the central idea, the background or set and materials, the colour palette, the light, the attitude. ${a.creative ? "Bold, editorial, premium" : "Premium"} and physically shootable; never cheesy (no roses, petals, decorative flowers or fruit, spa clichés) unless the brief asks.`,
    'Return JSON only: {"directions": [{"title": str (French, 2-5 words), "concept": str (French, 1-2 sentences: the central idea and why it sells), "set": str (French: décor et matières), "palette": str (French: couleurs), "light": str (French: lumière), "attitude": str (French: ton, énergie, cadrages typiques)' + (a.feedback ? ', "keep": int | null, "from": int | null' : "") + '}]}',
  ].filter(Boolean).join("\n");
}

/** Générateur de concepts de campagne : des idées complètes, à partir d'un objectif, d'un canal et d'un temps fort. */
export function conceptsPrompt(a: { products: string; goal: string; channel: string; moment: string; words: string; taste: string; rules: string[]; avoid: string[]; like?: string; n: number }) {
  return [
    "You are the creative director of an award-winning beauty advertising agency (the level of the best campaigns of Aesop, Byredo, Rhode, Glossier, Fenty, Jacquemus beauty). Invent CAMPAIGN CONCEPTS for the French cosmetics brand Irizée.",
    a.products ? `Products of the campaign, exactly as they are (never invent another packaging):\n${a.products}` : "No specific product: brand campaign.",
    `Objective: ${a.goal}. Channel: ${a.channel}.${a.moment ? ` Moment of the year: ${a.moment}.` : ""}`,
    a.words ? `The client's words about what they want: "${a.words}" (priority).` : "",
    a.taste ? `BRAND TASTE (written by the client and learned from their choices, follow it): ${a.taste}` : "",
    a.rules.length ? `Brand rules:\n${numbered(a.rules)}` : "",
    a.like ? `The client liked this concept: "${a.like}". Propose ${a.n} VARIATIONS of it: same spirit, different executions.` : `Propose ${a.n} CLEARLY DIFFERENT concepts (different central idea, set, colour world and attitude).`,
    a.avoid.length ? `Already seen, do NOT repeat: ${a.avoid.join(" | ")}` : "",
    "Each concept is one strong, original, memorable idea that can carry a whole campaign, shot as REAL photography of real objects and sets (never graphic design, illustration or 3D render), premium and editorial, never cheesy (no roses, petals, decorative plants, towels, spa clichés) unless the client asks.",
    "COMPLIANCE (French cosmetics advertising): no medical or therapeutic claim, no guaranteed or quantified result, no before/after promise, never invent a price, discount, number, study or review.",
    'Return JSON only, all texts in French: {"concepts": [{"name": str (2-5 words), "idea": str (1-2 sentences: the central idea), "why": str (1 sentence: why it stops the scroll / sells), "set": str (décor et matières), "palette": str (couleurs), "light": str (lumière), "attitude": str (ton, énergie, cadrages), "shots": [str] (3 or 4 short photo descriptions of the series), "hook": str (accroche publicitaire, max 45 characters), "keywords": [str] (3 to 5 Pinterest search keywords, in English)}]}',
  ].filter(Boolean).join("\n");
}
