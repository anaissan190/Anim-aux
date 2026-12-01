// src/components/doctor/BookingQuotaBanner.tsx
// Bandeau de « Mon espace » : rendez-vous offerts (migration 139). Rassure pendant l'essai, prévient
// quand il ne reste que quelques rendez-vous, explique la suspension des nouvelles réservations une fois
// le quota atteint. Rien pour un abonné. Dans l'application native, jamais d'invitation à s'abonner.
//
// Carte enregistrée dès l'inscription (migration 141) : le bandeau montre la carte (ou invite à
// l'enregistrer, 0 €) et, une fois le quota atteint, propose « Lancer mon abonnement » d'un clic sur cette
// carte. Si la banque refuse ou demande une validation, on renvoie vers la page de paiement classique.
import { Link } from 'react-router-dom'
import { useDoctorQuota, useMyCard, useStartSubscriptionWithCard } from '@/hooks/useData'
import { canSellSubscriptions } from '@/lib/nativeApp'
import { quotaKind, quotaMessage, quotaProgress, type QuotaKind, type QuotaState } from '@/lib/bookingQuota'
import { CARD_COPY, needsClassicCheckout } from '@/lib/cardOnFile'
import CardOnFileBox from '@/components/doctor/CardOnFileBox'

// Jusqu'à 20 rendez-vous offerts : une pastille par rendez-vous ; au-delà, une simple barre.
const MAX_DOTS = 20

function QuotaMeter({ state, kind }: { state: QuotaState; kind: QuotaKind }) {
  const exhausted = kind === 'exhausted'
  const aria = {
    role: 'progressbar' as const, 'aria-label': 'Rendez-vous offerts utilisés',
    'aria-valuenow': state.used, 'aria-valuemin': 0, 'aria-valuemax': state.quota,
  }
  if (state.quota <= MAX_DOTS) {
    const filled = exhausted ? 'bg-white border-white' : 'bg-sage-600 border-sage-600'
    const empty = exhausted ? 'bg-white/20 border-white/40' : 'bg-sage-100 border-sage-200'
    return (
      <div className="flex flex-wrap gap-1.5 mt-3" {...aria}>
        {Array.from({ length: state.quota }, (_, n) => (
          <span key={n} className={`h-4 w-4 rounded-full border ${n < state.used ? filled : empty}`} />
        ))}
      </div>
    )
  }
  return (
    <div className={`h-2 rounded-full mt-3 overflow-hidden ${exhausted ? 'bg-white/30' : 'bg-sage-100'}`} {...aria}>
      <div className={`h-full rounded-full ${exhausted ? 'bg-white' : 'bg-sage-500'}`} style={{ width: `${quotaProgress(state)}%` }} />
    </div>
  )
}

export default function BookingQuotaBanner({ doctorId }: { doctorId?: string }) {
  const { data: state } = useDoctorQuota(doctorId)
  const { data: card } = useMyCard()
  const startSubscription = useStartSubscriptionWithCard()
  if (!state) return null
  const canSell = canSellSubscriptions()
  const message = quotaMessage(state, canSell)
  if (!message) return null

  const kind = quotaKind(state)
  const tone = kind === 'exhausted'
    ? 'bg-sage-600 text-white'
    : kind === 'warning'
      ? 'bg-sage-50 border border-sage-200 text-sage-900'
      : 'bg-white border border-sand-200 text-gray-800'

  // Une fois le quota atteint avec une carte enregistrée : l'abonnement se lance d'un clic.
  const oneClick = canSell && kind === 'exhausted' && !!card
  const startError = startSubscription.error as (Error & { code?: string }) | null
  const startWithCard = () => startSubscription.mutate(undefined, {
    // Rechargement complet : /abonnement attend alors la confirmation de Stripe pour activer l'offre.
    onSuccess: () => { window.location.assign('/abonnement?paiement=succes') },
  })

  return (
    <div className={`rounded-2xl p-4 sm:p-5 mb-6 flex flex-wrap items-center gap-4 ${tone}`} data-testid="booking-quota-banner" data-kind={kind}>
      <div className="flex-1 min-w-[220px]">
        <h2 className="font-semibold">{message.title}</h2>
        <p className="text-sm mt-1 opacity-90 leading-relaxed">{message.body}</p>
        <QuotaMeter state={state} kind={kind} />
        {canSell && (kind !== 'exhausted' || card) && <CardOnFileBox variant="default" quota={state} className="mt-3" />}
        {oneClick && card && (
          <p className="text-xs mt-3 opacity-90 leading-relaxed" data-testid="start-consent">{CARD_COPY.startConsent(card)}</p>
        )}
        {oneClick && startError && (
          <div role="alert" className="text-sm mt-3 rounded-lg bg-white text-red-700 px-3 py-2">
            {startError.message}
            {needsClassicCheckout(startError.code) && (
              <> <Link to="/abonnement" className="underline font-medium">Continuer vers le paiement</Link></>
            )}
          </div>
        )}
      </div>
      {oneClick ? (
        <button type="button" onClick={startWithCard} disabled={startSubscription.isPending}
          className="bg-white text-sage-700 font-semibold text-sm px-5 py-2.5 rounded-full hover:bg-sage-50 transition-colors whitespace-nowrap disabled:opacity-60">
          {startSubscription.isPending ? 'Lancement…' : CARD_COPY.startButton}
        </button>
      ) : canSell && kind !== 'trial' && (
        <Link to="/abonnement"
          className={kind === 'exhausted'
            ? 'bg-white text-sage-700 font-semibold text-sm px-5 py-2.5 rounded-full hover:bg-sage-50 transition-colors whitespace-nowrap'
            : 'btn-primary text-sm whitespace-nowrap'}>
          Voir l&apos;abonnement
        </Link>
      )}
    </div>
  )
}
