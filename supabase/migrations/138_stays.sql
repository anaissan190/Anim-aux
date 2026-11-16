-- ============================================================
-- ANIMÉAUX — Séjours « de date à date » (crèches, pensions, garde) (16/11/2026)
-- ============================================================
-- Tout praticien, quel que soit son métier, choisit pour CHAQUE tarif s'il est facturé :
--   'prestation' (comportement actuel : rendez-vous à heure fixe),
--   'jour'       (un ou plusieurs jours, du jour d'arrivée au jour de départ inclus),
--   'nuit'       (du jour d'arrivée au jour de départ : on compte les nuits).
-- Un tarif à la journée ou à la nuit se réserve par un SÉJOUR (table stays), pas par un
-- rendez-vous : les rendez-vous, l'agenda et les avis ne changent pas.
--
--   * clinic_services.billing_unit : unité du tarif (les tarifs existants restent « prestation »).
--   * doctor_stay_settings : capacité d'accueil (animaux par jour/nuit) et plages d'arrivée/départ.
--   * stays : une demande de séjour. Validée par le praticien (pending -> confirmed | refused) ;
--     le prix est figé à la demande. Personne n'écrit directement : seules les fonctions
--     ci-dessous (SECURITY DEFINER) créent et font évoluer un séjour.
--   * request_stay / respond_stay / cancel_stay : demande, réponse du praticien, annulation.
--     La capacité est vérifiée à la demande ET à la validation, sous verrou par praticien, pour
--     qu'aucun jour ne dépasse la capacité même si deux demandes arrivent en même temps.
--   * stay_occupancy : nombre d'animaux accueillis (séjours confirmés) par jour, pour le calendrier.
-- Les notifications réutilisent les types existants (appointment_booked / _confirmed / _cancelled).
-- Un séjour ne s'ouvre qu'aux praticiens qui ont les fonctions d'abonnement (doctor_has_pro),
-- comme la réservation de rendez-vous.
--
-- Retour arrière : drop table public.stays, public.doctor_stay_settings cascade ;
-- drop function public.add_clinic_service(uuid, text, numeric, text, text), public.request_stay(uuid, uuid, uuid[], date, date, text),
--   public.respond_stay(uuid, boolean, text), public.cancel_stay(uuid),
--   public.stay_occupancy(uuid, date, date), public.get_stay_offers(uuid), public.stay_covers(text, date, date, date) ;
-- alter table public.clinic_services drop column billing_unit ;
-- ============================================================

alter table public.clinic_services
  add column if not exists billing_unit text not null default 'prestation'
  check (billing_unit in ('prestation', 'jour', 'nuit'));

create table if not exists public.doctor_stay_settings (
  doctor_id uuid primary key references public.doctors(id) on delete cascade,
  capacity integer not null default 1 check (capacity between 1 and 500),
  arrival_from time not null default '08:00',
  arrival_to time not null default '10:00',
  departure_from time not null default '17:00',
  departure_to time not null default '19:00',
  updated_at timestamptz not null default now()
);
alter table public.doctor_stay_settings enable row level security;

-- Capacité et horaires ne sont pas sensibles : le propriétaire en a besoin pour réserver.
drop policy if exists "doctor_stay_settings: lecture" on public.doctor_stay_settings;
create policy "doctor_stay_settings: lecture" on public.doctor_stay_settings for select using (true);

drop policy if exists "doctor_stay_settings: le praticien crée les siens" on public.doctor_stay_settings;
create policy "doctor_stay_settings: le praticien crée les siens" on public.doctor_stay_settings for insert
  with check (exists (select 1 from public.doctors d where d.id = doctor_id and d.user_id = auth.uid()));

drop policy if exists "doctor_stay_settings: le praticien modifie les siens" on public.doctor_stay_settings;
create policy "doctor_stay_settings: le praticien modifie les siens" on public.doctor_stay_settings for update
  using (exists (select 1 from public.doctors d where d.id = doctor_id and d.user_id = auth.uid()))
  with check (exists (select 1 from public.doctors d where d.id = doctor_id and d.user_id = auth.uid()));

create table if not exists public.stays (
  id uuid primary key default uuid_generate_v4(),
  doctor_id uuid not null references public.doctors(id) on delete cascade,
  patient_id uuid not null references public.users(id) on delete cascade,
  service_id uuid references public.clinic_services(id) on delete set null,
  service_name text not null,
  unit text not null check (unit in ('jour', 'nuit')),
  start_date date not null,
  end_date date not null,
  units integer not null check (units >= 1),
  animal_ids uuid[] not null,
  animal_names text[] not null default '{}',
  unit_price numeric,
  total_price numeric,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'refused', 'cancelled')),
  message text,
  response_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((unit = 'nuit' and end_date > start_date) or (unit = 'jour' and end_date >= start_date)),
  check (cardinality(animal_ids) between 1 and 10)
);
create index if not exists idx_stays_doctor_dates on public.stays(doctor_id, start_date, end_date);
create index if not exists idx_stays_patient on public.stays(patient_id);
alter table public.stays enable row level security;

