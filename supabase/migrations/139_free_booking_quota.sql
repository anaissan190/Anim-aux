-- ============================================================
-- ANIMÉAUX — Les 10 premiers rendez-vous sont offerts (18/11/2026)
-- ============================================================
-- Décision d'Anaïs et de sa community manager : un praticien a TOUTES les
-- fonctionnalités tant qu'il a moins de N rendez-vous pris via l'application
-- (N = 10 par défaut, réglable dans l'administration). À partir du N-ième, il doit
-- s'abonner pour continuer à recevoir des réservations.
--
-- Ce qui compte (doctor_booking_count) :
--   * les rendez-vous pris par des clients : pending, confirmed, completed. Les
--     annulés et les absences (no_show) ne comptent pas ;
--   * les séjours demandés ou confirmés (un séjour = un rendez-vous) ;
--   * jamais ce qu'un praticien se réserve à lui-même (essais et démonstrations).
--
-- Ce qui change : doctor_has_pro() répond « oui » pour un abonné (ou membre d'un
-- cabinet abonné, comme avant, désormais doctor_is_paid) OU pour un praticien qui n'a
-- pas atteint le quota. Tout ce qui en dépend s'adapte seul : réservation de
-- rendez-vous, liste d'attente, séjours, créneaux affichés dans la recherche.
--
-- Après le quota, le praticien garde l'accès à son espace (agenda, patients, messages
-- déjà reçus) : seules les NOUVELLES réservations sont refusées. Il peut aussi répondre
-- aux messages : la policy de la migration 133 (qui interdisait d'écrire depuis un
-- praticien gratuit) revient à celle de la 128 (on ne peut pas ÉCRIRE À un praticien
-- sans accès). Les rendez-vous déjà pris restent valides.
--
-- Retour arrière : recréer doctor_has_pro avec le corps de doctor_is_paid, et la
-- policy de messages de la migration 133.
-- ============================================================

insert into public.app_settings (key, value) values ('free_appointment_quota', '10')
on conflict (key) do nothing;

-- Réglage admin : on ajoute le quota aux clés acceptées.
create or replace function public.admin_set_setting(p_key text, p_value text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Accès réservé aux administrateurs';
  end if;

  if p_key = 'launch_phase' then
    if p_value not in ('open', 'prelaunch') then raise exception 'Phase inconnue'; end if;
  elsif p_key = 'public_launch_date' then
    if p_value <> '' and p_value !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Date invalide'; end if;
  elsif p_key = 'prelaunch_threshold' then
    if p_value <> '' and p_value !~ '^\d{1,5}$' then raise exception 'Seuil invalide'; end if;
  elsif p_key = 'free_appointment_quota' then
    if p_value !~ '^\d{1,4}$' then raise exception 'Le quota doit être un nombre entier d''au moins 1'; end if;
    if p_value::int < 1 then raise exception 'Le quota doit être un nombre entier d''au moins 1'; end if;
  else
    raise exception 'Réglage inconnu';
  end if;

  insert into public.app_settings (key, value, updated_at) values (p_key, p_value, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();

  insert into public.admin_actions_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'set_setting', 'setting', null, jsonb_build_object('key', p_key, 'value', p_value));
end;
$$;
grant execute on function public.admin_set_setting(text, text) to authenticated;

-- Quota en vigueur (10 si le réglage est absent ou illisible).
create or replace function public.free_booking_quota()
returns integer
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    (select case when value ~ '^\d{1,4}$' and value::int >= 1 then value::int end
     from public.app_settings where key = 'free_appointment_quota'),
    10
  );
$$;
grant execute on function public.free_booking_quota() to anon, authenticated;

-- Rendez-vous « pris via l'application » d'un praticien.
create or replace function public.doctor_booking_count(p_doctor_id uuid)
returns integer
language sql
security definer
set search_path = public
stable
as $$
  select
    (select count(*)::int
       from public.appointments a
       join public.doctors d on d.id = a.doctor_id
      where a.doctor_id = p_doctor_id
        and a.status in ('pending', 'confirmed', 'completed')
        and a.patient_id <> d.user_id)
    +
    (select count(*)::int
       from public.stays s
       join public.doctors d on d.id = s.doctor_id
      where s.doctor_id = p_doctor_id
        and s.status in ('pending', 'confirmed')
        and s.patient_id <> d.user_id);
$$;
grant execute on function public.doctor_booking_count(uuid) to authenticated;

-- Abonné lui-même ou membre d'un cabinet abonné (ancien corps de doctor_has_pro).
create or replace function public.doctor_is_paid(p_doctor_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select
    coalesce((select d.plan = 'pro' from public.doctors d where d.id = p_doctor_id), false)
    or exists (
      select 1
      from public.clinic_members cm
      join public.clinics c on c.id = cm.clinic_id
      where cm.doctor_id = p_doctor_id and c.plan = 'cabinet'
    );
$$;
grant execute on function public.doctor_is_paid(uuid) to anon, authenticated;

-- Toutes les fonctionnalités : abonné OU quota de rendez-vous offerts pas encore atteint.
create or replace function public.doctor_has_pro(p_doctor_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.doctor_is_paid(p_doctor_id)
      or (
        exists (select 1 from public.doctors d where d.id = p_doctor_id)
        and public.doctor_booking_count(p_doctor_id) < public.free_booking_quota()
      );
$$;
grant execute on function public.doctor_has_pro(uuid) to anon, authenticated;

-- État affiché au praticien (son espace) : abonné ?, rendez-vous comptés, quota.
-- Réservé au praticien concerné (ou à l'admin) : un compteur n'a pas à être public.
create or replace function public.doctor_quota_state(p_doctor_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if not (
    is_admin()
    or exists (select 1 from public.doctors d where d.id = p_doctor_id and d.user_id = auth.uid())
  ) then
    raise exception 'Accès refusé';
  end if;
  return jsonb_build_object(
    'paid', public.doctor_is_paid(p_doctor_id),
    'used', public.doctor_booking_count(p_doctor_id),
    'quota', public.free_booking_quota()
  );
end;
$$;
grant execute on function public.doctor_quota_state(uuid) to authenticated;

-- Compteurs de tous les praticiens, pour l'administration.
create or replace function public.admin_booking_counts()
returns table (doctor_id uuid, used integer)
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if not is_admin() then
    raise exception 'Accès réservé aux administrateurs';
  end if;
  return query select d.id, public.doctor_booking_count(d.id) from public.doctors d;
end;
$$;
grant execute on function public.admin_booking_counts() to authenticated;

-- Messagerie : on ne peut plus écrire À un praticien sans accès, mais lui peut répondre.
drop policy if exists "messages: praticien abonné requis" on public.messages;
create policy "messages: praticien abonné requis" on public.messages
  as restrictive
  for insert
  with check (is_admin() or not public.is_free_plan_doctor_user(receiver_id));

notify pgrst, 'reload schema';
