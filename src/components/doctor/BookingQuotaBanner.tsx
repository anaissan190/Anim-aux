// src/components/doctor/BookingQuotaBanner.tsx
// Bandeau de « Mon espace » : rendez-vous offerts (migration 139). Rassure pendant l'essai, prévient
// quand il ne reste que quelques rendez-vous, explique la suspension des nouvelles réservations une fois
// le quota atteint. Rien pour un abonné. Dans l'application native, jamais d'invitation à s'abonner.
import { Link } from 'react-router-dom'
import { useDoctorQuota } from '@/hooks/useData'
import { canSellSubscriptions } from '@/lib/nativeApp'
import { quotaKind, quotaMessage, quotaProgress } from '@/lib/bookingQuota'

export default function BookingQuotaBanner({ doctorId }: { doctorId?: string }) {
  const { data: state } = useDoctorQuota(doctorId)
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
  const barTrack = kind === 'exhausted' ? 'bg-white/30' : 'bg-sage-100'
  const barFill = kind === 'exhausted' ? 'bg-white' : 'bg-sage-500'

  return (
    <div className={`rounded-2xl p-4 sm:p-5 mb-6 flex flex-wrap items-center gap-4 ${tone}`} data-testid="booking-quota-banner" data-kind={kind}>
      <div className="flex-1 min-w-[220px]">
        <h2 className="font-semibold">{message.title}</h2>
        <p className="text-sm mt-1 opacity-90 leading-relaxed">{message.body}</p>
        <div className={`h-2 rounded-full mt-3 overflow-hidden ${barTrack}`} role="progressbar"
          aria-label="Rendez-vous offerts utilisés" aria-valuenow={state.used} aria-valuemin={0} aria-valuemax={state.quota}>
          <div className={`h-full rounded-full ${barFill}`} style={{ width: `${quotaProgress(state)}%` }} />
        </div>
      </div>
      {canSell && kind !== 'trial' && (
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
