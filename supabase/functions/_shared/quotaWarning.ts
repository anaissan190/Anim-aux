// supabase/functions/_shared/quotaWarning.ts
// Texte de l'avertissement « il ne vous reste que N rendez-vous offerts » (migration 140) :
// un email et un SMS au praticien. Aucun import : testable avec Vitest.
export interface QuotaWarningInput {
  firstName?: string | null
  used: number
  quota: number
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function remainingBookings(used: number, quota: number): number {
  return Math.max(0, quota - used)
}

const SUBSCRIPTION_URL = 'https://banimak.fr/abonnement'

// Les SMS partent sans accents (même habitude que les autres SMS de l'application : certains
// opérateurs et téléphones dégradent les caractères accentués et coupent le message en deux).
export function quotaWarningTexts({ firstName, used, quota }: QuotaWarningInput) {
  const remaining = remainingBookings(used, quota)
  const plural = remaining > 1 ? 's' : ''
  const subject = `Plus que ${remaining} rendez-vous offert${plural} sur Banimak`
  const greeting = firstName?.trim() ? `Bonjour ${escapeHtml(firstName.trim())},` : 'Bonjour,'

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #0f1f17;">
      <div style="text-align: center; margin-bottom: 16px;">
        <img src="https://agjuakrtqfddkfoocbof.supabase.co/storage/v1/object/public/email-assets/banimak_logo_fond_clair.png" width="160" alt="Banimak" style="display: inline-block; height: auto;" />
      </div>
      <h2 style="color: #14281f;">Plus que ${remaining} rendez-vous offert${plural}</h2>
      <p>${greeting}</p>
      <p>Vous avez déjà reçu <strong>${used} rendez-vous sur ${quota}</strong> via Banimak : bravo !</p>
      <p>Il vous reste <strong>${remaining} rendez-vous offert${plural}</strong>. Ensuite, un abonnement sera nécessaire pour continuer à recevoir de nouvelles réservations et garder l'agenda, les dossiers des animaux et les statistiques. Vos rendez-vous déjà pris ne changent pas.</p>
      <p style="margin-top: 20px;">
        <a href="${SUBSCRIPTION_URL}" style="background: #14281f; color: #fff; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 500;">
          Voir l'abonnement
        </a>
      </p>
      <p style="color: #566a5c; font-size: 13px; margin-top: 24px;">Banimak — Votre animal, notre priorité.</p>
    </div>
  `

  const sms = `Banimak: il ne vous reste que ${remaining} rendez-vous offert${plural}. `
    + `Ensuite, un abonnement sera necessaire pour recevoir de nouvelles reservations. banimak.fr/abonnement`

  return { subject, html, sms, remaining }
}
