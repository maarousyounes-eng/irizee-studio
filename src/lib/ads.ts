// Module Ads : paires de polices partagées (client + serveur). Le reste des anciennes constantes a été retiré (inutilisé).

export const FONT_PAIRS: Record<string, { label: string; title: string; titleWeight: number; body: string; desc: string }> = {
  elegant: { label: "Élégant", title: "'Playfair Display', serif", titleWeight: 700, body: "'Inter', sans-serif", desc: "Serif chic + texte net" },
  bold: { label: "Impact", title: "'Archivo Black', sans-serif", titleWeight: 400, body: "'Inter', sans-serif", desc: "Gros titre percutant" },
  soft: { label: "Doux", title: "'Fraunces', serif", titleWeight: 600, body: "'DM Sans', sans-serif", desc: "Arrondi et chaleureux" },
};
