// supabase/functions/send-appointment-reschedule/index.ts
// Appelée par le trigger notify_email_sms_on_appointment_rescheduled
// (migration 077) à chaque notification de type 'appointment_rescheduled' —
// un praticien vient de reporter un RDV confirmé à un nouveau créneau
// (notification in-app déjà gérée par la migration 077, premier trigger).
// Complément email (Resend) + SMS (OVH), même mécanisme que
// send-appointment-cancellation. Best-effort : ne doit jamais faire
// échouer la notification elle-même (déjà garanti côté trigger, en
// fire-and-forget via pg_net).

import { createClient } from 'npm:@supabase/supabase-js@2'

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

// Prénom/nom sont des champs libres saisis à l'inscription (patient ET
// praticien), jamais validés contre l'injection de balises — échappés
// avant interpolation dans l'email HTML, même raison que dans
// send-appointment-confirmation/index.ts.
function escapeHtml(input: string) {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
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
  // best-effort — le report lui-même ne doit jamais en dépendre.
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
  // N'accepte que l'appel du trigger SQL (migration 077), qui envoie déjà
  // Authorization: Bearer <service_role_key>. Sans cette vérification,
  // n'importe qui muni de la clé anon publique pouvait appeler cette
  // fonction pour un notification_id qu'il peut lire, et déclencher
  // email/SMS à volonté.
  if (!isAuthorizedTrigger(req, 'send-appointment-reschedule')) {
    return new Response('Unauthorized', { status: 401 })
  }

  let notificationId: string | undefined
  try {
    ({ notification_id: notificationId } = await req.json())
  } catch {
    return new Response('Corps JSON invalide', { status: 400 })
  }
  if (!notificationId) return new Response('notification_id manquant', { status: 400 })

  // La notification a un destinataire (user_id) qui n'est pas toujours le
  // patient : quand c'est le PRATICIEN qui reporte (migration 077), la
  // notification est pour le patient ; quand c'est le PATIENT qui reporte
  // lui-même (migration 083/085), elle est pour le praticien. Les deux
  // triggers réutilisent le même type 'appointment_rescheduled' et donc le
  // même appel à cette fonction — sans distinguer le destinataire réel, le
  // code envoyait auparavant systématiquement l'email/SMS au patient en
  // affirmant "le praticien a reporté", même quand c'était faux (et le
  // praticien, pourtant le vrai destinataire dans ce cas, ne recevait
  // jamais rien).
  const { data: notification, error: notifError } = await supabase
    .from('notifications')
    .select('related_id, user_id')
    .eq('id', notificationId)
    .single()
  if (notifError || !notification?.related_id) {
    return new Response('Notification introuvable', { status: 404 })
  }

  const { data: appt, error: apptError } = await supabase
    .from('appointments')
    .select(`
      id, start_at, patient_id,
      patient:users!patient_id(email, profiles(first_name, phone)),
      doctors!inner(user_id, specialties, profiles!doctors_user_id_profiles_fkey(first_name, last_name, phone))
    `)
    .eq('id', notification.related_id)
    .single()
  if (apptError || !appt) {
    return new Response('RDV introuvable', { status: 404 })
  }

  const patientProfile = (appt.patient as any)?.profiles
  const patientEmail = (appt.patient as any)?.email
  const doctorRow = (appt.doctors as any)
  const doctorProfile = doctorRow?.profiles
  // "Dr" réservé aux vétérinaires (voir practitionerTypes.ts côté front,
  // dupliqué ici comme le reste de ce fichier n'important pas src/).
  const isVeterinarian = (doctorRow?.specialties ?? []).includes('Vétérinaire')
  const doctorName = doctorProfile ? (isVeterinarian ? `Dr ${doctorProfile.first_name} ${doctorProfile.last_name}` : `${doctorProfile.first_name} ${doctorProfile.last_name}`) : 'Votre praticien'
  const doctorNameHtml = doctorProfile
    ? (isVeterinarian ? `Dr ${escapeHtml(doctorProfile.first_name)} ${escapeHtml(doctorProfile.last_name)}` : `${escapeHtml(doctorProfile.first_name)} ${escapeHtml(doctorProfile.last_name)}`)
    : 'Votre praticien'

  const dateStr = new Date(appt.start_at).toLocaleString('fr-FR', {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: 'Europe/Paris',
  })
  const shortDate = new Date(appt.start_at).toLocaleString('fr-FR', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris',
  })

  const resendKey = Deno.env.get('RESEND_API_KEY')
  // Même piège que le secret SMS OVH manquant (21/09/2026) : sans ce log,
  // une clé Resend absente/révoquée échoue exactement comme "pas d'email
  // destinataire", indiscernable dans les logs — que le destinataire soit
  // le patient ou le praticien (les deux blocs plus bas partagent ce secret).
  if (!resendKey) console.error('send-appointment-reschedule: RESEND_API_KEY manquant')
  const recipientIsDoctor = notification.user_id !== appt.patient_id
  let emailSent = false
  let smsSent = false

  if (recipientIsDoctor) {
    // Le patient a reporté lui-même : le praticien est le vrai destinataire.
    const { data: doctorUser } = await supabase
      .from('users')
      .select('email')
      .eq('id', doctorRow.user_id)
      .single()
    const doctorEmail = doctorUser?.email
    const patientName = patientProfile?.first_name ? patientProfile.first_name : 'Un patient'

    if (resendKey && doctorEmail) {
      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #0f1f17;">
          <div style="text-align: center; margin-bottom: 16px;">
            <img src="https://agjuakrtqfddkfoocbof.supabase.co/storage/v1/object/public/email-assets/banimak_logo_fond_clair.png" width="160" alt="Banimak" style="display: inline-block; height: auto;" />
          </div>
          <h2 style="color: #14281f;">Rendez-vous reprogrammé par le patient</h2>
          <p>Bonjour ${doctorProfile ? escapeHtml(doctorProfile.first_name) : ''},</p>
          <p>${escapeHtml(patientName)} a déplacé son rendez-vous. Nouvelle date :</p>
          <p style="font-size: 16px; font-weight: 600; margin: 16px 0;">${dateStr}</p>
          <p style="margin-top: 20px;">
            <a href="https://banimak.fr/dashboard/doctor" style="background: #14281f; color: #fff; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 500;">
              Voir mon agenda
            </a>
          </p>
          <p style="color: #566a5c; font-size: 13px; margin-top: 24px;">Banimak — Votre animal, notre priorité.</p>
        </div>
      `
      // Timeout + try/catch (même garde-fou que sendOvhSms) appliqué ici
      // après coup le 08/09/2026.
      try {
        const resendRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: Deno.env.get('EMAIL_FROM') ?? 'Banimak <onboarding@resend.dev>',
            to: doctorEmail,
            subject: 'Un patient a reprogrammé son rendez-vous',
            html,
          }),
          signal: AbortSignal.timeout(10_000),
        })
        emailSent = resendRes.ok
        if (!resendRes.ok) {
          console.error('Resend error', await resendRes.text())
        }
      } catch (e) {
        console.error('Resend request failed/timed out', e)
      }
    }

    const doctorPhone = toE164(doctorProfile?.phone)
    if (doctorPhone) {
      smsSent = await sendOvhSms(
        `Banimak: ${patientName} a deplace son RDV au ${shortDate}.`,
        doctorPhone
      )
    }
  } else {
    // Le praticien a reporté : le patient est le destinataire (comportement d'origine).
    if (resendKey && patientEmail) {
      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #0f1f17;">
          <div style="text-align: center; margin-bottom: 16px;">
            <img src="https://agjuakrtqfddkfoocbof.supabase.co/storage/v1/object/public/email-assets/banimak_logo_fond_clair.png" width="160" alt="Banimak" style="display: inline-block; height: auto;" />
          </div>
          <h2 style="color: #14281f;">Votre RDV a été déplacé</h2>
          <p>Bonjour ${escapeHtml(patientProfile?.first_name ?? '')},</p>
          <p>${doctorNameHtml} a dû déplacer votre rendez-vous. Nouvelle date :</p>
          <p style="font-size: 16px; font-weight: 600; margin: 16px 0;">${dateStr}</p>
          <p style="margin-top: 20px;">
            <a href="https://banimak.fr/rendez-vous" style="background: #14281f; color: #fff; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 500;">
              Voir mes rendez-vous
            </a>
          </p>
          <p>Si ce nouvel horaire ne vous convient pas, vous pouvez annuler et reprendre un rendez-vous à tout moment.</p>
          <p>Prenez soin de vous et de votre compagnon d'ici là 🐾</p>
          <p style="color: #566a5c; font-size: 13px; margin-top: 24px;">Banimak — Votre animal, notre priorité.</p>
        </div>
      `
      // Timeout + try/catch (même garde-fou que sendOvhSms) appliqué ici
      // après coup le 08/09/2026.
      try {
        const resendRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: Deno.env.get('EMAIL_FROM') ?? 'Banimak <onboarding@resend.dev>',
            to: patientEmail,
            subject: 'Votre RDV a été déplacé',
            html,
          }),
          signal: AbortSignal.timeout(10_000),
        })
        emailSent = resendRes.ok
        if (!resendRes.ok) {
          console.error('Resend error', await resendRes.text())
        }
      } catch (e) {
        console.error('Resend request failed/timed out', e)
      }
    }

    const patientPhone = toE164(patientProfile?.phone)
    if (patientPhone) {
      smsSent = await sendOvhSms(
        `Banimak: RDV avec ${doctorName} reporte au ${shortDate}.`,
        patientPhone
      )
    }
  }

  return new Response(JSON.stringify({ ok: true, emailSent, smsSent }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
