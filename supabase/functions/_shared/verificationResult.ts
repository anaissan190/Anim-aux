// supabase/functions/_shared/verificationResult.ts
// Texte de l'email envoyé au praticien quand l'administration valide ou refuse son dossier
// (migration 142, fonction Edge send-verification-result). Avant, il n'en était informé que par une
// notification dans l'application, qu'il ne voit qu'en se connectant (demande d'Anaïs, 01/12/2026).
// Aucun import : testable avec Vitest.

export interface VerificationResultInput {
  firstName?: string | null
  approved: boolean
  // Motif saisi par l'administration en cas de refus (peut être vide).
  reason?: string | null
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const SITE = 'https://banimak.fr'
export const DASHBOARD_URL = `${SITE}/dashboard/doctor`
// Onglet « Abonnement et vérification » du profil : c'est là que le praticien redépose ses documents.
export const VERIFICATION_URL = `${SITE}/dashboard/doctor?tab=profil&section=abonnement`
export const CONTACT_EMAIL = 'contact@banimak.fr'

export function verificationResultTexts({ firstName, approved, reason }: VerificationResultInput) {
  const greeting = firstName?.trim() ? `Bonjour ${escapeHtml(firstName.trim())},` : 'Bonjour,'
  const cleanReason = reason?.trim() ?? ''

  const subject = approved
    ? 'Votre profil est vérifié sur Banimak'
    : "Vos documents n'ont pas pu être validés sur Banimak"

  const body = approved
    ? `
      <h2 style="color: #14281f;">Votre profil est vérifié ✓</h2>
      <p>${greeting}</p>
      <p>Nous avons examiné vos documents et <strong>votre profil praticien est désormais vérifié</strong>. Il apparaît dans les résultats de recherche, tant que l'option « Apparaître dans la recherche » reste activée dans votre profil.</p>
      <p>Pour recevoir vos premières réservations, pensez à renseigner vos disponibilités (plusieurs plages par jour sont possibles, par exemple 8h–12h et 14h–18h).</p>
      <p style="margin-top: 20px;">
        <a href="${DASHBOARD_URL}" style="background: #14281f; color: #fff; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 500;">
          Ouvrir mon espace
        </a>
      </p>`
    : `
      <h2 style="color: #14281f;">Vos documents n'ont pas pu être validés</h2>
      <p>${greeting}</p>
      <p>Nous avons examiné vos documents, mais nous n'avons pas pu valider votre profil pour le moment.</p>
      ${cleanReason
        ? `<p style="background: #f4f7ec; border-left: 4px solid #14281f; padding: 12px 16px; margin: 16px 0;"><strong>Motif :</strong> ${escapeHtml(cleanReason)}</p>`
        : ''}
      <p>Pas d'inquiétude : vous pouvez <strong>redéposer vos documents</strong> depuis votre espace (Profil, puis « Abonnement et vérification »). Nous les examinerons à nouveau dès réception.</p>
      <p>Une question ? Répondez à cet email ou écrivez-nous à <a href="mailto:${CONTACT_EMAIL}" style="color: #14281f;">${CONTACT_EMAIL}</a>.</p>
      <p style="margin-top: 20px;">
        <a href="${VERIFICATION_URL}" style="background: #14281f; color: #fff; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 500;">
          Redéposer mes documents
        </a>
      </p>`

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #0f1f17;">
      <div style="text-align: center; margin-bottom: 16px;">
        <img src="https://agjuakrtqfddkfoocbof.supabase.co/storage/v1/object/public/email-assets/banimak_logo_fond_clair.png" width="160" alt="Banimak" style="display: inline-block; height: auto;" />
      </div>${body}
      <p style="color: #566a5c; font-size: 13px; margin-top: 24px;">Banimak — Votre animal, notre priorité.</p>
    </div>
  `

  return { subject, html }
}
