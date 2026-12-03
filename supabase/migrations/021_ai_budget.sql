-- Plafond de dépense IA : dépense du mois, du jour (toute l'équipe) et du jour
-- pour un utilisateur, lues depuis ai_calls. SECURITY DEFINER car la lecture
-- de ai_calls est réservée au staff (is_staff) alors que tout utilisateur
-- connecté doit pouvoir être contrôlé. Ne renvoie que des totaux.
-- Jours et mois à l'heure de Paris.

create or replace function public.ai_spend(p_user uuid)
returns table (month_eur numeric, day_eur numeric, user_day_eur numeric, is_admin boolean)
language sql
stable
security definer
set search_path = public
as $$
  with bounds as (
    select
      date_trunc('month', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris' as month_start,
      date_trunc('day',   now() at time zone 'Europe/Paris') at time zone 'Europe/Paris' as day_start
  )
  select
    coalesce((select sum(cost_eur) from ai_calls, bounds where created_at >= bounds.month_start), 0),
    coalesce((select sum(cost_eur) from ai_calls, bounds where created_at >= bounds.day_start), 0),
    coalesce((select sum(cost_eur) from ai_calls, bounds where created_at >= bounds.day_start and user_id = p_user), 0),
    coalesce((select role = 'admin' from profiles where id = p_user), false);
$$;

revoke all on function public.ai_spend(uuid) from public, anon;
grant execute on function public.ai_spend(uuid) to authenticated;

create index if not exists ai_calls_user_created_idx on public.ai_calls (user_id, created_at desc);
