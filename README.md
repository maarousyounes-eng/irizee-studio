# Irizée Studio

Plateforme de création de shootings photo IA pour le site et les réseaux d'Irizée : produit + images d'inspiration + consigne → plusieurs variantes contrôlées automatiquement, avec corrections, mannequins, bibliothèque de concepts, déclinaison en formats et validation avant publication.

**Stack** : Next.js 14 (App Router) · Supabase (Postgres, Auth, Storage) · Vercel · OpenAI (images et textes, dont le contrôle qualité). Gemini ne sert plus que de relais pour les textes et au comparatif de modèles (admin).

## Modules

- **Nouvelle campagne** (`/studio`) : assistant de campagne pour l'équipe, formulaire classique pour les créateurs ; puis *Shootings*, *À valider*, *Bibliothèque*.
- **Ads** (`/ads`, équipe uniquement) : l'éditeur de pubs actuel (`/ads/new`, `/ads/d/[id]`, composants `ads3`) et la liste des anciennes campagnes générées (`/ads/c/[id]`, `ads2`). Une pub terminée part vers la file « À valider » d'Irizée Brand via `POST /api/ads3/send` ; rien n'est publié chez Meta depuis le Studio.
- **Connexion unique** : `GET /api/sso?token=…` ouvre une session depuis le portail Irizée Tools, uniquement pour un compte qui existe déjà.

## IA

Tout passe par `src/lib/gemini.ts` :
- **Images** : OpenAI (`IMAGE_MODEL = "openai:auto"`). Le modèle le plus récent du compte est choisi automatiquement (`resolveOpenAIModel`), sauf si `OPENAI_IMAGE_MODEL` le fixe.
- **Textes** : OpenAI, modèle choisi automatiquement (`resolveOpenAITextModel`) sauf si `OPENAI_TEXT_MODEL` le fixe. Gemini n'est utilisé que si `TEXT_ENGINE=gemini` ou si `OPENAI_API_KEY` est absente.
- **Plafond de dépense** vérifié avant chaque appel payant (fonction SQL `ai_spend`, migration `021_ai_budget`) : 400 €/mois et 80 €/jour pour toute l'équipe, 25 €/jour par personne (hors admin). Chaque appel est journalisé dans `ai_calls` (page *Coûts IA*).

## Rôles

| Rôle | Accès |
|---|---|
| `admin` | Tout : produits, mannequins, règles de marque, projets, équipe & quotas, validation |
| `employee` (Équipe Irizée) | Shootings, produits, mannequins, bibliothèque, validation |
| `creator` (Créateur / agence) | Uniquement les produits des projets auxquels il est assigné ; soumet ses images à validation |

Le premier compte créé devient `admin`. Les suivants sont `creator` sans aucun accès jusqu'à ce que l'admin les ajoute à un projet (page *Projets*). Toute la sécurité repose sur les règles RLS de Supabase (voir `supabase/migrations`).

## Lancer en local

```bash
cp .env.local.example .env.local   # renseigner les clés
npm install
npm run dev
```

## Variables d'environnement

| Variable | Rôle |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Connexion Supabase (publiques) |
| `SUPABASE_SERVICE_ROLE_KEY` | Invitations par email dans *Équipe* et connexion unique (`/api/sso`) |
| `OPENAI_API_KEY` | **Obligatoire**, serveur uniquement : images et textes |
| `OPENAI_IMAGE_MODEL`, `OPENAI_TEXT_MODEL` | Optionnels : fixent le modèle au lieu du choix automatique |
| `TEXT_ENGINE` | Optionnel : `gemini` pour forcer Gemini sur les textes |
| `GEMINI_API_KEY` | Optionnel : relais texte et comparatif de modèles |
| `STUDIO_MONTHLY_BUDGET_EUR`, `STUDIO_DAILY_BUDGET_EUR`, `STUDIO_USER_DAILY_BUDGET_EUR` | Optionnels : plafonds IA (400 / 80 / 25 € par défaut) |
| `SSO_PUBLIC_KEY` | Clé publique du portail Irizée Tools (connexion unique) |
| `STUDIO_TO_BRAND_SECRET` | Secret partagé avec Irizée Brand pour l'envoi des pubs (à défaut : `SSO_SHARED_SECRET`) |
| `BRAND_URL` / `NEXT_PUBLIC_BRAND_URL` | Adresse d'Irizée Brand (par défaut `https://irizee-brand.com`) |

## Fonctionnement d'un shooting

1. `POST /api/shoots` crée le shooting et N images (état `generating`), après analyse des inspirations.
2. Le navigateur appelle `POST /api/images/[id]/generate` puis `/qc` pour chaque image (3 en parallèle) : une génération par requête, pour rester sous les limites de durée de Vercel.
3. Corrections (`/correct`), réparation d'étiquette et déclinaisons de format (`/formats`) créent de nouvelles images liées à l'image d'origine.
4. Le quota mensuel de chaque utilisateur est vérifié avant chaque génération.

## Base de données

Les migrations sont dans `supabase/migrations/`. Elles ont été appliquées au projet Supabase `irizee-studio` ; les trois premières (001 à 003) n'existent que dans l'historique de la base (voir `supabase/migrations/README.md`).
