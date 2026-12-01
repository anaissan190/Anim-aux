// src/lib/cardOnFile.ts
// Carte bancaire enregistrée dès l'inscription (migration 141). Stripe garde la carte ; on n'affiche que
// sa marque, ses 4 derniers chiffres et son expiration. Rien n'est prélevé à l'enregistrement : la carte
// sert à lancer l'abonnement d'un clic quand les rendez-vous offerts sont utilisés (bookingQuota.ts).
import { PLAN_OFFERS } from '@/lib/subscription'

export interface SavedCard {
  brand: string
  last4: string
  expMonth: number | null
  expYear: number | null
}

// Réponse de la table billing_cards (ou de sync-card), tolérante : une valeur illisible vaut « pas de
// carte à afficher » (null), jamais une erreur qui bloquerait l'espace du praticien.
export function parseSavedCard(raw: unknown): SavedCard | null {
  if (!raw || typeof raw !== 'object') return null
  const { brand, last4, exp_month, exp_year } = raw as Record<string, unknown>
  if (typeof brand !== 'string' || !brand) return null
  if (typeof last4 !== 'string' || !/^[0-9]{4}$/.test(last4)) return null
  const month = typeof exp_month === 'number' && Number.isInteger(exp_month) && exp_month >= 1 && exp_month <= 12 ? exp_month : null
  const year = typeof exp_year === 'number' && Number.isInteger(exp_year) && exp_year >= 2000 && exp_year <= 2200 ? exp_year : null
  return { brand, last4, expMonth: month, expYear: year }
}

const BRAND_LABELS: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  cartes_bancaires: 'Carte Bancaire',
  discover: 'Discover',
  diners: 'Diners Club',
  jcb: 'JCB',
  unionpay: 'UnionPay',
}

export function cardBrandLabel(brand: string): string {
  const key = brand.toLowerCase()
  if (BRAND_LABELS[key]) return BRAND_LABELS[key]
  return key ? key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ') : 'Carte'
}

// « Carte Visa •••• 4242 »
export function cardLine(card: SavedCard): string {
  return `Carte ${cardBrandLabel(card.brand)} •••• ${card.last4}`
}

// « 08/30 », ou null si l'expiration est inconnue.
export function cardExpiry(card: SavedCard): string | null {
  if (card.expMonth === null || card.expYear === null) return null
  return `${String(card.expMonth).padStart(2, '0')}/${String(card.expYear % 100).padStart(2, '0')}`
}

// Une carte expire à la fin de son dernier mois.
export function cardIsExpired(card: SavedCard, now: Date = new Date()): boolean {
  if (card.expMonth === null || card.expYear === null) return false
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth() + 1
  return card.expYear < y || (card.expYear === y && card.expMonth < m)
}

// Retour de la page d'enregistrement : /dashboard/doctor?carte=succes | annule
export type CardReturn = 'success' | 'cancelled' | null

export function cardReturnFromSearch(search: string): CardReturn {
  const v = new URLSearchParams(search).get('carte')
  return v === 'succes' ? 'success' : v === 'annule' ? 'cancelled' : null
}

export type StepState = 'done' | 'current' | 'todo'
export interface OnboardingStep { id: 'account' | 'documents' | 'card'; label: string; state: StepState }

// Les trois étapes de l'inscription d'un praticien : compte, documents, carte (facultative, 0 €).
// Le compte est forcément fait ; la première étape non faite est « en cours ».
export function onboardingSteps(i: { hasDocument: boolean; hasCard: boolean }): OnboardingStep[] {
  const flags = [true, i.hasDocument, i.hasCard]
  const labels: Array<[OnboardingStep['id'], string]> = [['account', 'Compte'], ['documents', 'Documents'], ['card', 'Carte']]
  let currentFound = false
  return labels.map(([id, label], n) => {
    if (flags[n]) return { id, label, state: 'done' as const }
    if (!currentFound) { currentFound = true; return { id, label, state: 'current' as const } }
    return { id, label, state: 'todo' as const }
  })
}

// Textes de l'enregistrement de carte (écran d'inscription, espace, profil). Les prix viennent de
// PLAN_OFFERS : ils doivent rester ceux créés dans Stripe.
export const CARD_COPY = {
  introTitle: 'Enregistrez votre carte, rien ne sera prélevé',
  introBody: "0 € aujourd'hui. Vos premiers rendez-vous sont offerts. Quand ils seront utilisés, il vous suffira de lancer l'abonnement en un clic.",
  secure: 'Paiement sécurisé par Stripe. Résiliable à tout moment.',
  saveButton: 'Enregistrer ma carte',
  changeButton: 'Modifier ma carte',
  noCardWarning: (quota: number) =>
    `Ajoutez votre carte (0 €) pour ne pas être interrompu au ${quota + 1}e rendez-vous.`,
  savedNote: (quota: number) => `Aucun prélèvement avant le ${quota + 1}e rendez-vous`,
  startButton: "Lancer mon abonnement",
  // Consentement affiché sous le bouton : c'est lui qui autorise le prélèvement.
  startConsent: (card: SavedCard) =>
    `En lançant l'abonnement, vous autorisez le prélèvement de ${PLAN_OFFERS.pro.priceHt} € par mois sur votre ${cardLine(card).toLowerCase()} et acceptez les conditions générales. Résiliable à tout moment.`,
  syncing: 'Enregistrement de votre carte…',
  savedToast: 'Carte enregistrée : rien n\'a été prélevé.',
  cancelledToast: "L'enregistrement de la carte a été annulé : rien n'a été prélevé. Vous pouvez reprendre quand vous voulez.",
} as const

// Erreurs de l'abonnement lancé sur la carte qui se règlent par la page de paiement classique.
export function needsClassicCheckout(code: string | null | undefined): boolean {
  return code === 'card_needs_action' || code === 'card_refused' || code === 'no_card'
}
