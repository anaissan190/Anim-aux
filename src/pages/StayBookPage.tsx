// src/pages/StayBookPage.tsx
// Réserver un séjour de date à date (crèche, pension, garde) chez un praticien : le propriétaire choisit un
// tarif au jour ou à la nuit, ses animaux et ses dates ; le praticien valide la demande (migration 138).
// Aucun paiement en ligne : le règlement se fait sur place.
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import Navbar from '@/components/ui/Navbar'
import BackButton from '@/components/ui/BackButton'
import StayCalendar from '@/components/stays/StayCalendar'
import {
  useDoctor, useAnimals, useStayOffers, useDoctorStaySettings, useStayOccupancy, useRequestStay,
} from '@/hooks/useData'
import { SPECIES_EMOJI } from '@/lib/animalSpecies'
import { addDaysToDateKey, parisDateKey } from '@/lib/parisTime'
import {
  MAX_STAY_ANIMALS, MAX_STAY_UNITS, formatEuros, formatServicePrice, formatTimeRange, stayTotal, stayUnits, type PickState,
} from '@/lib/stays'

const WEEKDAY = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.']
function frDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d, 12))
  return `${WEEKDAY[date.getUTCDay()]} ${d}/${String(m).padStart(2, '0')}`
}

export default function StayBookPage() {
  const { doctorId } = useParams<{ doctorId: string }>()
  const { data: doctor } = useDoctor(doctorId!)
  const { data: offers = [], isLoading: offersLoading } = useStayOffers(doctorId)
  const { data: stay } = useDoctorStaySettings(doctorId)
  const { data: animals = [] } = useAnimals()
  const requestStay = useRequestStay()

  const today = parisDateKey()
  const { data: occupancy = {} } = useStayOccupancy(doctorId, today, addDaysToDateKey(today, 365))

  const [offerId, setOfferId] = useState<string | null>(null)
  const [animalIds, setAnimalIds] = useState<string[]>([])
  const [range, setRange] = useState<PickState>({ start: null, end: null })
  const [message, setMessage] = useState('')
  const [done, setDone] = useState(false)

  const offer = useMemo(() => offers.find(o => o.id === offerId) ?? (offers.length === 1 ? offers[0] : null), [offers, offerId])
  const profile = doctor?.profiles as any
  const doctorName = profile ? `${profile.first_name} ${profile.last_name}` : 'ce praticien'
  const settings = stay?.settings
  const units = offer ? stayUnits(offer.billing_unit, range.start, range.end) : null
  const total = offer && units ? stayTotal(offer.price, units, animalIds.length) : null
  const unitWord = offer?.billing_unit === 'nuit' ? 'nuit' : 'jour'
  const canSubmit = !!offer && !!range.start && !!range.end && units != null && units <= MAX_STAY_UNITS
    && animalIds.length >= 1 && animalIds.length <= MAX_STAY_ANIMALS && !requestStay.isPending

  function toggleAnimal(id: string) {
    setAnimalIds(ids => ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id])
  }

  function submit() {
    if (!canSubmit || !offer || !doctorId || !range.start || !range.end) return
    requestStay.mutate(
      { doctorId, serviceId: offer.id, animalIds, start: range.start, end: range.end, message },
      { onSuccess: () => setDone(true) },
    )
  }

  if (done) {
    return (
      <div className="min-h-screen bg-[#FFFAF0]">
        <Navbar />
        <div className="max-w-md mx-auto px-4 py-16">
          <div className="card p-8 text-center" data-testid="stay-sent">
            <div className="text-5xl mb-4">📨</div>
            <h1 className="text-xl font-bold text-gray-900 mb-2">Demande envoyée</h1>
            <p className="text-sm text-gray-500 mb-6">
              {doctorName} va examiner votre demande de séjour du {range.start && frDay(range.start)} au {range.end && frDay(range.end)}.
              Vous serez prévenu dès sa réponse. Rien n&apos;est à payer en ligne.
            </p>
            <Link to="/mes-sejours" className="btn-primary inline-block">Voir mes séjours</Link>
          </div>
        </div>
      </div>
    )
  }

  if (!offersLoading && offers.length === 0) {
    return (
      <div className="min-h-screen bg-[#FFFAF0]">
        <Navbar />
        <div className="max-w-md mx-auto px-4 py-16 text-center">
          <p className="text-gray-500 mb-4">{doctorName} ne propose pas de réservation de séjour en ligne pour le moment.</p>
          <Link to={`/doctor/${doctorId}`} className="btn-secondary inline-block">Retour à la fiche</Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#FFFAF0]">
      <Navbar />
      <div className="max-w-5xl mx-auto px-4 py-8">
        <BackButton fallback={`/doctor/${doctorId}`} />
        <h1 className="text-2xl font-bold text-gray-900 mt-2">Réserver un séjour</h1>
        <p className="text-sm text-gray-500 mb-6">Chez {doctorName} · {doctor?.city ?? ''}</p>

        <div className="grid md:grid-cols-2 gap-6 items-start">
          <div className="space-y-4">
            {offers.length > 1 && (
              <fieldset className="card p-4">
                <legend className="text-sm font-semibold text-gray-900 px-1">Quelle formule ?</legend>
                <div className="space-y-2 mt-2">
                  {offers.map(o => (
                    <label key={o.id} className={`flex items-center justify-between gap-3 rounded-xl border-2 p-3 cursor-pointer
                      ${offer?.id === o.id ? 'border-sage-500 bg-sage-50' : 'border-sand-200'}`}>
                      <span className="flex items-center gap-2 text-sm">
                        <input type="radio" name="offer" checked={offer?.id === o.id}
                          onChange={() => { setOfferId(o.id); setRange({ start: null, end: null }) }} />
                        {o.name}
                      </span>
                      <span className="text-sm font-semibold text-sage-600">{formatServicePrice(o)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {offer && settings ? (
              <>
                <StayCalendar capacity={settings.capacity} occupancy={occupancy} unit={offer.billing_unit}
                  animals={Math.max(1, animalIds.length)} start={range.start} end={range.end} onChange={setRange} />
                <p className="text-xs text-gray-500">
                  Choisissez le jour d&apos;arrivée puis le jour de départ.
                  {offer.billing_unit === 'jour' && ' Pour une seule journée, touchez deux fois le même jour.'}
                </p>
              </>
            ) : offers.length > 1 ? (
              <p className="text-sm text-gray-500">Choisissez d&apos;abord une formule pour voir les dates.</p>
            ) : null}
          </div>

          <div className="card p-5 space-y-5">
            <h2 className="font-semibold text-gray-900">Votre séjour</h2>

            {animals.length === 0 ? (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-center">
                <p className="text-sm text-amber-800 font-medium mb-2">Aucun animal enregistré</p>
                <Link to="/dashboard/patient" className="btn-primary text-sm px-4 py-2 inline-block">Ajouter un animal</Link>
              </div>
            ) : (
              <div>
                <p className="text-sm font-medium text-gray-700 mb-2">Quel(s) animal(aux) ?</p>
                <div className="grid grid-cols-3 gap-2">
                  {animals.map(a => (
                    <button key={a.id} type="button" onClick={() => toggleAnimal(a.id)} aria-pressed={animalIds.includes(a.id)}
                      className={`p-3 text-sm rounded-xl border text-center transition-colors
                        ${animalIds.includes(a.id) ? 'border-sage-400 bg-sage-50 text-sage-700 font-medium' : 'border-gray-200 hover:border-sage-300'}`}>
                      <span className="block text-xl mb-1">{SPECIES_EMOJI[a.species] ?? '🐾'}</span>
                      {a.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="font-medium text-gray-700 mb-1">Arrivée</p>
                <p className="rounded-xl border border-sand-200 px-3 py-2.5">
                  {range.start ? frDay(range.start) : '—'}
                  {range.start && settings && <span className="block text-xs text-gray-500">{formatTimeRange(settings.arrival_from, settings.arrival_to)}</span>}
                </p>
              </div>
              <div>
                <p className="font-medium text-gray-700 mb-1">Départ</p>
                <p className="rounded-xl border border-sand-200 px-3 py-2.5">
                  {range.end ? frDay(range.end) : '—'}
                  {range.end && settings && <span className="block text-xs text-gray-500">{formatTimeRange(settings.departure_from, settings.departure_to)}</span>}
                </p>
              </div>
            </div>

            {offer && units != null && (
              <div className="text-sm" data-testid="stay-summary">
                <div className="flex justify-between py-1.5 border-b border-sand-200">
                  <span>{units} {unitWord}{units > 1 ? 's' : ''}{animalIds.length > 1 ? ` × ${animalIds.length} animaux` : ''}{offer.price != null ? ` × ${formatEuros(offer.price)}` : ''}</span>
                  <span>{total != null ? formatEuros(total) : 'Prix sur demande'}</span>
                </div>
                {total != null && (
                  <div className="flex justify-between items-baseline pt-3">
                    <span className="text-gray-500">Total estimé</span>
                    <b className="font-serif text-2xl text-sage-600">{formatEuros(total)}</b>
                  </div>
                )}
                {units > MAX_STAY_UNITS && <p className="text-xs text-red-600 mt-2">Un séjour est limité à {MAX_STAY_UNITS} jours ou nuits.</p>}
              </div>
            )}

            <div>
              <label htmlFor="stay-message" className="block text-sm font-medium text-gray-700 mb-1">Message (facultatif)</label>
              <textarea id="stay-message" className="input" rows={3} maxLength={1000} value={message}
                onChange={e => setMessage(e.target.value)} placeholder="Allergie, traitement, habitudes…" />
            </div>

            {requestStay.error && <p role="alert" className="text-sm text-red-600">{(requestStay.error as Error).message}</p>}
            <button type="button" className="btn-primary w-full disabled:opacity-50" disabled={!canSubmit} onClick={submit}>
              {requestStay.isPending ? 'Envoi…' : 'Envoyer ma demande de séjour'}
            </button>
            <p className="text-xs text-gray-500">
              Aucun paiement en ligne : {doctorName} confirme votre demande, puis vous réglez sur place.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
