-- ============================================================
-- BANIMAK — Email au praticien quand son dossier est validé ou refusé (02/12/2026)
-- ============================================================
-- À APPLIQUER APRÈS 141, ET APRÈS AVOIR DÉPLOYÉ la fonction Edge send-verification-result
-- (sinon l'appel part dans le vide : 404, aucun email, aucune erreur visible).
--
-- Jusqu'ici, l'administration validait ou refusait un dossier (RPC admin_review_doctor) et le
-- praticien n'en était informé que par une notification dans l'application. Un trigger sur
-- doctors.verification_status appelle maintenant la fonction Edge, qui envoie l'email (Resend)
-- avec, en cas de refus, le motif saisi par l'administration.
--
-- Pourquoi un trigger plutôt qu'un appel depuis l'écran admin : l'email part quel que soit le
-- chemin qui change le statut (écran admin, SQL, futur outil), et une seule fois par changement.
-- Il ne part que pour un passage à « verified » ou « rejected » (jamais pour « pending »).
--
-- Même mécanisme que les migrations 120 (emails), 099 (push) et 140 : pg_net + secret Vault
-- 'push_trigger_secret'. Sans ce secret, ou en cas d'erreur, rien n'est envoyé et la décision de
-- l'administration n'est JAMAIS bloquée.
--
-- Retour arrière :
--   drop trigger trg_notify_doctor_verification_result on public.doctors;
--   drop function public.notify_doctor_verification_result();
-- ============================================================

create or replace function public.notify_doctor_verification_result()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret text;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_trigger_secret' limit 1;
  if v_secret is null then
    return NEW;
  end if;

  perform net.http_post(
    url := 'https://agjuakrtqfddkfoocbof.supabase.co/functions/v1/send-verification-result',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := jsonb_build_object(
      'doctor_id', NEW.id,
      'approved', NEW.verification_status = 'verified',
      'reason', NEW.verification_rejected_reason
    ),
    timeout_milliseconds := 15000
  );
  return NEW;
exception when others then
  -- Ne jamais faire échouer la validation d'un dossier à cause d'un email.
  return NEW;
end;
$$;

drop trigger if exists trg_notify_doctor_verification_result on public.doctors;
create trigger trg_notify_doctor_verification_result
after update of verification_status on public.doctors
for each row
when (old.verification_status is distinct from new.verification_status
      and new.verification_status in ('verified', 'rejected'))
execute function public.notify_doctor_verification_result();

notify pgrst, 'reload schema';
