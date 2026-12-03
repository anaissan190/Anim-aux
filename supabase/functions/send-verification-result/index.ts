// supabase/functions/send-verification-result/index.ts
// Appelée par le trigger notify_doctor_verification_result (migration 142) quand l'administration
// valide ou refuse le dossier d'un praticien : un email (Resend) l'en informe, avec le motif en cas
// de refus. Demandé par Anaïs le 01/12/2026. Avant, seule une notification dans l'application existait.
// Best-effort : ne doit jamais faire échouer la décision de l'administration (le trigger appelle
// cette fonction en fire-and-forget via pg_net).
//
// Chaque échec est journalisé (console.error) ET remonté dans la réponse (emailSent, error) : un
// « skipped » silencieux a déjà fait perdre une heure (12/10/2026).

import { createClient } from 'npm:@supabase/supabase-js@2'
import { verificationResultTexts } from '../_shared/verificationResult.ts'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
)

// Appel autorisé : secret dédié PUSH_TRIGGER_SECRET (le trigger SQL le lit dans Vault sous
// 'push_trigger_secret', migration 099/120) OU clé service_role. Voir send-quota-warning pour
// l'historique : la clé service_role du Vault n'a pas le même format que celle injectée dans les
// fonctions, d'où le secret dédié.
function isAuthorizedTrigger(req: Request, fnName: string): boolean {
  const received = (req.headers.get('Authorization') ?? '').trim()
  const accepted = [Deno.env.get('PUSH_TRIGGER_SECRET'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')]
    .filter((s): s is string => !!s && s.trim().length > 0)
    .map(s => `Bearer ${s.trim()}`)
  if (accepted.includes(received)) return true
  console.error(`${fnName}: Authorization refusée`, {
    receivedLength: received.length,
    acceptedLengths: accepted.map(a => a.length),
  })
  return false
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (!isAuthorizedTrigger(req, 'send-verification-result')) {
    return new Response('Unauthorized', { status: 401 })
  }

  let doctorId: string | undefined
  let approved: boolean | undefined
  let reason: string | null | undefined
  try {
    ({ doctor_id: doctorId, approved, reason } = await req.json())
  } catch {
    return new Response('Corps JSON invalide', { status: 400 })
  }
  if (!doctorId || typeof approved !== 'boolean') {
    return new Response('doctor_id et approved requis', { status: 400 })
  }

  const { data: doctor, error: doctorError } = await supabase
    .from('doctors').select('user_id').eq('id', doctorId).single()
  if (doctorError || !doctor) {
    console.error('send-verification-result: praticien introuvable', doctorId, doctorError)
    return new Response('Praticien introuvable', { status: 404 })
  }

  const [{ data: account }, { data: profile }] = await Promise.all([
    supabase.from('users').select('email').eq('id', doctor.user_id).maybeSingle(),
    supabase.from('profiles').select('first_name').eq('user_id', doctor.user_id).maybeSingle(),
  ])

  const resendKey = Deno.env.get('RESEND_API_KEY')
  if (!resendKey) {
    console.error('send-verification-result: RESEND_API_KEY manquant')
    return json({ ok: false, emailSent: false, error: 'RESEND_API_KEY manquant' })
  }
  if (!account?.email) {
    console.error('send-verification-result: pas d\'adresse email pour le praticien', doctorId)
    return json({ ok: false, emailSent: false, error: 'adresse email introuvable' })
  }

  const texts = verificationResultTexts({ firstName: profile?.first_name, approved, reason })

  try {
    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: Deno.env.get('EMAIL_FROM') ?? 'Banimak <onboarding@resend.dev>',
        to: account.email,
        subject: texts.subject,
        html: texts.html,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!resendRes.ok) {
      const detail = await resendRes.text()
      console.error('send-verification-result: Resend error', resendRes.status, detail)
      return json({ ok: false, emailSent: false, error: `Resend ${resendRes.status}` })
    }
    return json({ ok: true, emailSent: true })
  } catch (e) {
    console.error('send-verification-result: Resend request failed/timed out', e)
    return json({ ok: false, emailSent: false, error: 'Resend injoignable' })
  }
})
