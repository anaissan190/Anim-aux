// src/lib/authErrors.ts
// Classement des erreurs Supabase Auth en catégories que l'écran sait expliquer.
// Extrait de LoginPage pour être testé, et réutilisé par le renvoi de l'email
// de confirmation (même vocabulaire d'erreurs).
export type AuthErrorKind = 'email_not_confirmed' | 'captcha' | 'rate_limit' | 'other'

export function classifyAuthError(error: { code?: string; message?: string } | null | undefined): AuthErrorKind {
  const msg = error?.message?.toLowerCase() ?? ''
  if (error?.code === 'email_not_confirmed' || msg.includes('email not confirmed')) return 'email_not_confirmed'
  if (error?.code === 'captcha_failed' || msg.includes('captcha')) return 'captcha'
  if (error?.code === 'over_email_send_rate_limit' || msg.includes('rate limit') || msg.includes('too many requests') || msg.includes('security purposes')) return 'rate_limit'
  return 'other'
}

// Message affiché quand l'enregistrement du nouveau mot de passe échoue (page de réinitialisation).
// Avant, toute erreur disait « le lien a peut-être expiré » : une personne qui retapait son ANCIEN
// mot de passe (refusé par Supabase, code same_password) croyait son lien périmé alors qu'il fallait
// simplement en choisir un autre (retour d'Anaïs, test du 01/12/2026).
export const RESET_PASSWORD_MESSAGES = {
  samePassword: "Ce mot de passe est le même que l'ancien. Choisissez un nouveau mot de passe, différent de l'ancien.",
  weakPassword: 'Ce mot de passe est trop facile à deviner. Choisissez-en un plus long, avec des lettres, des chiffres ou des symboles.',
  rateLimit: 'Trop de tentatives en peu de temps. Patientez une minute puis réessayez.',
  expiredLink: "Le lien a expiré ou n'est plus valide. Redemandez un nouveau lien de réinitialisation.",
  unknown: "Le mot de passe n'a pas pu être mis à jour. Réessayez, ou redemandez un nouveau lien de réinitialisation.",
} as const

export function resetPasswordErrorMessage(error: { code?: string; message?: string } | null | undefined): string {
  const code = error?.code ?? ''
  const msg = error?.message?.toLowerCase() ?? ''
  if (code === 'same_password' || msg.includes('different from the old password')) return RESET_PASSWORD_MESSAGES.samePassword
  if (code === 'weak_password' || msg.includes('weak password') || msg.includes('password is known to be weak')) return RESET_PASSWORD_MESSAGES.weakPassword
  if (classifyAuthError(error) === 'rate_limit') return RESET_PASSWORD_MESSAGES.rateLimit
  // Session de récupération absente ou périmée : le lien de l'email est expiré, déjà utilisé ou invalide.
  if (
    ['session_not_found', 'session_expired', 'bad_jwt', 'no_authorization', 'refresh_token_not_found'].includes(code) ||
    msg.includes('auth session missing') || msg.includes('session missing') || msg.includes('jwt') ||
    msg.includes('expired') || msg.includes('invalid token')
  ) return RESET_PASSWORD_MESSAGES.expiredLink
  return RESET_PASSWORD_MESSAGES.unknown
}

// Détail technique affiché en petit sous le message : sert à diagnostiquer ce que Supabase a vraiment
// répondu (code, statut HTTP, texte). Ne contient jamais de donnée personnelle.
export function authErrorDetail(error: { code?: string; status?: number; message?: string } | null | undefined): string {
  return [error?.code, error?.status, error?.message]
    .filter(v => v !== undefined && v !== null && v !== '')
    .join(' · ')
    .slice(0, 300)
}
