-- ============================================================
-- BANIMAK — Carte bancaire enregistrée dès l'inscription (01/12/2026)
-- ============================================================
-- Décision d'Anaïs et de sa community manager : un praticien enregistre sa carte (0 € prélevé) dès
-- l'inscription, pendant ses rendez-vous offerts ; au dépassement du quota (migration 139), il lance
-- l'abonnement d'un clic sur cette carte, sans la ressaisir.
--
-- Stripe garde la carte (jamais le numéro chez nous). On ne recopie ici que ce qu'il faut pour
-- l'afficher : marque, 4 derniers chiffres, expiration, et l'identifiant du moyen de paiement.
--   * écrite UNIQUEMENT par les fonctions Edge (service_role) : sync-card ;
--   * lisible par son titulaire (et l'admin) ;
--   * supprimée avec le compte (on delete cascade).
-- Aucune offre n'est modifiée ici : l'abonnement reste piloté par le webhook (migration 134).
--
-- Retour arrière : drop table public.billing_cards;
-- ============================================================

create table if not exists public.billing_cards (
  user_id uuid primary key references public.users(id) on delete cascade,
  stripe_payment_method_id text not null,
  brand text not null,
  last4 text not null check (last4 ~ '^[0-9]{4}$'),
  exp_month integer check (exp_month between 1 and 12),
  exp_year integer check (exp_year between 2000 and 2200),
  updated_at timestamptz not null default now()
);

alter table public.billing_cards enable row level security;

drop policy if exists "billing_cards: le titulaire lit la sienne" on public.billing_cards;
create policy "billing_cards: le titulaire lit la sienne" on public.billing_cards
  for select using (user_id = auth.uid() or is_admin());
-- Aucune policy d'écriture : seul le service_role (qui contourne la RLS) écrit.

revoke all on public.billing_cards from anon;
revoke insert, update, delete on public.billing_cards from authenticated;

notify pgrst, 'reload schema';