drop policy if exists "stays: le propriétaire et le praticien lisent" on public.stays;
create policy "stays: le propriétaire et le praticien lisent" on public.stays for select using (
  patient_id = auth.uid()
  or exists (select 1 from public.doctors d where d.id = stays.doctor_id and d.user_id = auth.uid())
  or is_admin()
);
-- Aucune policy d'écriture : request_stay / respond_stay / cancel_stay uniquement.

-- Le séjour occupe-t-il ce jour ? Nuit : du jour d'arrivée à la veille du départ. Jour : arrivée et départ inclus.
create or replace function public.stay_covers(p_unit text, p_start date, p_end date, p_day date)
returns boolean
language sql
immutable
as $$
  select case when p_unit = 'nuit' then p_day >= p_start and p_day < p_end
              else p_day >= p_start and p_day <= p_end end;
$$;

-- Animaux accueillis par jour (séjours confirmés), pour le calendrier d'occupation.
create or replace function public.stay_occupancy(p_doctor_id uuid, p_from date, p_to date)
returns table (day date, occupied integer)
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if auth.uid() is null then
    raise exception 'Connexion requise';
  end if;
  if p_to < p_from or p_to - p_from > 400 then
    raise exception 'Période invalide';
  end if;
  return query
    select g.d::date,
           coalesce((
             select sum(cardinality(s.animal_ids))::integer
             from public.stays s
             where s.doctor_id = p_doctor_id and s.status = 'confirmed'
               and public.stay_covers(s.unit, s.start_date, s.end_date, g.d::date)
           ), 0)
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as g(d)
    order by 1;
end;
$$;
grant execute on function public.stay_occupancy(uuid, date, date) to authenticated;

