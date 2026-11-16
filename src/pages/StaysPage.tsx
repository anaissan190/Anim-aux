// src/pages/StaysPage.tsx
// « Séjours » côté praticien (migration 138) : capacité d'accueil et horaires, calendrier d'occupation,
// demandes de séjour à valider. Le choix « à la prestation / à la journée / à la nuit » se fait tarif par
// tarif dans l'onglet Tarifs : tout praticien peut proposer des séjours, quel que soit son métier.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Navbar from '@/components/ui/Navbar'
import BackButton from '@/components/ui/BackButton'
import StayCalendar from '@/components/stays/StayCalendar'
import {
  useCurrentDoctor, useDoctorHasPro, useDoctorStaySettings, useSaveStaySettings, useStayOccupancy, useDoctorStays, useRespondStay,
} from '@/hooks/useData'
import type { Stay } from '@/hooks/useData'
import { addDaysToDateKey, parisDateKey } from '@/lib/parisTime'
import { DEFAULT_STAY_SETTINGS, STAY_STATUS_LABEL, formatEuros, validateStaySettings, type StaySettings } from '@/lib/stays'

function frDate(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`
}

function StayRow({ stay, name, phone, onAccept, onRefuse, busy }: {
  stay: Stay; name: string; phone?: string | null; onAccept?: () => void; onRefuse?: (reason: string) => void; busy: boolean
}) {
  const [refusing, setRefusing] = useState(false)
  const [reason, setReason] = useState('')
  return (
    <li className="card p-4" data-stay={stay.id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-gray-900">{name} · {stay.animal_names.join(', ')}</p>
          <p className="text-sm text-gray-500">
            {frDate(stay.start_date)} → {frDate(stay.end_date)} · {stay.units} {stay.unit === 'nuit' ? 'nuit' : 'jour'}{stay.units > 1 ? 's' : ''} · {stay.service_name}
            {stay.total_price != null && ` · ${formatEuros(stay.total_price)}`}
          </p>
          {phone && <a href={`tel:${phone}`} className="text-xs text-sage-600">📞 {phone}</a>}
          {stay.message && <p className="text-sm text-gray-700 mt-2 bg-sand-50 rounded-lg px-3 py-2">« {stay.message} »</p>}
        </div>
        <span className="badge bg-gray-100 text-gray-600">{STAY_STATUS_LABEL[stay.status]}</span>
      </div>
      {(onAccept || onRefuse) && (
        <div className="mt-3">
          {refusing ? (
            <div className="space-y-2">
              <input className="input text-sm" placeholder="Motif (facultatif, transmis au client)" value={reason} onChange={e => setReason(e.target.value)} />
              <div className="flex gap-2">
                <button className="btn-secondary text-sm" disabled={busy} onClick={() => onRefuse?.(reason)}>Confirmer le refus</button>
                <button className="text-sm text-gray-500" onClick={() => setRefusing(false)}>Annuler</button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              {onAccept && <button className="btn-primary text-sm" disabled={busy} onClick={onAccept}>Accepter</button>}
              {onRefuse && <button className="btn-secondary text-sm" disabled={busy} onClick={() => setRefusing(true)}>
                {stay.status === 'confirmed' ? 'Annuler ce séjour' : 'Refuser'}
              </button>}
            </div>
          )}
        </div>
      )}
    </li>
  )
}

export default function StaysPage() {
  const { data: doctor } = useCurrentDoctor()
  const { data: hasPro } = useDoctorHasPro(doctor?.id)
  const { data: saved } = useDoctorStaySettings(doctor?.id)
  const saveSettings = useSaveStaySettings()
  const respond = useRespondStay()
  const today = parisDateKey()
  const { data: occupancy = {} } = useStayOccupancy(doctor?.id, today, addDaysToDateKey(today, 365))
  const { data: stays = [] } = useDoctorStays(doctor?.id)

  const [form, setForm] = useState<StaySettings>(DEFAULT_STAY_SETTINGS)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { if (saved) setForm({ ...saved.settings, arrival_from: saved.settings.arrival_from.slice(0, 5), arrival_to: saved.settings.arrival_to.slice(0, 5), departure_from: saved.settings.departure_from.slice(0, 5), departure_to: saved.settings.departure_to.slice(0, 5) }) }, [saved])

  const problem = validateStaySettings(form)
  const pending = stays.filter(s => s.status === 'pending')
  const upcoming = stays.filter(s => s.status === 'confirmed' && s.end_date >= today)
  const others = stays.filter(s => !pending.includes(s) && !upcoming.includes(s)).slice(-20).reverse()

  async function save() {
    if (!doctor || problem) return
    setNotice(''); setError('')
    try {
      await saveSettings.mutateAsync({ doctorId: doctor.id, settings: form })
      setNotice('Réglages enregistrés.')
    } catch (e: any) { setError(e.message ?? "Erreur d'enregistrement.") }
  }

  async function answer(stayId: string, accept: boolean, reason?: string) {
    setNotice(''); setError('')
    try {
      await respond.mutateAsync({ stayId, accept, reason })
      setNotice(accept ? 'Séjour confirmé : le client est prévenu.' : 'Le client est prévenu.')
    } catch (e: any) { setError(e.message ?? 'Erreur.') }
  }

  const nameOf = (s: (typeof stays)[number]) => `${s.profiles?.first_name ?? ''} ${s.profiles?.last_name ?? ''}`.trim() || 'Client'

  return (
    <div className="min-h-screen bg-[#FFFAF0]">
      <Navbar />
      <div className="max-w-5xl mx-auto px-4 py-8">
        <BackButton fallback="/dashboard/doctor?tab=tarifs" />
        <h1 className="text-2xl font-bold text-gray-900 mt-2">Séjours et occupation</h1>
        <p className="text-sm text-gray-500 mb-6">
          Réglez votre capacité d&apos;accueil, puis suivez le remplissage jour par jour. Un tarif devient réservable par séjour
          quand vous le facturez « à la journée » ou « à la nuit » dans l&apos;onglet <Link to="/dashboard/doctor?tab=tarifs" className="text-sage-600 underline">Tarifs</Link>.
        </p>

        {hasPro === false && (
          <p className="rounded-2xl border border-sage-100 bg-sage-50 p-4 text-sm text-sage-800 mb-6">
            Les séjours en ligne font partie de l&apos;abonnement. <Link to="/abonnement" className="underline">Voir les formules</Link>.
          </p>
        )}
        {saved && !saved.saved && (
          <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 mb-6">
            Votre capacité n&apos;est pas encore enregistrée : tant que ce n&apos;est pas fait, vos tarifs au jour ou à la nuit ne sont pas réservables.
          </p>
        )}
        {notice && <p role="status" className="text-sm text-sage-700 bg-sage-50 border border-sage-100 rounded-xl px-4 py-2 mb-4">{notice}</p>}
        {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}

        <div className="grid md:grid-cols-2 gap-6 items-start">
          <div className="card p-5 space-y-4">
            <h2 className="font-semibold text-gray-900">Réglages</h2>
            <div>
              <label htmlFor="stay-capacity" className="block text-sm font-medium text-gray-700 mb-1">Nombre d&apos;animaux accueillis par jour ou par nuit</label>
              <input id="stay-capacity" type="number" min={1} max={500} className="input" value={form.capacity}
                onChange={e => setForm(f => ({ ...f, capacity: Number(e.target.value) }))} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              {([['arrival_from', 'Arrivées dès'], ['arrival_to', "Arrivées jusqu'à"], ['departure_from', 'Départs dès'], ['departure_to', "Départs jusqu'à"]] as const).map(([key, label]) => (
                <div key={key}>
                  <label htmlFor={`stay-${key}`} className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
                  <input id={`stay-${key}`} type="time" className="input" value={form[key]}
                    onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} />
                </div>
              ))}
            </div>
            {problem && <p className="text-xs text-red-600">{problem}</p>}
            <button className="btn-primary" disabled={!!problem || saveSettings.isPending || !doctor} onClick={save}>
              {saveSettings.isPending ? 'Enregistrement…' : 'Enregistrer'}
            </button>
            <p className="text-xs text-gray-500">Les séjours se valident à la main : le client n&apos;est confirmé que lorsque vous acceptez sa demande.</p>
          </div>

          <div>
            <StayCalendar readOnly capacity={form.capacity} occupancy={occupancy} />
          </div>
        </div>

        <h2 className="font-semibold text-gray-900 mt-8 mb-3">Demandes à valider ({pending.length})</h2>
        {pending.length === 0 ? <p className="text-sm text-gray-500">Aucune demande en attente.</p> : (
          <ul className="space-y-3">
            {pending.map(s => (
              <StayRow key={s.id} stay={s} name={nameOf(s)} phone={s.profiles?.phone} busy={respond.isPending}
                onAccept={() => answer(s.id, true)} onRefuse={reason => answer(s.id, false, reason)} />
            ))}
          </ul>
        )}

        <h2 className="font-semibold text-gray-900 mt-8 mb-3">Séjours confirmés à venir ({upcoming.length})</h2>
        {upcoming.length === 0 ? <p className="text-sm text-gray-500">Aucun séjour confirmé à venir.</p> : (
          <ul className="space-y-3">
            {upcoming.map(s => (
              <StayRow key={s.id} stay={s} name={nameOf(s)} phone={s.profiles?.phone} busy={respond.isPending}
                onRefuse={reason => answer(s.id, false, reason)} />
            ))}
          </ul>
        )}

        {others.length > 0 && (
          <>
            <h2 className="font-semibold text-gray-900 mt-8 mb-3">Historique</h2>
            <ul className="space-y-3">{others.map(s => <StayRow key={s.id} stay={s} name={nameOf(s)} busy={false} />)}</ul>
          </>
        )}
      </div>
    </div>
  )
}
