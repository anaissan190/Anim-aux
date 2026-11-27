// supabase/functions/send-waitlist-email/index.ts
// Appelée par le trigger notify_email_on_waitlist_notification (migration
// 071) à chaque notification de type 'waitlist_slot_available' — un
// créneau vient de se libérer chez un praticien pour lequel le patient
// s'était inscrit en liste d'attente. Complément à la notification in-app
// et au push déjà en place : tout le monde n'a pas activé les
// notifications push, mais quasiment tout le monde consulte ses emails.
// Best-effort : ne doit jamais faire échouer la notification elle-même
// (déjà garanti côté trigger, en fire-and-forget via pg_net).

import { createClient } from 'npm:@supabase/supabase-js@2'

// title et body viennent de la notification : on les échappe avant de les mettre dans le HTML.
function escapeHtml(input: string) {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
)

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
  // N'accepte que l'appel du trigger SQL (migration 071), qui envoie déjà
  // Authorization: Bearer <service_role_key>. Sans cette vérification,
  // n'importe qui muni de la clé anon publique pouvait appeler cette
  // fonction pour un notification_id qu'il peut lire, et déclencher un
  // email à volonté.
  if (!isAuthorizedTrigger(req, 'send-waitlist-email')) {
    return new Response('Unauthorized', { status: 401 })
  }

  let notificationId: string | undefined
  try {
    ({ notification_id: notificationId } = await req.json())
  } catch {
    return new Response('Corps JSON invalide', { status: 400 })
  }
  if (!notificationId) return new Response('notification_id manquant', { status: 400 })

  const { data: notification, error: notifError } = await supabase
    .from('notifications')
    .select('user_id, title, body')
    .eq('id', notificationId)
    .single()
  if (notifError || !notification) {
    return new Response('Notification introuvable', { status: 404 })
  }

  const { data: recipient, error: recipientError } = await supabase
    .from('users')
    .select('email')
    .eq('id', notification.user_id)
    .single()
  // Erreur auparavant silencieusement avalée : sans elle, un vrai échec de
  // requête se confondait avec "pas d'email trouvé", voir send-reminders
  // (même piège, identifié le 04/09/2026).
  if (recipientError) console.error('recipient query error', recipientError)

  const resendKey = Deno.env.get('RESEND_API_KEY')
  // Même piège que le secret SMS OVH manquant (21/09/2026) : sans ce log,
  // une clé Resend absente/révoquée échoue exactement comme "pas de
  // destinataire trouvé", indiscernable dans les logs.
  if (!resendKey) console.error('send-waitlist-email: RESEND_API_KEY manquant')
  if (!resendKey || !recipient?.email) {
    return new Response(JSON.stringify({ sent: false }), { headers: { 'Content-Type': 'application/json' } })
  }

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #0f1f17;">
      <div style="text-align: center; margin-bottom: 16px;">
        <img src="https://agjuakrtqfddkfoocbof.supabase.co/storage/v1/object/public/email-assets/banimak_logo_fond_clair.png" width="160" alt="Banimak" style="display: inline-block; height: auto;" />
      </div>
      <h2 style="color: #14281f;">${escapeHtml(notification.title ?? '')} 🐾</h2>
      <p>${escapeHtml(notification.body ?? '')}</p>
      <p style="margin-top: 20px;">
        <a href="https://banimak.fr/search" style="background: #14281f; color: #fff; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 500;">
          Voir les disponibilités
        </a>
      </p>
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
      to: recipient.email,
      subject: notification.title,
      html,
    }),
  })
  if (!resendRes.ok) {
    console.error('Resend error', await resendRes.text())
  }

  return new Response(JSON.stringify({ sent: resendRes.ok }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