-- Premier jour de la période où ajouter p_animals animaux dépasserait la capacité (null = tout passe).
-- p_exclude : séjour à ne pas compter (celui qu'on valide).
create or replace function public.stay_first_full_day(
  p_doctor_id uuid, p_unit text, p_start date, p_end date, p_animals integer, p_capacity integer, p_exclude uuid
)
returns date
language sql
security definer
set search_path = public
stable
as $$
  select g.d::date
  from generate_series(
    p_start::timestamp,
    (case when p_unit = 'nuit' then p_end - 1 else p_end end)::timestamp,
    interval '1 day'
  ) as g(d)
  where coalesce((
    select sum(cardinality(s.animal_ids))
    from public.stays s
    where s.doctor_id = p_doctor_id and s.status = 'confirmed'
      and (p_exclude is null or s.id <> p_exclude)
      and public.stay_covers(s.unit, s.start_date, s.end_date, g.d::date)
  ), 0) + p_animals > p_capacity
  order by g.d
  limit 1;
$$;

create or replace function public.request_stay(
  p_doctor_id uuid, p_service_id uuid, p_animal_ids uuid[], p_start date, p_end date, p_message text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_service public.clinic_services%rowtype;
  v_doctor public.doctors%rowtype;
  v_capacity integer;
  v_animals uuid[];
  v_names text[];
  v_units integer;
  v_full date;
  v_total numeric;
  v_id uuid;
  v_patient_name text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;

  select * into v_doctor from public.doctors where id = p_doctor_id;
  if not found or v_doctor.verification_status <> 'verified' or v_doctor.is_listed is not true then
    raise exception 'Praticien introuvable';
  end if;
  if v_doctor.user_id = v_uid then raise exception 'Vous ne pouvez pas réserver chez vous-même'; end if;
  if not public.doctor_has_pro(p_doctor_id) then
    raise exception 'Ce praticien ne prend pas de réservation en ligne';
  end if;

  select * into v_service from public.clinic_services where id = p_service_id and doctor_id = p_doctor_id;
  if not found or v_service.billing_unit not in ('jour', 'nuit') then
    raise exception 'Ce tarif ne se réserve pas par séjour';
  end if;

  if p_start is null or p_end is null or p_start < (now() at time zone 'Europe/Paris')::date then
    raise exception 'Dates invalides';
  end if;
  if v_service.billing_unit = 'nuit' and p_end <= p_start then raise exception 'Le départ doit être après l''arrivée'; end if;
  if v_service.billing_unit = 'jour' and p_end < p_start then raise exception 'Le départ ne peut pas précéder l''arrivée'; end if;
  v_units := case when v_service.billing_unit = 'nuit' then p_end - p_start else p_end - p_start + 1 end;
  if v_units > 60 then raise exception 'Un séjour est limité à 60 jours ou nuits'; end if;

  select array_agg(distinct a) into v_animals from unnest(coalesce(p_animal_ids, '{}'::uuid[])) as a;
  if v_animals is null or cardinality(v_animals) not between 1 and 10 then
    raise exception 'Choisissez entre 1 et 10 animaux';
  end if;
  select array_agg(an.name order by an.name) into v_names
  from public.animals an where an.id = any(v_animals) and an.owner_id = v_uid;
  if v_names is null or cardinality(v_names) <> cardinality(v_animals) then
    raise exception 'Animal introuvable';
  end if;

  select capacity into v_capacity from public.doctor_stay_settings where doctor_id = p_doctor_id;
  if v_capacity is null then raise exception 'Ce praticien n''a pas encore défini sa capacité d''accueil'; end if;

  perform pg_advisory_xact_lock(hashtext('stay:' || p_doctor_id::text));
  v_full := public.stay_first_full_day(p_doctor_id, v_service.billing_unit, p_start, p_end, cardinality(v_animals), v_capacity, null);
  if v_full is not null then
    raise exception 'Plus assez de places le %', to_char(v_full, 'DD/MM/YYYY');
  end if;

  v_total := case when v_service.price is null then null else v_service.price * v_units * cardinality(v_animals) end;

  insert into public.stays (
    doctor_id, patient_id, service_id, service_name, unit, start_date, end_date, units,
    animal_ids, animal_names, unit_price, total_price, message
  ) values (
    p_doctor_id, v_uid, v_service.id, v_service.name, v_service.billing_unit, p_start, p_end, v_units,
    v_animals, v_names, v_service.price, v_total, nullif(left(trim(coalesce(p_message, '')), 1000), '')
  ) returning id into v_id;

  select coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), 'Un client')
    into v_patient_name from public.profiles p where p.user_id = v_uid;
  insert into public.notifications (user_id, type, title, body, related_id)
  values (
    v_doctor.user_id, 'appointment_booked', 'Nouvelle demande de séjour',
    coalesce(v_patient_name, 'Un client') || ' demande un séjour du ' || to_char(p_start, 'DD/MM/YYYY')
      || ' au ' || to_char(p_end, 'DD/MM/YYYY') || ' (' || array_to_string(v_names, ', ') || ').',
    v_id
  );

  return v_id;
end;
$$;
grant execute on function public.request_stay(uuid, uuid, uuid[], date, date, text) to authenticated;

