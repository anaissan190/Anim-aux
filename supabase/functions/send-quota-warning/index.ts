// supabase/functions/send-quota-warning/index.ts
// Appelée par le trigger notify_quota_warning (migration 140) quand un praticien non abonné
// n'a plus que 2 rendez-vous offerts : un email (Resend) et un SMS (OVH) le préviennent.
// Best-effort : ne doit jamais faire échouer la réservation (le trigger l'appelle en
// fire-and-forget via pg_net).

import { createClient } from 'npm:@supabase/supabase-js@2'
import { quotaWarningTexts } from '../_shared/quotaWarning.ts'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
)

// Normalise un numéro français saisi sous n'importe quelle forme courante
// vers le format E.164 attendu par l'API SMS OVH — même logique que
// send-reminders/index.ts et send-appointment-confirmation/index.ts.
function toE164(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null
  const digits = rawPhone.replace(/[\s.\-()]/g, '')
  if (digits.startsWith('+')) return digits
  if (digits.startsWith('0') && digits.length === 10) return `+33${digits.slice(1)}`
  if (digits.startsWith('33') && digits.length === 11) return `+${digits}`
  return null
}

async function sha1Hex(input: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input))
  return Array.from(new Uint8Array(bytes)).map(b => b.toString(16).padStart(2, '0')).join('')
}

async function sendOvhSms(message: string, receiver: string) {
  const appKey = Deno.env.get('OVH_APP_KEY')
  const appSecret = Deno.env.get('OVH_APP_SECRET')
  const consumerKey = Deno.env.get('OVH_CONSUMER_KEY')
  const serviceName = Deno.env.get('OVH_SMS_SERVICE_NAME')
  // Nom d'expéditeur alphanumérique validé par OVH ("MonAnimeaux", validé le
  // 19/09/2026 après plusieurs tentatives — voir mémoire du projet). Sans ce
  // champ, l'API OVH répondait "Sms sender does not exists. Please create
  // it first" malgré l'expéditeur bel et bien validé : elle retombe sur un
  // expéditeur par défaut jamais configuré si `sender` n'est pas fourni
  // explicitement dans le corps de chaque requête.
  const senderName = Deno.env.get('OVH_SMS_SENDER')
  // Repéré le 21/09/2026 : ce garde-fou renvoyait false sans la moindre
  // trace (aucun console.error), indiscernable d'un SMS parti avec succès
  // dans les logs — un secret manquant/mal nommé passait totalement
  // inaperçu. Le message liste explicitement lequel manque, plutôt qu'un
  // simple booléen à recouper manuellement avec les 5 variables.
  if (!appKey || !appSecret || !consumerKey || !serviceName || !senderName) {
    console.error('OVH SMS: secret(s) manquant(s)', {
      OVH_APP_KEY: !!appKey, OVH_APP_SECRET: !!appSecret, OVH_CONSUMER_KEY: !!consumerKey,
      OVH_SMS_SERVICE_NAME: !!serviceName, OVH_SMS_SENDER: !!senderName,
    })
    return false
  }

  const url = `https://eu.api.ovh.com/1.0/sms/${serviceName}/jobs`
  const body = JSON.stringify({ message, receivers: [receiver], sender: senderName })

  // Délai de 10s + try/catch (même garde-fou que send-reminders/index.ts,
  // appliqué ici après coup le 08/09/2026) : sans ça, un OVH lent ou en
  // panne fait planter toute l'invocation (fetch qui ne répond jamais /
  // AbortError non intercepté), alors que cette fonction doit rester
  // best-effort — l'annulation elle-même ne doit jamais en dépendre.
  try {
    const timeRes = await fetch('https://eu.api.ovh.com/1.0/auth/time', { signal: AbortSignal.timeout(10_000) })
    const timestamp = await timeRes.text()

    const signature = '$1$' + await sha1Hex(`${appSecret}+${consumerKey}+POST+${url}+${body}+${timestamp}`)

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Ovh-Application': appKey,
        'X-Ovh-Consumer': consumerKey,
        'X-Ovh-Timestamp': timestamp,
        'X-Ovh-Signature': signature,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) {
      console.error('OVH SMS error', await res.text())
    }
    return res.ok
  } catch (e) {
    console.error('OVH SMS request failed/timed out', e)
    return false
  }
}

// Appel autorisé : secret dédié PUSH_TRIGGER_SECRET (même secret que send-push,
// migration 099 — le trigger SQL le lit dans Vault sous 'push_trigger_secret')
// OU clé service_role. Le secret dédié est indispensable : depuis la bascule de
// Supabase vers ses nouvelles clés (sb_secret_...), la copie JWT de 219
// caractères stockée dans Vault ne correspond plus à la valeur injectée dans les
// fonctions (41 caractères), si bien que les emails/SMS déclenchés par trigger
// étaient rejetés en 401 sans aucune erreur visible (audit du 05/10/2026 ;
// même cause que le push avant son correctif du 22/09).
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

Deno.serve(async (req) => {
  if (!isAuthorizedTrigger(req, 'send-quota-warning')) {
    return new Response('Unauthorized', { status: 401 })
  }

  let doctorId: string | undefined
  let used: number | undefined
  let quota: number | undefined
  try {
    ({ doctor_id: doctorId, used, quota } = await req.json())
  } catch {
    return new Response('Corps JSON invalide', { status: 400 })
  }
  if (!doctorId || !Number.isInteger(used) || !Number.isInteger(quota)) {
    return new Response('doctor_id, used et quota requis', { status: 400 })
  }

  const { data: doctor, error: doctorError } = await supabase
    .from('doctors').select('user_id').eq('id', doctorId).single()
  if (doctorError || !doctor) return new Response('Praticien introuvable', { status: 404 })

  const [{ data: account }, { data: profile }, { data: card }] = await Promise.all([
    supabase.from('users').select('email').eq('id', doctor.user_id).maybeSingle(),
    supabase.from('profiles').select('first_name, phone').eq('user_id', doctor.user_id).maybeSingle(),
    supabase.from('billing_cards').select('user_id').eq('user_id', doctor.user_id).maybeSingle(),
  ])

  // Carte déjà enregistrée (migration 141) ? Le message change : « un clic suffira » ou « enregistrez-la ».
  const texts = quotaWarningTexts({ firstName: profile?.first_name, used: used!, quota: quota!, hasCard: !!card })

  const resendKey = Deno.env.get('RESEND_API_KEY')
  // Même piège que le secret SMS OVH manquant (21/09/2026) : sans ce log, une clé Resend
  // absente échoue exactement comme « pas d'email », indiscernable dans les logs.
  if (!resendKey) console.error('send-quota-warning: RESEND_API_KEY manquant')
  let emailSent = false
  if (resendKey && account?.email) {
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
      emailSent = resendRes.ok
      if (!resendRes.ok) console.error('Resend error', await resendRes.text())
    } catch (e) {
      console.error('Resend request failed/timed out', e)
    }
  }

  let smsSent = false
  const phone = toE164(profile?.phone)
  if (phone) smsSent = await sendOvhSms(texts.sms, phone)
  else console.error('send-quota-warning: pas de numéro de téléphone exploitable pour le praticien', doctorId)

  return new Response(JSON.stringify({ ok: true, emailSent, smsSent }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
