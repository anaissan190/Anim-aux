// src/pages/MyStaysPage.tsx
// « Mes séjours » côté propriétaire (migration 138) : demandes envoyées, confirmées, refusées ou annulées.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import Navbar from '@/components/ui/Navbar'
import BackButton from '@/components/ui/BackButton'
import { useMyStays, useCancelStay } from '@/hooks/useData'
import { parisDateKey } from '@/lib/parisTime'
import { STAY_STATUS_LABEL, formatEuros } from '@/lib/stays'

const STATUS_BADGE: Record<string, string> = {
  pending: 'badge bg-amber-100 text-amber-700',
  confirmed: 'badge bg-green-100 text-green-700',
  refused: 'badge bg-red-100 text-red-700',
  cancelled: 'badge bg-gray-100 text-gray-600',
}

function frDate(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`
}

export default function MyStaysPage() {
  const { data: stays = [], isLoading } = useMyStays()
  const cancel = useCancelStay()
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const today = parisDateKey()

  async function doCancel(id: string) {
    setError('')
    try { await cancel.mutateAsync(id); setConfirmId(null) } catch (e: any) { setError(e.message ?? "Impossible d'annuler.") }
  }

  return (
    <div className="min-h-screen bg-[#FFFAF0]">
      <Navbar />
      <div className="max-w-2xl mx-auto px-4 py-8">
        <BackButton fallback="/rendez-vous" />
        <h1 className="text-2xl font-bold text-gray-900 mt-2 mb-6">Mes séjours</h1>
        {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}
        {isLoading ? <p className="text-sm text-gray-400">Chargement...</p> : stays.length === 0 ? (
          <div className="card p-10 text-center">
            <p className="text-gray-500 text-sm mb-4">Vous n&apos;avez pas encore demandé de séjour.</p>
            <Link to="/search" className="btn-primary inline-block">Trouver un praticien</Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {stays.map(s => {
              const active = s.status === 'pending' || (s.status === 'confirmed' && s.start_date > today)
              return (
                <li key={s.id} className="card p-4" data-stay={s.id}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-gray-900">{frDate(s.start_date)} → {frDate(s.end_date)}</p>
                      <p className="text-sm text-gray-500">
                        {s.animal_names.join(', ')} · {s.units} {s.unit === 'nuit' ? 'nuit' : 'jour'}{s.units > 1 ? 's' : ''} · {s.service_name}
                        {s.total_price != null && ` · ${formatEuros(s.total_price)}`}
                      </p>
                      {s.response_reason && <p className="text-sm text-gray-700 mt-2">Motif : {s.response_reason}</p>}
                    </div>
                    <span className={STATUS_BADGE[s.status]}>{STAY_STATUS_LABEL[s.status]}</span>
                  </div>
                  {active && (
                    <div className="mt-3">
                      {confirmId === s.id ? (
                        <div className="flex items-center gap-2 text-sm">
                          <span className="text-gray-600">Annuler ce séjour ?</span>
                          <button className="btn-secondary text-sm" disabled={cancel.isPending} onClick={() => doCancel(s.id)}>Oui, annuler</button>
                          <button className="text-gray-500" onClick={() => setConfirmId(null)}>Non</button>
                        </div>
                      ) : (
                        <button className="text-sm text-gray-500 hover:text-red-500" onClick={() => setConfirmId(s.id)}>Annuler ma demande</button>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
