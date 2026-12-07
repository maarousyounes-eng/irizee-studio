# CLAUDE.md

Repères pour travailler sur Irizée Studio (création de visuels IA pour Irizée).

## Commandes

```bash
npm run dev          # serveur local (localhost:3000)
npm run build        # build de production
npm run type-check   # tsc --noEmit
npm test             # vitest run (tests dans src/lib/*.test.ts)
```

Pas de script `lint`.

## Architecture

Next.js 14 App Router, deux groupes de routes :
- `(auth)` : `/login`, public.
- `(dashboard)` : tout le reste, avec la `Sidebar` (`src/components/layout/Sidebar.tsx`) filtrée par rôle (`admin`, `employee`, `creator`). `src/middleware.ts` redirige les visiteurs non connectés.

Modules principaux :
| Route | Rôle |
|---|---|
| `/studio` | Nouvelle campagne : `CampaignWizard` pour l'équipe, `NewShootForm` (formulaire classique) pour les créateurs |
| `/shoots`, `/shoots/[id]` | Shootings et leurs images (`ShootView`) |
| `/review`, `/library`, `/trash` | Validation, bibliothèque, corbeille |
| `/idees` | Idées de campagne (équipe) |
| `/ads` | Pubs (équipe) : éditeur actuel `ads3` (`/ads/new`, `/ads/d/[id]`, `/ads/decliner`), anciennes campagnes `ads2` en lecture (`/ads/c/[id]`), kit de marque `/ads/brand` |
| `/products`, `/models` | Produits et mannequins |
| `/settings/*` | Projets, équipe & quotas, règles de marque, DA, coûts IA, comparatif de modèles |

API dans `src/app/api/*` : chaque route passe par `requireUser()` / `handle()` (`src/lib/api.ts`). Intégrations : `GET /api/sso` (connexion unique depuis le portail Irizée Tools), `POST /api/ads3/send` (envoi d'une pub vers la file « À valider » d'Irizée Brand).

## Supabase

Trois clients dans `src/lib/supabase/` :
- `client.ts` : navigateur (`"use client"`)
- `server.ts` : Server Components et routes API (cookies via `next/headers`)
- `middleware.ts` : uniquement pour `src/middleware.ts`

Ne pas les mélanger. Les types de lignes sont dans `src/types/index.ts`. Toute la sécurité repose sur les règles RLS.

## Couche IA : `src/lib/gemini.ts`

Malgré son nom, le fichier passe d'abord par OpenAI :
- images : `"openai:auto"` (`IMAGE_MODEL` dans `lib/generation.ts`), modèle choisi par `resolveOpenAIModel` sauf `OPENAI_IMAGE_MODEL` ;
- textes : OpenAI (`resolveOpenAITextModel`, sauf `OPENAI_TEXT_MODEL`) ; Gemini seulement si `TEXT_ENGINE=gemini` ou sans `OPENAI_API_KEY`, ou en relais ;
- plafond de dépense vérifié avant chaque appel (RPC `ai_spend`, migration `021_ai_budget`, variables `STUDIO_*_BUDGET_EUR`) ;
- chaque appel est journalisé dans `ai_calls` quand il est fait sous `withAiCtx(...)`.

À n'importer que côté serveur.

## Migrations

Dans `supabase/migrations/`. 001 à 003 n'existent que dans l'historique de la base en production ; voir `supabase/migrations/README.md` (dont le renommage 021 → `022_competitor_shelf.sql`). Ne jamais modifier une migration déjà appliquée : en ajouter une nouvelle.

## Git

- Les PR visent la branche `dev`.
- La production se déploie depuis `main`.
- Messages de commit, commentaires et docs en français.
