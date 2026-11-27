// supabase/functions/send-reminders/index.ts
// Cette Edge Function est appelée par un cron Supabase toutes les heures.
// Elle envoie des rappels pour les RDV dans les 24h, des rappels de suivi
// récurrent (care_items.next_due_date — vaccin, vermifuge, bilan annuel,
// saisi par le praticien ; table généralisée depuis "vaccines" le
// 23/09/2026, voir migration 100) dans les 7 jours, et une invitation à
// laisser un avis quelques heures après un RDV marqué terminé par le
// praticien.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
)

// Libellés français par type de suivi — utilisés dans les titres/corps de
// notification, email et SMS. 'other' reste générique ("suivi") plutôt que
// de deviner un mot pour un type que le praticien a choisi de ne pas
// préciser davantage.
const CARE_TYPE_LABELS: Record<string, string> = {
  vaccine: 'vaccin',
  deworming: 'vermifuge',
  checkup: 'bilan annuel',
  other: 'suivi',
}
function careTypeLabel(careType: string | null | undefined): string {
  return CARE_TYPE_LABELS[careType ?? ''] ?? CARE_TYPE_LABELS.other
}

// Normalise un numéro français saisi sous n'importe quelle forme courante
// (espaces, points, tirets, avec ou sans indicatif) vers le format E.164
// attendu par l'API SMS OVH. Retourne null si le résultat ne ressemble pas
// à un numéro exploitable, plutôt que d'envoyer un SMS voué à échouer.
function toE164(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null
  const digits = rawPhone.replace(/[\s.\-()]/g, '')
  if (digits.startsWith('+')) return digits
  if (digits.startsWith('0') && digits.length === 10) return `+33${digits.slice(1)}`
  if (digits.startsWith('33') && digits.length === 11) return `+${digits}`
  return null
}

// appt.reason est un texte libre saisi par le patient à la réservation,
// interpolé tel quel dans l'email de rappel — sans échappement, un motif
// contenant du HTML/JS s'exécutait dans l'email officiel du patient.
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

// Envoi via l'API SMS OVH (compte "Standard") : authentification propre
// à OVH (signature = sha1 de
// AppSecret+ConsumerKey+méthode+url+corps+timestamp), distincte du simple
// Bearer token utilisé pour Resend. Best-effort : une erreur ici ne doit
// jamais empêcher l'email/la notification in-app déjà envoyés.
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
  // Repéré le 21/09/2026 : ce garde-fou renvoyait sans la moindre trace
  // (aucun console.error), indiscernable d'un SMS parti avec succès dans
  // les logs — un secret manquant/mal nommé passait totalement inaperçu.
  // Le message liste explicitement lequel manque, plutôt qu'un simple
  // booléen à recouper manuellement avec les 5 variables.
  if (!appKey || !appSecret || !consumerKey || !serviceName || !senderName) {
    console.error('OVH SMS: secret(s) manquant(s)', {
      OVH_APP_KEY: !!appKey, OVH_APP_SECRET: !!appSecret, OVH_CONSUMER_KEY: !!consumerKey,
      OVH_SMS_SERVICE_NAME: !!serviceName, OVH_SMS_SENDER: !!senderName,
    })
    return
  }

  const url = `https://eu.api.ovh.com/1.0/sms/${serviceName}/jobs`
  const body = JSON.stringify({ message, receivers: [receiver], sender: senderName })

  // Délai de 10s par appel externe + try/catch : ces deux fonctions sont
  // invoquées dans des boucles (jusqu'à des dizaines de destinataires par
  // exécution). Sans timeout, un seul endpoint OVH lent bloquait
  // indéfiniment tous les envois suivants dans la même boucle ; sans ce
  // try/catch, le timeout lui-même (AbortError, non intercepté) aurait fait
  // planter toute la requête HTTP en cours de boucle, empêchant même les
  // rappels restants d'être marqués "envoyés" (reminder_*_sent_at).
  try {
    // Horloge officielle OVH plutôt que celle du runtime Edge Function : la
    // signature est rejetée si le timestamp dévie de plus de quelques
    // secondes de leur serveur.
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
  } catch (e) {
    console.error('OVH SMS request failed/timed out', e)
  }
}

