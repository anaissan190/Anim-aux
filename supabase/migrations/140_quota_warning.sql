-- ============================================================
-- ANIMÉAUX — Avertissement « plus que 2 rendez-vous offerts » (18/11/2026)
-- ============================================================
-- À APPLIQUER APRÈS 139. Quand un praticien non abonné atteint le seuil où il ne lui reste
-- que 2 rendez-vous offerts (8 sur 10 par défaut), la fonction Edge send-quota-warning lui
-- envoie un email (Resend) et un SMS (OVH).
--
-- Un seul avertissement par praticien et par valeur de quota (table quota_warnings_sent) :
-- une annulation puis une nouvelle réservation ne le renvoient pas ; si l'administration
-- relève le quota, le praticien est prévenu à nouveau au nouveau seuil.
--
-- Même mécanisme que les migrations 120 (emails) et 099 (push) : pg_net + secret Vault
-- 'push_trigger_secret'. Sans ce secret, rien n'est envoyé ET rien n'est marqué comme envoyé :
-- l'avertissement partira à la première réservation suivante une fois le secret en place.
--
-- Retour arrière :
--   drop trigger trg_quota_warning_appointments on public.appointments;
--   drop trigger trg_quota_warning_stays on public.stays;
--   drop function public.notify_quota_warning();
--   drop table public.quota_warnings_sent;
-- ============================================================

create table if not exists public.quota_warnings_sent (
  doctor_id uuid not null references public.doctors(id) on delete cascade,
  quota integer not null,
  sent_at timestamptz not null default now(),
  primary key (doctor_id, quota)
);
-- Table réservée au serveur : aucune policy.
alter table public.quota_warnings_sent enable row level security;

create or replace function public.notify_quota_warning()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret text;
  v_quota integer;
  v_used integer;
  v_marked uuid;
begin
  -- Un abonné n'a pas de quota à surveiller (le plus fréquent : sortie rapide).
  if public.doctor_is_paid(NEW.doctor_id) then
    return NEW;
  end if;

  v_quota := public.free_booking_quota();
  v_used := public.doctor_booking_count(NEW.doctor_id);

  -- Seuil : il reste 1 ou 2 rendez-vous offerts (et le quota n'est pas déjà atteint).
  if v_quota <= 2 or v_used < v_quota - 2 or v_used >= v_quota then
    return NEW;
  end if;

  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_trigger_secret' limit 1;
  if v_secret is null then
    return NEW;
  end if;

  insert into public.quota_warnings_sent (doctor_id, quota) values (NEW.doctor_id, v_quota)
  on conflict do nothing
  returning doctor_id into v_marked;
  if v_marked is null then
    return NEW; -- déjà prévenu pour ce quota
  end if;

  perform net.http_post(
    url := 'https://agjuakrtqfddkfoocbof.supabase.co/functions/v1/send-quota-warning',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := jsonb_build_object('doctor_id', NEW.doctor_id, 'used', v_used, 'quota', v_quota)
  );
  return NEW;
exception when others then
  -- Ne jamais faire échouer une réservation à cause d'un avertissement.
  return NEW;
end;
$$;

drop trigger if exists trg_quota_warning_appointments on public.appointments;
create trigger trg_quota_warning_appointments
after insert on public.appointments
for each row execute function public.notify_quota_warning();

drop trigger if exists trg_quota_warning_stays on public.stays;
create trigger trg_quota_warning_stays
after insert on public.stays
for each row execute function public.notify_quota_warning();

notify pgrst, 'reload schema';