-- Réponse du praticien : accepter (pending -> confirmed) ou refuser / annuler (pending -> refused,
-- confirmed -> cancelled).
create or replace function public.respond_stay(p_stay_id uuid, p_accept boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stay public.stays%rowtype;
  v_capacity integer;
  v_full date;
  v_reason text := nullif(left(trim(coalesce(p_reason, '')), 500), '');
begin
  select * into v_stay from public.stays where id = p_stay_id;
  if not found or not exists (select 1 from public.doctors d where d.id = v_stay.doctor_id and d.user_id = auth.uid()) then
    raise exception 'Séjour introuvable';
  end if;

  perform pg_advisory_xact_lock(hashtext('stay:' || v_stay.doctor_id::text));
  -- Relecture sous verrou : un autre onglet a pu répondre entre-temps.
  select * into v_stay from public.stays where id = p_stay_id;

  if p_accept then
    if v_stay.status <> 'pending' then raise exception 'Cette demande a déjà reçu une réponse'; end if;
    select capacity into v_capacity from public.doctor_stay_settings where doctor_id = v_stay.doctor_id;
    if v_capacity is null then raise exception 'Définissez d''abord votre capacité d''accueil'; end if;
    v_full := public.stay_first_full_day(v_stay.doctor_id, v_stay.unit, v_stay.start_date, v_stay.end_date,
                                         cardinality(v_stay.animal_ids), v_capacity, v_stay.id);
    if v_full is not null then
      raise exception 'Plus assez de places le %', to_char(v_full, 'DD/MM/YYYY');
    end if;
    update public.stays set status = 'confirmed', response_reason = v_reason, updated_at = now() where id = v_stay.id;
    insert into public.notifications (user_id, type, title, body, related_id)
    values (v_stay.patient_id, 'appointment_confirmed', 'Séjour confirmé',
            'Votre séjour du ' || to_char(v_stay.start_date, 'DD/MM/YYYY') || ' au ' || to_char(v_stay.end_date, 'DD/MM/YYYY')
              || ' est confirmé.', v_stay.id);
  else
    if v_stay.status not in ('pending', 'confirmed') then raise exception 'Ce séjour est déjà terminé'; end if;
    update public.stays
      set status = case when v_stay.status = 'pending' then 'refused' else 'cancelled' end,
          response_reason = v_reason, updated_at = now()
      where id = v_stay.id;
    insert into public.notifications (user_id, type, title, body, related_id)
    values (v_stay.patient_id, 'appointment_cancelled',
            case when v_stay.status = 'pending' then 'Séjour refusé' else 'Séjour annulé' end,
            'Votre séjour du ' || to_char(v_stay.start_date, 'DD/MM/YYYY') || ' au ' || to_char(v_stay.end_date, 'DD/MM/YYYY')
              || case when v_stay.status = 'pending' then ' n''a pas pu être accepté.' else ' est annulé par le praticien.' end
              || coalesce(' Motif : ' || v_reason, ''), v_stay.id);
  end if;
end;
$$;
grant execute on function public.respond_stay(uuid, boolean, text) to authenticated;

create or replace function public.cancel_stay(p_stay_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stay public.stays%rowtype;
  v_doctor_user uuid;
begin
  select * into v_stay from public.stays where id = p_stay_id and patient_id = auth.uid();
  if not found then raise exception 'Séjour introuvable'; end if;
  if v_stay.status not in ('pending', 'confirmed') then raise exception 'Ce séjour ne peut plus être annulé'; end if;
  if v_stay.start_date <= (now() at time zone 'Europe/Paris')::date and v_stay.status = 'confirmed' then
    raise exception 'Ce séjour a déjà commencé : contactez le praticien';
  end if;

  update public.stays set status = 'cancelled', updated_at = now() where id = v_stay.id;

  select user_id into v_doctor_user from public.doctors where id = v_stay.doctor_id;
  if v_doctor_user is not null then
    insert into public.notifications (user_id, type, title, body, related_id)
    values (v_doctor_user, 'appointment_cancelled', 'Séjour annulé',
            'Le séjour du ' || to_char(v_stay.start_date, 'DD/MM/YYYY') || ' au ' || to_char(v_stay.end_date, 'DD/MM/YYYY')
              || ' (' || array_to_string(v_stay.animal_names, ', ') || ') a été annulé par le client.', v_stay.id);
  end if;
end;
$$;
grant execute on function public.cancel_stay(uuid) to authenticated;

-- Tarif de cabinet avec son unité (la version à 4 paramètres, migration 024, reste pour les anciens appels).
create or replace function public.add_clinic_service(
  p_clinic_id uuid, p_name text, p_price numeric, p_duration text, p_billing_unit text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doctor_id uuid;
begin
  if p_billing_unit not in ('prestation', 'jour', 'nuit') then
    raise exception 'Unité de tarif inconnue';
  end if;

  select id into v_doctor_id from doctors where user_id = auth.uid();
  if v_doctor_id is null then
    raise exception 'Praticien introuvable';
  end if;

  if not exists (
    select 1 from clinic_members
    where clinic_id = p_clinic_id and doctor_id = v_doctor_id
  ) then
    raise exception 'Vous n''êtes pas membre de ce cabinet';
  end if;

  insert into clinic_services (clinic_id, doctor_id, name, price, duration, billing_unit)
  values (p_clinic_id, v_doctor_id, p_name, p_price, p_duration, p_billing_unit);
end;
$$;
grant execute on function public.add_clinic_service(uuid, text, numeric, text, text) to authenticated;

-- Tarifs réservables par séjour d'un praticien, lisibles par les clients (les tarifs ne sont pas
-- publics par ailleurs : cette fonction n'expose que les tarifs au jour ou à la nuit d'un praticien
-- vérifié, visible, qui a réglé sa capacité et dispose des fonctions d'abonnement).
create or replace function public.get_stay_offers(p_doctor_id uuid)
returns table (id uuid, name text, price numeric, billing_unit text, duration text)
language sql
security definer
stable
set search_path = public
as $$
  select s.id, s.name, s.price, s.billing_unit, s.duration
  from public.clinic_services s
  join public.doctors d on d.id = s.doctor_id
  where s.doctor_id = p_doctor_id
    and s.billing_unit in ('jour', 'nuit')
    and d.verification_status = 'verified'
    and d.is_listed is true
    and public.doctor_has_pro(d.id)
    and exists (select 1 from public.doctor_stay_settings t where t.doctor_id = d.id)
  order by s.billing_unit, s.name;
$$;
grant execute on function public.get_stay_offers(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
