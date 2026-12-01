// src/components/doctor/CardOnFileBox.tsx
// Enregistrement de la carte du praticien (migration 141). Rien n'est prélevé : la carte sert à lancer
// l'abonnement d'un clic quand les rendez-vous offerts sont utilisés.
//  - variant « onboarding » : étape 3 de l'inscription (message d'accueil complet) ;
//  - variant « default »    : dans « Mon espace » et le profil (avertissement discret sans carte).
// Jamais dans l'application native (règles des stores : aucun écran de paiement), ni pendant le
// pré-lancement, ni pour un abonné (sa carte se gère sur le portail Stripe).
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useLaunchSettings, useMyCard, useStartCardSetup, useSyncCard } from '@/hooks/useData'
import { canSellSubscriptions } from '@/lib/nativeApp'
import { DEFAULT_BOOKING_QUOTA, type QuotaState } from '@/lib/bookingQuota'
import { CARD_COPY, cardExpiry, cardIsExpired, cardLine, cardReturnFromSearch } from '@/lib/cardOnFile'

interface Props {
  variant: 'onboarding' | 'default'
  quota?: QuotaState | null
  // Sur fond sombre (bandeau « quota épuisé ») : la carte reste dans un encadré blanc lisible.
  className?: string
}

export default function CardOnFileBox({ variant, quota, className = '' }: Props) {
  const { data: launch } = useLaunchSettings()
  const { data: card, isLoading } = useMyCard()
  const startSetup = useStartCardSetup()

  if (!canSellSubscriptions()) return null
  if (launch?.phase === 'prelaunch') return null
  if (quota?.paid) return null
  if (isLoading) return null

  const total = quota?.quota ?? DEFAULT_BOOKING_QUOTA
  const goToSetup = () => startSetup.mutate(undefined, { onSuccess: url => { window.location.assign(url) } })
  const busy = startSetup.isPending
  const error = startSetup.error as Error | null

  if (card) {
    const expiry = cardExpiry(card)
    const expired = cardIsExpired(card)
    return (
      <div className={`rounded-xl bg-white border border-sage-200 text-gray-800 p-3 ${className}`} data-testid="card-on-file" data-state={expired ? 'expired' : 'saved'}>
        <div className="flex items-center gap-3">
          <span className="h-6 w-9 rounded bg-sage-600 shrink-0" aria-hidden="true" />
          <div className="flex-1 min-w-0 text-sm">
            <p className="font-medium">{cardLine(card)}{expiry ? <span className="text-gray-500 font-normal"> · expire {expiry}</span> : null}</p>
            <p className={`text-xs ${expired ? 'text-amber-700' : 'text-gray-500'}`}>
              {expired ? "Cette carte a expiré : remplacez-la pour pouvoir lancer l'abonnement." : CARD_COPY.savedNote(total)}
            </p>
          </div>
          <button type="button" onClick={goToSetup} disabled={busy}
            className="text-xs text-sage-700 underline underline-offset-2 hover:text-sage-900 whitespace-nowrap disabled:opacity-60">
            {busy ? 'Ouverture…' : CARD_COPY.changeButton}
          </button>
        </div>
        {error && <p role="alert" className="text-xs text-red-600 mt-2">{error.message}</p>}
      </div>
    )
  }

  return (
    <div className={`rounded-xl p-3 text-sm ${variant === 'onboarding' ? 'bg-sage-50 border border-sage-100 text-sage-900' : 'bg-amber-50 border border-amber-200 text-amber-900'} ${className}`}
      data-testid="card-missing">
      {variant === 'onboarding' ? (
        <>
          <p className="font-semibold">{CARD_COPY.introTitle}</p>
          <p className="mt-1 leading-relaxed">{CARD_COPY.introBody}</p>
          <p className="mt-2 text-xs text-sage-700">{CARD_COPY.secure}</p>
        </>
      ) : (
        <p><span className="font-medium">{CARD_COPY.noCardWarning(total)}</span></p>
      )}
      <button type="button" onClick={goToSetup} disabled={busy} className="btn-primary text-sm mt-3 disabled:opacity-60">
        {busy ? 'Ouverture…' : CARD_COPY.saveButton}
      </button>
      {error && <p role="alert" className="text-xs text-red-600 mt-2">{error.message}</p>}
    </div>
  )
}

// Retour de la page d'enregistrement (?carte=succes | annule) : recopie la carte puis informe. Retire le
// paramètre de l'adresse pour qu'un rechargement ne relance rien.
type Notice = 'syncing' | 'saved' | 'cancelled' | 'error'

export function CardReturnNotice() {
  const [searchParams, setSearchParams] = useSearchParams()
  const returned = cardReturnFromSearch(`?${searchParams.toString()}`)
  const sync = useSyncCard()
  const [notice, setNotice] = useState<Notice | null>(null)
  const [message, setMessage] = useState('')
  const handled = useRef(false)

  useEffect(() => {
    if (!returned || handled.current) return
    handled.current = true
    const next = new URLSearchParams(searchParams)
    next.delete('carte')
    setSearchParams(next, { replace: true })
    if (returned === 'cancelled') { setNotice('cancelled'); return }
    setNotice('syncing')
    sync.mutate(undefined, {
      onSuccess: () => setNotice('saved'),
      onError: (e: Error) => { setNotice('error'); setMessage(e.message) },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returned])

  if (!notice) return null
  const text = notice === 'syncing' ? CARD_COPY.syncing
    : notice === 'saved' ? CARD_COPY.savedToast
    : notice === 'cancelled' ? CARD_COPY.cancelledToast
    : message
  const tone = notice === 'error' ? 'bg-red-50 border-red-200 text-red-800'
    : notice === 'saved' ? 'bg-moss-50 border-moss-100 text-moss-800'
    : 'bg-sage-50 border-sage-100 text-sage-800'
  return (
    <div role="status" data-testid="card-return-notice" data-notice={notice} className={`rounded-2xl border p-4 text-sm mb-6 ${tone}`}>
      {notice === 'saved' ? `✓ ${text}` : text}
    </div>
  )
}
