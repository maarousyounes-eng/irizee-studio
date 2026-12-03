-- Rayon « Concurrents » : une capture de pub concurrente est une inspiration rangée sous le nom d'une marque.
-- competitor vide = inspiration de la maison (bibliothèque DA), inchangé.
alter table public.inspiration_library add column if not exists competitor text;
create index if not exists inspiration_library_competitor_idx on public.inspiration_library (competitor) where competitor is not null;