async function sendReminderEmail(resendKey: string, to: string, subject: string, html: string) {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: Deno.env.get('EMAIL_FROM') ?? 'Banimak <onboarding@resend.dev>',
        to, subject, html,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) {
      console.error('Resend error', await res.text())
    }
  } catch (e) {
    console.error('Resend request failed/timed out', e)
  }
}

Deno.serve(async (req) => {
  // Sécurité : vérifie la clé secrète. Le test d'égalité seul dégénère en
  // comparaison contre la chaîne fixe "Bearer undefined" si CRON_SECRET
  // n'est jamais configuré côté Supabase (Deno.env.get renvoie undefined) —
  // un appelant qui devine ce cas précis pourrait déclencher la fonction à
  // volonté. On échoue donc explicitement si le secret n'est pas défini,
  // plutôt que de comparer contre une valeur prévisible.
  const cronSecret = Deno.env.get('CRON_SECRET')
  const authHeader = req.headers.get('Authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return new Response('Unauthorized', { status: 401 })
  }

  // RDV dans les prochaines 24-25h (la fonction tourne toutes les heures)
  const from = new Date()
  from.setHours(from.getHours() + 24)
  const to = new Date(from)
  to.setHours(to.getHours() + 1)

  const { data: appointments, error: apptError } = await supabase
    .from('appointments')
    .select(`
      id, start_at, reason, patient_id,
      patient:users!patient_id(email, profiles(first_name, last_name, phone)),
      doctors!inner(specialties, profiles!doctors_user_id_profiles_fkey(first_name, last_name))
    `)
    .gte('start_at', from.toISOString())
    .lt('start_at', to.toISOString())
    .eq('status', 'confirmed')
    // Contrairement aux boucles vaccin/avis plus bas, cette boucle n'avait
    // aucun marqueur "déjà envoyé" : un second passage sur la même heure
    // (retry après timeout, cron qui se chevauche) renvoyait le rappel en
    // double à tout le monde. reminder_24h_sent_at (migration 082) comble
    // ce trou, même mécanisme que les deux autres.
    .is('reminder_24h_sent_at', null)
  // Erreur PostgREST (ex: embed ambigu) auparavant silencieusement avalée
  // (seul `data` était déstructuré) : `appointments ?? []` masquait tout
  // échec de requête en "0 rappel à envoyer", indiscernable d'une absence
  // légitime de RDV. Voir CLAUDE.md pour l'historique du hint d'embed
  // profiles!doctors_user_id_profiles_fkey, nécessaire ici comme partout
  // ailleurs dans le code (migration 042).
  if (apptError) console.error('appointments query error', apptError)

  const resendKey = Deno.env.get('RESEND_API_KEY')

  let sent = 0
  for (const appt of appointments ?? []) {
    const patientProfile = (appt.patient as any)?.profiles
    const patientEmail = (appt.patient as any)?.email
    const doctorProfile = (appt.doctors as any)?.profiles
    const doctorSpecialties = (appt.doctors as any)?.specialties ?? []
    const doctorSpecialty = doctorSpecialties.join(', ')
    // "Dr" réservé aux vétérinaires (voir practitionerTypes.ts côté front,
    // dupliqué ici comme le reste de ce fichier n'important pas src/). Un
    // praticien peut cumuler plusieurs métiers depuis le 23/09/2026.
    const isVeterinarian = doctorSpecialties.includes('Vétérinaire')
    const doctorName = doctorProfile ? (isVeterinarian ? `Dr ${doctorProfile.first_name} ${doctorProfile.last_name}` : `${doctorProfile.first_name} ${doctorProfile.last_name}`) : 'votre praticien'
    // Version échappée dédiée aux emails HTML — `doctorName` reste en clair
    // pour la notification in-app (échappée par React au rendu) et le SMS.
    const doctorNameHtml = doctorProfile
      ? (isVeterinarian ? `Dr ${escapeHtml(doctorProfile.first_name)} ${escapeHtml(doctorProfile.last_name)}` : `${escapeHtml(doctorProfile.first_name)} ${escapeHtml(doctorProfile.last_name)}`)
      : 'votre praticien'

    const dateStr = new Date(appt.start_at).toLocaleString('fr-FR', {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: 'Europe/Paris',
    })

    // Crée la notification in-app — user_id = patient_id (appointments.patient_id
    // référence directement users.id, pas besoin de passer par profiles).
    const { error: apptNotifError } = await supabase.from('notifications').insert({
      user_id: appt.patient_id,
      type: 'appointment_reminder',
      title: 'Rappel de rendez-vous',
      body: `Votre RDV avec ${doctorName} est demain.`,
      related_id: appt.id,
    })
    if (apptNotifError) console.error('appointment reminder notification insert error', apptNotifError)

    if (resendKey && patientEmail) {
      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #0f1f17;">
          <div style="text-align: center; margin-bottom: 16px;">
            <img src="https://agjuakrtqfddkfoocbof.supabase.co/storage/v1/object/public/email-assets/banimak_logo_fond_clair.png" width="160" alt="Banimak" style="display: inline-block; height: auto;" />
          </div>
          <h2 style="color: #14281f;">À demain ! 🐾</h2>
          <p>Bonjour ${escapeHtml(patientProfile?.first_name ?? '')},</p>
          <p>On se voit demain ! Petit récap :</p>
          <ul style="line-height: 1.8;">
            <li><strong>Avec :</strong> ${doctorNameHtml}${doctorSpecialty ? ` (${escapeHtml(doctorSpecialty)})` : ''}</li>
            <li><strong>Le :</strong> ${dateStr}</li>
            ${appt.reason ? `<li><strong>Motif :</strong> ${escapeHtml(appt.reason)}</li>` : ''}
          </ul>
          <p style="margin-top: 20px;">
            <a href="https://banimak.fr/confirmer-presence/${appt.id}" style="background: #14281f; color: #fff; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 500;">
              ✓ Je confirme ma présence
            </a>
          </p>
          <p style="color: #566a5c; font-size: 13px; margin-top: 24px;">Banimak — Votre animal, notre priorité.</p>
        </div>
      `
      await sendReminderEmail(resendKey, patientEmail, 'À demain ! Rappel de votre RDV', html)
    }

    const patientPhone = toE164(patientProfile?.phone)
    if (patientPhone) {
      const shortDate = new Date(appt.start_at).toLocaleString('fr-FR', {
        dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris',
      })
      await sendOvhSms(
        `Banimak: rappel RDV avec ${doctorName} le ${shortDate}.`,
        patientPhone
      )
    }

    const { error: apptUpdateError } = await supabase.from('appointments').update({ reminder_24h_sent_at: new Date().toISOString() }).eq('id', appt.id)
    if (apptUpdateError) console.error('reminder_24h_sent_at update error', apptUpdateError)
    sent++
  }

  // Rappels de suivi récurrent (vaccin, vermifuge, bilan annuel...) : la
  // date de rappel (next_due_date) est saisie une fois par le praticien sur
  // la fiche santé de l'animal, potentiellement des mois à l'avance — on
  // avertit le propriétaire dans la semaine qui précède l'échéance, une
  // seule fois (reminder_sent_at empêche de le renvoyer à chaque exécution
  // horaire tant que la date reste dans cette fenêtre de 7 jours).
  const weekAhead = new Date()
  weekAhead.setDate(weekAhead.getDate() + 7)

  // next_due_date est une simple DATE (sans heure) saisie par le praticien
  // en pensant en heure française — toISOString().slice(0,10) prend la date
  // UTC, décalée d'un jour par rapport à Paris entre ~22h et minuit UTC (le
  // reste du fichier utilise explicitement Europe/Paris pour l'affichage,
  // mais ces deux bornes ne le faisaient pas).
  const parisDateStr = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' })

  const { data: dueCareItems, error: careError } = await supabase
    .from('care_items')
    .select(`
      id, name, care_type, next_due_date, animal_id,
      animals!inner(name, owner_id, owner:users!owner_id(email, profiles(first_name, last_name, phone)))
    `)
    .not('next_due_date', 'is', null)
    .is('reminder_sent_at', null)
    .lte('next_due_date', parisDateStr(weekAhead))
    // Pas de borne basse (gte sur aujourd'hui) volontairement : un suivi en
    // retard (date passée, jamais rappelé — ex. RDV manqué, panne du cron)
    // sortait de la fenêtre et n'était plus JAMAIS rappelé, alors qu'il
    // continuait de s'afficher "En retard" sur /rappels comme si c'était
    // toujours suivi. reminder_sent_at reste le seul garde-fou anti-doublon,
    // suffisant : un suivi en retard n'a besoin que d'un rappel, pas d'une
    // fenêtre de validité.
  if (careError) console.error('care_items query error', careError)

  let careReminders = 0
  for (const careItem of dueCareItems ?? []) {
    const animal = (careItem.animals as any)
    const owner = animal?.owner
    const ownerProfile = owner?.profiles
    const ownerEmail = owner?.email
    const label = careTypeLabel(careItem.care_type)
    const dueDateStr = new Date(careItem.next_due_date).toLocaleDateString('fr-FR', {
      dateStyle: 'long', timeZone: 'Europe/Paris',
    })

    const { error: careNotifError } = await supabase.from('notifications').insert({
      user_id: animal?.owner_id ?? null,
      type: 'care_reminder',
      title: `Rappel de ${label}`,
      body: `${animal?.name ?? 'Votre animal'} doit recevoir un rappel de ${label} (${careItem.name}) avant le ${dueDateStr}.`,
      related_id: careItem.animal_id,
    })
    if (careNotifError) console.error('care reminder notification insert error', careNotifError)

    if (resendKey && ownerEmail) {
      // name (animal) et careItem.name sont des champs libres saisis par
      // le propriétaire/le praticien, jamais validés contre l'injection de
      // balises — échappés avant interpolation dans l'email HTML, même
      // raison que pour `reason` en haut de fichier.
      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #0f1f17;">
          <div style="text-align: center; margin-bottom: 16px;">
            <img src="https://agjuakrtqfddkfoocbof.supabase.co/storage/v1/object/public/email-assets/banimak_logo_fond_clair.png" width="160" alt="Banimak" style="display: inline-block; height: auto;" />
          </div>
          <h2 style="color: #14281f;">Rappel de ${escapeHtml(label)} 🐾</h2>
          <p>Bonjour ${escapeHtml(ownerProfile?.first_name ?? '')},</p>
          <p><strong>${escapeHtml(animal?.name ?? 'Votre animal')}</strong> doit recevoir un rappel :</p>
          <ul style="line-height: 1.8;">
            <li><strong>${escapeHtml(label.charAt(0).toUpperCase() + label.slice(1))} :</strong> ${escapeHtml(careItem.name)}</li>
            <li><strong>À faire avant le :</strong> ${dueDateStr}</li>
          </ul>
          <p style="margin-top: 20px;">
            <a href="https://banimak.fr/search" style="background: #14281f; color: #fff; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 500;">
              Prendre RDV
            </a>
          </p>
          <p style="color: #566a5c; font-size: 13px; margin-top: 24px;">Banimak — Votre animal, notre priorité.</p>
        </div>
      `
      await sendReminderEmail(resendKey, ownerEmail, `${animal?.name ?? 'Votre animal'} a un rappel de ${label} à prévoir`, html)
    }

    const ownerPhone = toE164(ownerProfile?.phone)
    if (ownerPhone) {
      await sendOvhSms(
        `Banimak: rappel de ${label} (${careItem.name}) pour ${animal?.name ?? 'votre animal'} avant le ${dueDateStr}.`,
        ownerPhone
      )
    }

    const { error: careUpdateError } = await supabase.from('care_items').update({ reminder_sent_at: new Date().toISOString() }).eq('id', careItem.id)
    if (careUpdateError) console.error('reminder_sent_at update error', careUpdateError)
    careReminders++
  }

  // Rappel "laissez un avis" : quelques heures après qu'un RDV a été
  // marqué terminé par le praticien (bouton "Terminé" sur AppointmentCard,
  // completed_at posé par useUpdateAppointmentStatus) — pas immédiatement,
  // le patient vient probablement de quitter le cabinet. Fenêtre de 3 à 4h
  // après complétion (la fonction tourne toutes les heures), même logique
  // de fenêtre glissante que le rappel de RDV à 24h ci-dessus.
  // review_reminder_sent_at évite tout renvoi.
  const reviewFrom = new Date()
  reviewFrom.setHours(reviewFrom.getHours() - 4)
  const reviewTo = new Date(reviewFrom)
  reviewTo.setHours(reviewTo.getHours() + 1)

  const { data: completedAppointments, error: reviewApptError } = await supabase
    .from('appointments')
    .select(`
      id, doctor_id, patient_id,
      patient:users!patient_id(email, profiles(first_name, phone)),
      doctors!inner(specialties, profiles!doctors_user_id_profiles_fkey(first_name, last_name))
    `)
    .eq('status', 'completed')
    .is('review_reminder_sent_at', null)
    .gte('completed_at', reviewFrom.toISOString())
    .lt('completed_at', reviewTo.toISOString())
  if (reviewApptError) console.error('completed appointments query error', reviewApptError)

  let reviewReminders = 0
  for (const appt of completedAppointments ?? []) {
    const patientProfile = (appt.patient as any)?.profiles
    const patientEmail = (appt.patient as any)?.email
    const doctorProfile = (appt.doctors as any)?.profiles
    const isVeterinarian = ((appt.doctors as any)?.specialties ?? []).includes('Vétérinaire')
    const doctorName = doctorProfile ? (isVeterinarian ? `Dr ${doctorProfile.first_name} ${doctorProfile.last_name}` : `${doctorProfile.first_name} ${doctorProfile.last_name}`) : 'votre praticien'
    const doctorNameHtml = doctorProfile
      ? (isVeterinarian ? `Dr ${escapeHtml(doctorProfile.first_name)} ${escapeHtml(doctorProfile.last_name)}` : `${escapeHtml(doctorProfile.first_name)} ${escapeHtml(doctorProfile.last_name)}`)
      : 'votre praticien'

    const { error: reviewNotifError } = await supabase.from('notifications').insert({
      user_id: appt.patient_id,
      type: 'review_reminder',
      title: "Comment s'est passé votre rendez-vous ?",
      body: `Partagez votre avis sur ${doctorName}, ça aide les autres propriétaires d'animaux.`,
      related_id: appt.doctor_id,
    })
    if (reviewNotifError) console.error('review reminder notification insert error', reviewNotifError)

    if (resendKey && patientEmail) {
      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #0f1f17;">
          <div style="text-align: center; margin-bottom: 16px;">
            <img src="https://agjuakrtqfddkfoocbof.supabase.co/storage/v1/object/public/email-assets/banimak_logo_fond_clair.png" width="160" alt="Banimak" style="display: inline-block; height: auto;" />
          </div>
          <h2 style="color: #14281f;">Un avis sur votre RDV ? 🐾</h2>
          <p>Bonjour ${escapeHtml(patientProfile?.first_name ?? '')},</p>
          <p>Votre rendez-vous avec <strong>${doctorNameHtml}</strong> est terminé. Deux minutes pour partager votre avis ? Ça aide les autres propriétaires d'animaux à choisir un praticien.</p>
          <p style="margin-top: 20px;">
            <a href="https://banimak.fr/doctor/${appt.doctor_id}" style="background: #14281f; color: #fff; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 500;">
              Laisser un avis
            </a>
          </p>
          <p style="color: #566a5c; font-size: 13px; margin-top: 24px;">Banimak — Votre animal, notre priorité.</p>
        </div>
      `
      await sendReminderEmail(resendKey, patientEmail, `Comment s'est passé votre RDV avec ${doctorName} ?`, html)
    }

    const patientPhone = toE164(patientProfile?.phone)
    if (patientPhone) {
      await sendOvhSms(
        `Banimak: votre RDV avec ${doctorName} est termine. Donnez votre avis sur l'appli !`,
        patientPhone
      )
    }

    const { error: reviewUpdateError } = await supabase.from('appointments').update({ review_reminder_sent_at: new Date().toISOString() }).eq('id', appt.id)
    if (reviewUpdateError) console.error('review_reminder_sent_at update error', reviewUpdateError)
    reviewReminders++
  }

  // Relance des patients inactifs : dernier RDV terminé il y a plus de 6
  // mois, jamais relancé depuis. "Le plus récent par patient" ne s'exprime
  // pas facilement en SQL seul sans RPC dédiée — regroupement fait ici en
  // mémoire (volume attendu modeste pour une plateforme de ce type).
  const sixMonthsAgo = new Date()
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6)

  const { data: allCompleted, error: reengagementQueryError } = await supabase
    .from('appointments')
    .select(`
      id, patient_id, start_at, reengagement_reminder_sent_at,
      patient:users!patient_id(email, profiles(first_name, phone))
    `)
    .eq('status', 'completed')
    .order('patient_id', { ascending: true })
    .order('start_at', { ascending: false })
  if (reengagementQueryError) console.error('reengagement query error', reengagementQueryError)

  // Ne garde que le RDV le plus récent de chaque patient (premier
  // rencontré grâce au tri start_at décroissant ci-dessus).
  const latestByPatient = new Map<string, any>()
  for (const appt of allCompleted ?? []) {
    if (!latestByPatient.has(appt.patient_id)) latestByPatient.set(appt.patient_id, appt)
  }
  const inactiveAppointments = [...latestByPatient.values()].filter(
    appt => !appt.reengagement_reminder_sent_at && new Date(appt.start_at) < sixMonthsAgo
  )

  let reengagementReminders = 0
  for (const appt of inactiveAppointments) {
    const patientProfile = (appt.patient as any)?.profiles
    const patientEmail = (appt.patient as any)?.email

    const { error: reengagementNotifError } = await supabase.from('notifications').insert({
      user_id: appt.patient_id,
      type: 'reengagement_reminder',
      title: 'Ça fait un moment ! 🐾',
      body: 'Un bilan de santé s\'impose peut-être pour votre compagnon — prenez rendez-vous quand vous voulez.',
      related_id: null,
    })
    if (reengagementNotifError) console.error('reengagement notification insert error', reengagementNotifError)

    if (resendKey && patientEmail) {
      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #0f1f17;">
          <div style="text-align: center; margin-bottom: 16px;">
            <img src="https://agjuakrtqfddkfoocbof.supabase.co/storage/v1/object/public/email-assets/banimak_logo_fond_clair.png" width="160" alt="Banimak" style="display: inline-block; height: auto;" />
          </div>
          <h2 style="color: #14281f;">Ça fait un moment ! 🐾</h2>
          <p>Bonjour ${escapeHtml(patientProfile?.first_name ?? '')},</p>
          <p>Cela fait quelques mois que vous n'avez pas pris rendez-vous sur Banimak. Un bilan de santé s'impose peut-être pour votre compagnon ?</p>
          <p style="margin-top: 20px;">
            <a href="https://banimak.fr/search" style="background: #14281f; color: #fff; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 500;">
              Prendre rendez-vous
            </a>
          </p>
          <p style="color: #566a5c; font-size: 13px; margin-top: 24px;">Banimak — Votre animal, notre priorité.</p>
        </div>
      `
      await sendReminderEmail(resendKey, patientEmail, 'Ça fait un moment ! Reprenez rendez-vous quand vous voulez', html)
    }

    const patientPhone = toE164(patientProfile?.phone)
    if (patientPhone) {
      await sendOvhSms(
        'Banimak: ca fait un moment ! Reprenez RDV quand vous voulez sur banimak.fr',
        patientPhone
      )
    }

    const { error: reengagementUpdateError } = await supabase.from('appointments').update({ reengagement_reminder_sent_at: new Date().toISOString() }).eq('id', appt.id)
    if (reengagementUpdateError) console.error('reengagement_reminder_sent_at update error', reengagementUpdateError)
    reengagementReminders++
  }

  return new Response(JSON.stringify({
    sent, careReminders, reviewReminders, reengagementReminders,
    // Erreurs éventuelles des requêtes ci-dessus, exposées ici en plus de
    // console.error (visible dans net._http_response sans avoir à ouvrir
    // les Logs de la fonction — pratique pour diagnostiquer un cron qui
    // tourne "sans erreur" mais n'envoie rien).
    errors: { apptError: apptError?.message, careError: careError?.message, reviewApptError: reviewApptError?.message, reengagementQueryError: reengagementQueryError?.message },
  }), {
    headers: { 'Content-Type': 'application/json' }
  })
})
