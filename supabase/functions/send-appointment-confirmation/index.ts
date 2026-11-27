// supabase/functions/send-appointment-confirmation/index.ts
// Appelée par le client juste après la création d'un RDV (voir
// useCreateAppointment dans src/hooks/useData.ts). Envoie un email de
// confirmation au patient via Resend, un SMS via l'API OVH (mêmes secrets
// que send-reminders, partagés au niveau du projet), et crée en parallèle
// la notification in-app correspondante (type 'appointment_confirmed',
// déjà dans le schéma mais jamais utilisée jusqu'ici — voir 001_schema.sql).
//
// Best-effort : si l'email ou le SMS échoue (clé absente, domaine pas
// vérifié...), le RDV reste confirmé quand même — voir le try/catch côté
// client.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const supabaseAdmin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
)

// appt.reason est un texte libre saisi par le patient à la réservation,
// interpolé tel quel dans l'email de confirmation — sans échappement, un
// motif contenant du HTML/JS s'exécutait dans l'email officiel du patient
// (auto-ciblé puisqu'envoyé à sa propre adresse, mais un vecteur réel si le
// motif est copié/transféré ou affiché ailleurs).
function escapeHtml(input: string) {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// Appelée depuis le navigateur (useCreateAppointment) : le preflight CORS
// (OPTIONS) doit recevoir une réponse explicite avec ces headers, sinon le
// fetch échoue avant même d'atteindre la logique ci-dessous — même
// principe que invite-clinic-secretary/index.ts. Sans ça, le RDV reste
// bien créé (l'appel est côté client, en best-effort) mais aucun
// email/SMS/notification n'est jamais envoyé, silencieusement.
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// Normalise un numéro français saisi sous n'importe quelle forme courante
// vers le format E.164 attendu par l'API SMS OVH — même logique que
// send-reminders/index.ts.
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
  // send-appointment-cancellation/index.ts et send-appointment-reschedule/
  // index.ts, appliqué le 08/09/2026 partout SAUF ici — repéré lors de
  // l'audit du 20/09/2026 après le correctif du champ `sender`) : sans ça,
  // un OVH lent ou en panne fait planter toute l'invocation, plus grave
  // ici que dans les 3 autres fonctions puisque celle-ci est appelée en
  // synchrone juste après la réservation (useCreateAppointment) — un appel
  // qui traîne bloquerait la confirmation visible par le patient.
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    // Vérifie que l'appelant est bien authentifié, et qu'il s'agit du
    // patient concerné par le RDV (pas n'importe quel utilisateur connecté).
    const jwt = (req.headers.get('Authorization') ?? '').replace('Bearer ', '')
    const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(jwt)
    if (authErr || !user) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders })
    }

    const { appointmentId } = await req.json()
    if (!appointmentId) {
      return new Response('appointmentId manquant', { status: 400, headers: corsHeaders })
    }

    const { data: appt, error } = await supabaseAdmin
      .from('appointments')
      .select(`
        id, start_at, reason, patient_id,
        patient:users!patient_id(email, profiles(first_name, last_name, phone)),
        doctors!inner(consultation_price, specialties, profiles!doctors_user_id_profiles_fkey(first_name, last_name))
      `)
      .eq('id', appointmentId)
      .single()

    if (error || !appt) {
      return new Response('RDV introuvable', { status: 404, headers: corsHeaders })
    }
    if (appt.patient_id !== user.id) {
      return new Response('Interdit', { status: 403, headers: corsHeaders })
    }

    const patientProfile = (appt.patient as any)?.profiles
    const patientEmail = (appt.patient as any)?.email
    const doctorProfile = (appt.doctors as any)?.profiles
    const doctorSpecialties = (appt.doctors as any)?.specialties ?? []
    const doctorSpecialty = doctorSpecialties.join(', ')
    // "Dr" est un titre réservé aux vétérinaires (seul métier de la liste
    // practitionerTypes.ts habilité à le porter) — un comportementaliste,
    // un toiletteur ou un éducateur canin n'est jamais un docteur. Dupliqué
    // ici comme les autres petites fonctions de ce fichier (toE164,
    // escapeHtml) : les Edge Functions Deno n'importent pas src/. Un
    // praticien peut cumuler plusieurs métiers depuis le 23/09/2026.
    const isVeterinarian = doctorSpecialties.includes('Vétérinaire')
    const doctorName = doctorProfile ? (isVeterinarian ? `Dr ${doctorProfile.first_name} ${doctorProfile.last_name}` : `${doctorProfile.first_name} ${doctorProfile.last_name}`) : 'votre praticien'
    // Prénom/nom sont des champs libres saisis à l'inscription (patient ET
    // praticien) — jamais validés contre l'injection de balises. Version
    // échappée dédiée à l'email HTML (même raison que pour `reason` plus
    // bas) : `doctorName` lui-même reste en clair pour la notification
    // in-app (échappée par React au rendu, pas besoin d'entités HTML) et le
    // SMS (qui afficherait les entités littéralement, "O&#39;Brien").
    const doctorNameHtml = doctorProfile
      ? (isVeterinarian ? `Dr ${escapeHtml(doctorProfile.first_name)} ${escapeHtml(doctorProfile.last_name)}` : `${escapeHtml(doctorProfile.first_name)} ${escapeHtml(doctorProfile.last_name)}`)
      : 'votre praticien'
    const price = (appt.doctors as any)?.consultation_price

    const dateStr = new Date(appt.start_at).toLocaleString('fr-FR', {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: 'Europe/Paris',
    })
    // Version courte pour l'objet du mail ("mercredi 23 juillet") — dateStr
    // complet (avec l'heure) y serait trop long.
    const subjectDateStr = new Date(appt.start_at).toLocaleDateString('fr-FR', {
      weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris',
    })

    // Notification in-app — même logique que send-reminders.
    const { error: notifInsertError } = await supabaseAdmin.from('notifications').insert({
      user_id: appt.patient_id,
      type: 'appointment_confirmed',
      title: 'Rendez-vous confirmé',
      body: `Votre RDV avec ${doctorName} est confirmé pour le ${dateStr}.`,
      related_id: appt.id,
    })
    if (notifInsertError) console.error('notifications insert error', notifInsertError)

    const resendKey = Deno.env.get('RESEND_API_KEY')
    // Même piège que le secret SMS OVH manquant (21/09/2026) : sans ce log,
    // une clé Resend absente/révoquée échoue exactement comme "pas d'email
    // patient", indiscernable dans les logs.
    if (!resendKey) console.error('send-appointment-confirmation: RESEND_API_KEY manquant')
    let emailSent = false

    if (resendKey && patientEmail) {
      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #0f1f17;">
          <div style="text-align: center; margin-bottom: 16px;">
            <img src="https://agjuakrtqfddkfoocbof.supabase.co/storage/v1/object/public/email-assets/banimak_logo_fond_clair.png" width="160" alt="Banimak" style="display: inline-block; height: auto;" />
          </div>
          <h2 style="color: #14281f;">C'est confirmé 🐾</h2>
          <p>Bonjour ${escapeHtml(patientProfile?.first_name ?? '')},</p>
          <p>Tout est en ordre ! Voici les détails de votre rendez-vous :</p>
          <ul style="line-height: 1.8;">
            <li><strong>Avec :</strong> ${doctorNameHtml}${doctorSpecialty ? ` (${escapeHtml(doctorSpecialty)})` : ''}</li>
            <li><strong>Le :</strong> ${dateStr}</li>
            ${appt.reason ? `<li><strong>Motif :</strong> ${escapeHtml(appt.reason)}</li>` : ''}
            ${price ? `<li><strong>Tarif :</strong> ${price} €</li>` : ''}
          </ul>
          <p style="margin-top: 20px;">
            <a href="https://banimak.fr/rendez-vous" style="background: #14281f; color: #fff; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 500;">
              Voir mes rendez-vous
            </a>
          </p>
          <p>Prenez soin de vous et de votre compagnon d'ici là 🐾</p>
          <p style="color: #566a5c; font-size: 13px; margin-top: 24px;">Banimak — Votre animal, notre priorité.</p>
        </div>
      `
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: Deno.env.get('EMAIL_FROM') ?? 'Banimak <onboarding@resend.dev>',
          to: patientEmail,
          subject: `C'est confirmé : RDV le ${subjectDateStr} 🐾`,
          html,
        }),
        // Même garde-fou que sendOvhSms ci-dessus (voir son commentaire) :
        // le try/catch englobant tout le handler rattrape bien une
        // exception, mais sans signal explicite un fetch qui ne répond
        // jamais bloque la requête entière au lieu d'échouer proprement
        // après 10s.
        signal: AbortSignal.timeout(10_000),
      })
      emailSent = resendRes.ok
      if (!resendRes.ok) {
        console.error('Resend error', await resendRes.text())
      }
    }

    let smsSent = false
    const patientPhone = toE164(patientProfile?.phone)
    if (patientPhone) {
      const shortDate = new Date(appt.start_at).toLocaleString('fr-FR', {
        dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris',
      })
      smsSent = await sendOvhSms(
        `Banimak: RDV confirme avec ${doctorName} le ${shortDate}. A bientot !`,
        patientPhone
      )
    }

    return new Response(JSON.stringify({ ok: true, emailSent, smsSent }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (e) {
    console.error(e)
    return new Response(JSON.stringify({ ok: false, error: String(e) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
