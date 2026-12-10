import { describe, it, expect } from "vitest";
import { buildPrompt, formulaLine, heroShotLine, textureRoleLine } from "./prompts";
import type { Product } from "@/types";

const produit = (name: string, extra: Partial<Product> = {}) => ({ id: name, name, texts: [], look: "", real_size: "", rules: [], ...extra }) as Product;
const base = { rules: [], userPrompt: "Les deux soins côte à côte", aspect: "4:5", analysis: "", variation: "", nProductImages: 1, hasModelRef: false, noPeople: true, hasStyleRef: false };

describe("texture du soin", () => {
  it("dit à quel produit appartient chaque photo de texture, dans l'ordre des images", () => {
    const p = buildPrompt({ ...base, product: produit("Masque Nila"), others: [{ product: produit("Sérum"), n: 1 }], textures: ["Masque Nila", "Sérum"] });
    const masque = p.indexOf(`Next image: ${textureRoleLine("Masque Nila")}`);
    const serum = p.indexOf(`Next image: ${textureRoleLine("Sérum")}`);
    expect(masque).toBeGreaterThan(-1);
    expect(serum).toBeGreaterThan(masque);
    // après les images des produits
    expect(masque).toBeGreaterThan(p.indexOf('packshot of the product "Sérum"'));
  });

  it("ne parle de texture que pour les produits qui ont une photo", () => {
    const p = buildPrompt({ ...base, product: produit("Masque Nila"), others: [{ product: produit("Sérum"), n: 1 }], textures: ["Masque Nila"] });
    expect(p).toContain(textureRoleLine("Masque Nila"));
    expect(p).not.toContain(textureRoleLine("Sérum"));
    expect(buildPrompt({ ...base, product: produit("Masque Nila") })).not.toContain("TEXTURE REFERENCE");
  });

  it("fait passer la photo avant le texte de la fiche", () => {
    expect(formulaLine({ applied_look: "pâte bleue" }, true)).toContain("the TEXTURE REFERENCE is right");
    expect(formulaLine({ applied_look: "" }, true)).toContain("TEXTURE REFERENCE");
    // sans photo : le texte de la fiche, inchangé ; sans rien : aucune consigne inventée
    expect(formulaLine({ applied_look: "pâte bleue" }, false)).toBe("The formula itself (out of the tube or applied on skin): pâte bleue. Always show this exact colour and texture.");
    expect(formulaLine({}, false)).toBe("");
  });

  it("fait passer la photo de texture avant l'esquisse sur l'image pilote", () => {
    expect(heroShotLine(true)).toContain("wins over the sketch");
    expect(heroShotLine(false)).not.toContain("TEXTURE REFERENCE");
    const avec = buildPrompt({ ...base, product: produit("Masque Nila"), textures: ["Masque Nila"], seriesRef: true, seriesMode: "sketch", shot: heroShotLine(true) });
    expect(avec).toContain("never from the sketch");
    const sans = buildPrompt({ ...base, product: produit("Masque Nila"), seriesRef: true, seriesMode: "sketch", shot: heroShotLine(false) });
    expect(sans).not.toContain("never from the sketch");
  });
});
