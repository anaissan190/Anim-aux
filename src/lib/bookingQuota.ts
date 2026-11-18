// src/lib/bookingQuota.ts
// Rendez-vous offerts (migration 139). Un praticien a toutes les fonctionnalités tant que le nombre de
// rendez-vous pris via l'application (annulés exclus, séjours inclus) est inférieur au quota ; au-delà,
// les nouvelles réservations sont suspendues jusqu'à son abonnement. Miroir de doctor_has_pro côté base :
// le serveur reste juge, l'écran sert à prévenir le praticien avant la coupure.
export interface QuotaState {
  paid: boolean
  used: number
  quota: number
}

export const DEFAULT_BOOKING_QUOTA = 10

// Nombre de rendez-vous restants à partir duquel on prévient le praticien.
export const QUOTA_WARNING_REMAINING = 2

export type QuotaKind = 'paid' | 'trial' | 'warning' | 'exhausted'

// Réponse de doctor_quota_state, tolérante : une valeur illisible ne doit jamais bloquer un praticien,
// elle est donc lue comme « pas de quota à afficher » (null).
export function parseQuotaState(raw: unknown): QuotaState | null {
  if (!raw || typeof raw !== 'object') return null
  const { paid, used, quota } = raw as Record<string, unknown>
  if (typeof paid !== 'boolean' || typeof used !== 'number' || typeof quota !== 'number') return null
  if (!Number.isFinite(used) || !Number.isFinite(quota) || used < 0 || quota < 1) return null
  return { paid, used: Math.floor(used), quota: Math.floor(quota) }
}

export function quotaRemaining(state: QuotaState): number {
  return Math.max(0, state.quota - state.used)
}

export function quotaKind(state: QuotaState): QuotaKind {
  if (state.paid) return 'paid'
  const remaining = quotaRemaining(state)
  if (remaining === 0) return 'exhausted'
  return remaining <= QUOTA_WARNING_REMAINING ? 'warning' : 'trial'
}

// Part de la jauge remplie, entre 0 et 100.
export function quotaProgress(state: QuotaState): number {
  return Math.min(100, Math.round((state.used / state.quota) * 100))
}

export interface QuotaMessage {
  title: string
  body: string
}

// Texte du bandeau de « Mon espace » ; null pour un abonné. `canSell` : faux dans l'application native,
// où l'on n'invite jamais à s'abonner (règles des stores).
export function quotaMessage(state: QuotaState, canSell: boolean): QuotaMessage | null {
  const kind = quotaKind(state)
  const remaining = quotaRemaining(state)
  const plural = (n: number) => (n > 1 ? 's' : '')
  switch (kind) {
    case 'paid':
      return null
    case 'trial':
      return {
        title: `Vos ${state.quota} premiers rendez-vous sont offerts`,
        body: `${state.used} rendez-vous pris sur ${state.quota} via l'application.`,
      }
    case 'warning':
      return {
        title: `Plus que ${remaining} rendez-vous offert${plural(remaining)}`,
        body: canSell
          ? "Ensuite, l'abonnement sera nécessaire pour recevoir de nouvelles réservations et garder l'agenda, les dossiers patients et les statistiques. Vos rendez-vous déjà pris ne changent pas."
          : 'Ensuite, les nouvelles réservations seront suspendues. Vos rendez-vous déjà pris ne changent pas.',
      }
    case 'exhausted':
      return {
        title: `Vous avez utilisé vos ${state.quota} rendez-vous offerts`,
        body: canSell
          ? "Les nouvelles réservations sont suspendues jusqu'à votre abonnement, et l'agenda, les dossiers patients, les tarifs et les statistiques sont fermés. Vos rendez-vous déjà pris restent valides et vous pouvez répondre à vos messages."
          : "Les nouvelles réservations sont suspendues, et l'agenda, les dossiers patients, les tarifs et les statistiques ne sont plus disponibles avec votre offre actuelle. Vos rendez-vous déjà pris restent valides et vous pouvez répondre à vos messages.",
      }
  }
}

// Libellé court pour l'administration : « 7 / 10 ».
export function quotaBadge(used: number, quota: number): string {
  return `${used} / ${quota}`
}
