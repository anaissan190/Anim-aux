// src/pages/BookPage.tsx
import { useState, useEffect } from 'react'
import { useParams, Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useDoctor, useAnimals, useAvailabilities, useDoctorHasPro } from '@/hooks/useData'
import { useCreateAppointment, useMyWaitlistEntry, useJoinWaitlist, useLeaveWaitlist } from '@/hooks/useData'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/lib/authStore'
import { isPubliclyListed } from '@/lib/doctorVisibility'
import { classifyBookingError, BOOKING_ERROR_MESSAGES, bookingErrorAllowsAnotherSlot } from '@/lib/bookingErrors'
import Navbar from '@/components/ui/Navbar'
import BackButton from '@/components/ui/BackButton'
import AvailabilityCalendar from '@/components/appointment/AvailabilityCalendar'
import { addMinutes } from 'date-fns'
import { fr } from 'date-fns/locale'
import { formatInTimeZone } from 'date-fns-tz'
import { SPECIES_EMOJI } from '@/lib/animalSpecies'
import { getPractitionerTypesBySpecialties } from '@/lib/practitionerTypes'
import { parisDateKey, parisDayOfWeek, parisTimeString, PARIS_TZ } from '@/lib/parisTime'

type Step = 1 | 2 | 3

export default function BookPage() {
  const { doctorId } = useParams<{ doctorId: string }>()
  const { data: doctor } = useDoctor(doctorId!)
  const { data: hasPro } = useDoctorHasPro(doctorId)
  const { user } = useAuthStore()
  const { data: animals = [] } = useAnimals()
  const { data: availabilities = [] } = useAvailabilities(doctorId!)
  const createAppt = useCreateAppointment()
  const qc = useQueryClient()
  const bookingErrorKind = classifyBookingError(createAppt.error)
  // Refus de la base : le praticien n'est (plus) réservable. On relit son état tout de suite : si c'est
  // confirmé, la page bascule d'elle-même sur l'écran « n'est plus disponible à la réservation ».
  useEffect(() => {
    if (bookingErrorKind === 'doctor_unavailable') {
      qc.invalidateQueries({ queryKey: ['doctor-has-pro', doctorId] })
    }
  }, [bookingErrorKind, doctorId, qc])
  const { data: waitlistEntry } = useMyWaitlistEntry(doctorId)
  const joinWaitlist = useJoinWaitlist()
  const leaveWaitlist = useLeaveWaitlist()

  const [step, setStep] = useState<Step>(1)
  const [selectedSlot, setSelectedSlot] = useState<Date | null>(null)
  const [reason, setReason] = useState('')
  // Champ libre indépendant des puces de motif prédéfini — avant, les deux
  // étaient liés à la même variable : cliquer une puce écrasait tout texte
  // déjà tapé, et taper dans le champ libre écrasait la puce sélectionnée.
  const [details, setDetails] = useState('')
  const finalReason = [reason, details.trim()].filter(Boolean).join(' — ')
  const [animalIds, setAnimalIds] = useState<string[]>([])
  const [animalSearch, setAnimalSearch] = useState('')
  const [documents, setDocuments] = useState<{ file_name: string; file_url: string; file_type: string }[]>([])
  const [docUploading, setDocUploading] = useState(false)
  const [docError, setDocError] = useState('')

  // Envoi immédiat vers Supabase Storage dès la sélection (au lieu de garder
  // les File[] en mémoire jusqu'à la confirmation finale) : on obtient une
  // erreur claire tout de suite si l'upload échoue, plutôt qu'un échec
  // silencieux plus tard, et l'état porté entre les étapes reste léger
  // (juste l'URL/nom du fichier déjà envoyé).
  async function addDocuments(files: FileList | null) {
    if (!files || files.length === 0) return
    setDocError('')
    setDocUploading(true)
    try {
      for (const file of Array.from(files)) {
        const ext = file.name.split('.').pop()
        const path = `appointments/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
        const { error: uploadError } = await supabase.storage.from('documents').upload(path, file)
        if (uploadError) throw uploadError
        const { data: pub } = supabase.storage.from('documents').getPublicUrl(path)
        setDocuments(docs => [...docs, { file_name: file.name, file_url: pub.publicUrl, file_type: file.type }])
      }
    } catch (e: any) {
      setDocError(e.message ?? "Erreur lors de l'envoi du fichier.")
    } finally {
      setDocUploading(false)
    }
  }

  function removeDocument(index: number) {
    setDocuments(docs => docs.filter((_, i) => i !== index))
  }

  function toggleAnimal(id: string) {
    setAnimalIds(ids => ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id])
  }

  const filteredAnimals = animals.filter(a =>
    a.name.toLowerCase().includes(animalSearch.trim().toLowerCase())
  )

  // Motifs de RDV vétérinaires par défaut ("ordonnance", "urgence"...) —
  // affichés tels quels pour un vétérinaire (comportement d'origine, non
  // modifié) et en filet de sécurité si aucune spécialité n'est reconnue.
  // Pour tout autre métier (comportementaliste, toiletteur, éducateur
  // canin...), on propose ses propres prestations (practitionerTypes.ts)
  // plutôt que des motifs médicaux qui n'ont pas de sens pour lui — repéré
  // en préparant une démo à une comportementaliste, dont le premier écran
  // de réservation affichait "Renouvellement ordonnance"/"Urgence". Un
  // praticien à plusieurs métiers (depuis le 23/09/2026) propose l'union
  // de tous ses motifs, dédupliquée, plutôt que seulement le premier.
  const practitionerTypes = getPractitionerTypesBySpecialties(doctor?.specialties)
  const VET_REASONS = [
    'Consultation générale', 'Renouvellement ordonnance',
    'Bilan annuel', 'Suivi de traitement', 'Urgence',
  ]
  const REASONS = practitionerTypes.length === 0
    ? [...VET_REASONS, 'Autre']
    : [...new Set(practitionerTypes.flatMap(t =>
        t.id === 'veterinaire' ? VET_REASONS : t.services.map(s => s.name)
      )), 'Autre']

  const doctorProfile = doctor?.profiles as any
  const name = doctorProfile
    ? `${doctorProfile.first_name} ${doctorProfile.last_name}`
    : 'Praticien'

  async function confirm() {
    if (!selectedSlot || !doctorId) return
    const start = selectedSlot
    // Durée réelle du créneau choisi plutôt qu'une constante de 30 min :
    // un praticien peut configurer des créneaux de 45/60 min
    // (slot_duration_minutes par règle de disponibilité), et cette durée
    // se propage ensuite partout (agenda, export .ics, reports). Comparé en
    // heure de Paris, pas celle de l'appareil (voir src/lib/parisTime.ts) —
    // sinon un patient connecté depuis un autre fuseau se voit proposer un
    // créneau que le serveur rejette ensuite (validate_patient_appointment_slot,
    // migration 088).
    const [startHour, startMin] = parisTimeString(start).split(':').map(Number)
    const startMinutes = startHour * 60 + startMin
    const matchingRule = availabilities.find((a: any) => {
      if (a.day_of_week !== parisDayOfWeek(parisDateKey(start))) return false
      const [sh, sm] = a.start_time.split(':').map(Number)
      const [eh, em] = a.end_time.split(':').map(Number)
      const ruleStart = sh * 60 + sm
      const ruleEnd = eh * 60 + em
      return startMinutes >= ruleStart && startMinutes < ruleEnd
    })
    const end = addMinutes(start, matchingRule?.slot_duration_minutes ?? 30)
    await createAppt.mutateAsync({
      doctor_id: doctorId,
      start_at:  start.toISOString(),
      end_at:    end.toISOString(),
      reason: finalReason || undefined,
      animal_ids: animalIds.length > 0 ? animalIds : undefined,
      documents: documents.length > 0 ? documents : undefined,
    })
    setStep(3)
  }

  // Un praticien masqué (ou non vérifié) n'accepte pas de nouvelles réservations,
  // même par lien direct : la RLS laisse encore sa fiche visible à un patient qui
  // a déjà un rendez-vous avec lui (migration 126).
  if (doctor && (!isPubliclyListed(doctor) || hasPro === false) && doctor.user_id !== user?.id) return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <div className="max-w-2xl mx-auto px-4 py-16 text-center">
        <p className="text-gray-500">Ce praticien n&apos;est plus disponible à la réservation en ligne pour le moment.</p>
        <p className="text-gray-400 text-sm mt-2">Vous pouvez le contacter directement ou choisir un autre praticien.</p>
        <Link to="/search" className="btn-primary mt-4 inline-block">Retour à la recherche</Link>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <div className="max-w-2xl mx-auto px-4 py-8">

        <BackButton fallback={`/doctor/${doctorId}`} />

        {/* Fil d'Ariane médecin */}
        {doctor && (
          <div className="card p-4 flex items-center gap-3 mb-6">
            <div className="w-10 h-10 rounded-xl bg-sage-100 flex items-center justify-center text-sage-700 font-bold">
              {name[0]}
            </div>
            <div>
              <p className="font-semibold text-sm text-gray-900">{name}</p>
              <p className="text-xs text-sage-600">{doctor.specialties?.join(' · ')} · {doctor.consultation_price}€</p>
            </div>
            <Link to={`/doctor/${doctorId}`} className="ml-auto text-xs text-gray-400 hover:underline">Modifier</Link>
          </div>
        )}

        {/* Indicateur d'étape */}
        <div className="flex items-center gap-2 mb-8">
          {[
            { n: 1, label: 'Créneau' },
            { n: 2, label: 'Motif' },
            { n: 3, label: 'Confirmation' },
          ].map((s, i) => (
            <div key={s.n} className="flex items-center gap-2 flex-1">
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0
                ${step >= s.n ? 'bg-sage-500 text-white' : 'bg-gray-200 text-gray-500'}`}>
                {step > s.n ? '✓' : s.n}
              </div>
              <span className={`text-xs font-medium ${step >= s.n ? 'text-sage-600' : 'text-gray-400'}`}>
                {s.label}
              </span>
              {i < 2 && <div className={`flex-1 h-0.5 ${step > s.n ? 'bg-sage-400' : 'bg-gray-200'}`} />}
            </div>
          ))}
        </div>

        {/* ÉTAPE 1 — Choix du créneau */}
        {step === 1 && (
          <div className="card p-6">
            <h2 className="font-semibold text-gray-900 mb-5">Choisissez un créneau</h2>
            <AvailabilityCalendar
              doctorId={doctorId!}
              selected={selectedSlot}
              onSelect={setSelectedSlot}
            />

            {/* Aucun créneau qui convient tout de suite ? Le patient peut
                s'inscrire pour être prévenu dès qu'un RDV chez ce praticien
                est annulé (alerte à usage unique, voir migration 065). */}
            <div className="mt-4 pt-4 border-t border-gray-100 text-center">
              {waitlistEntry ? (
                <button onClick={() => leaveWaitlist.mutate(doctorId!)} disabled={leaveWaitlist.isPending}
                  className="text-sm text-sage-600 hover:underline">
                  🔔 Inscrit·e à la liste d'attente — se désinscrire
                </button>
              ) : (
                <button onClick={() => joinWaitlist.mutate(doctorId!)} disabled={joinWaitlist.isPending}
                  className="text-sm text-gray-500 hover:text-sage-600 transition-colors">
                  🔔 Aucun créneau qui vous convient ? Me prévenir si un créneau se libère
                </button>
              )}
            </div>

            {selectedSlot && (
              <div className="mt-5 pt-5 border-t border-gray-100 flex items-center justify-between">
                <p className="text-sm text-sage-700 font-medium">
                  ✓ {formatInTimeZone(selectedSlot, PARIS_TZ, "EEEE d MMMM 'à' HH:mm", { locale: fr })}
                </p>
                <button className="btn-primary" onClick={() => setStep(2)}>
                  Continuer →
                </button>
              </div>
            )}
          </div>
        )}

        {/* ÉTAPE 2 — Motif */}
        {step === 2 && (
          <div className="card p-6">
            <h2 className="font-semibold text-gray-900 mb-1">Motif de la consultation</h2>
            <p className="text-sm text-gray-500 mb-5">
              RDV prévu le{' '}
              <strong>{selectedSlot && formatInTimeZone(selectedSlot, PARIS_TZ, "EEEE d MMMM 'à' HH:mm", { locale: fr })}</strong>
            </p>

            {animals.length === 0 ? (
              <div className="mb-5 bg-amber-50 border border-amber-200 rounded-xl p-4 text-center">
                <p className="text-sm text-amber-800 font-medium mb-1">
                  Aucun animal enregistré
                </p>
                <p className="text-xs text-amber-700 mb-3">
                  Vous devez ajouter au moins un animal à votre profil avant de prendre rendez-vous.
                </p>
                <Link to="/dashboard/patient" className="btn-primary text-sm px-4 py-2 inline-block">
                  Ajouter un animal
                </Link>
              </div>
            ) : (
              <div className="mb-5">
                <p className="text-sm font-medium text-gray-700 mb-2">Pour quel(s) animal(aux) ? (obligatoire, plusieurs possibles)</p>
                {animals.length > 5 && (
                  <input
                    type="text"
                    value={animalSearch}
                    onChange={e => setAnimalSearch(e.target.value)}
                    placeholder="Rechercher par nom..."
                    className="input text-sm mb-2"
                  />
                )}
                {filteredAnimals.length === 0 ? (
                  <p className="text-xs text-gray-400 py-2">Aucun animal ne correspond à cette recherche.</p>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    {filteredAnimals.map(a => (
                      <button key={a.id} type="button"
                        onClick={() => toggleAnimal(a.id)}
                        className={`relative p-3 text-sm rounded-xl border text-center transition-colors
                          ${animalIds.includes(a.id) ? 'border-sage-400 bg-sage-50 text-sage-700 font-medium' : 'border-gray-200 hover:border-sage-300'}`}>
                        {animalIds.includes(a.id) && (
                          <span className="absolute top-1 right-1.5 text-sage-500 text-xs">✓</span>
                        )}
                        <span className="block text-xl mb-1">{SPECIES_EMOJI[a.species] ?? '🐾'}</span>
                        {a.name}
                      </button>
                    ))}
                  </div>
                )}
                <p className="text-xs text-gray-400 mt-2">
                  Le praticien pourra retrouver directement le dossier des animaux choisis.
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 mb-4">
              {REASONS.map(r => (
                <button key={r}
                  onClick={() => setReason(r)}
                  className={`p-3 text-sm rounded-xl border text-left transition-colors
                    ${reason === r ? 'border-sage-400 bg-sage-50 text-sage-700 font-medium' : 'border-gray-200 hover:border-sage-300'}`}>
                  {r}
                </button>
              ))}
            </div>
            <textarea value={details} onChange={e => setDetails(e.target.value)}
              className="input resize-none" rows={2}
              placeholder="Précisez si nécessaire (facultatif)..." />

            <div className="mt-5">
              <p className="text-sm font-medium text-gray-700 mb-2">Documents ou photos à joindre (facultatif)</p>
              <input type="file" disabled={docUploading}
                className="block w-full text-sm text-gray-600 cursor-pointer
                  file:mr-3 file:py-2.5 file:px-4 file:rounded-xl file:border-0
                  file:bg-sage-500 file:text-white file:text-sm file:font-medium
                  hover:file:bg-sage-600 file:cursor-pointer disabled:opacity-50"
                onChange={e => { addDocuments(e.target.files); e.target.value = '' }} />
              {docUploading && <p className="text-xs text-sage-600 mt-2">Envoi en cours...</p>}
              {docError && <p className="text-xs text-red-500 mt-2">{docError}</p>}
              {documents.length > 0 && (
                <>
                  <ul className="mt-2 space-y-1">
                    {documents.map((d, i) => (
                      <li key={i} className="flex items-center justify-between text-xs bg-gray-50 rounded-lg px-3 py-2">
                        <span className="truncate min-w-0">📄 {d.file_name}</span>
                        <button type="button" onClick={() => removeDocument(i)}
                          className="text-red-400 hover:underline ml-2 flex-shrink-0">Retirer</button>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-gray-400 mt-2">Vous pouvez cliquer à nouveau sur le bouton pour ajouter d'autres fichiers.</p>
                </>
              )}
              <p className="text-xs text-gray-400 mt-2">
                Tout document utile pour votre rendez-vous. Le praticien pourra le consulter avant le RDV.
              </p>
            </div>

            {animals.length > 0 && animalIds.length === 0 && (
              <p className="text-xs text-red-500 mt-3 text-center">Sélectionnez au moins un animal pour continuer.</p>
            )}

            <div className="flex gap-3 mt-5">
              <button className="btn-secondary flex-1" onClick={() => setStep(1)}>← Retour</button>
              <button className="btn-primary flex-1" onClick={() => setStep(3)}
                disabled={animalIds.length === 0}>
                Récapitulatif →
              </button>
            </div>
          </div>
        )}

        {/* ÉTAPE 3 — Confirmation */}
        {step === 3 && !createAppt.isSuccess && (
          <div className="card p-6">
            <h2 className="font-semibold text-gray-900 mb-5">Confirmer le rendez-vous</h2>
            <div className="bg-sage-50 rounded-xl p-4 space-y-2 mb-5">
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">Praticien</span>
                <span className="font-medium">{name}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">Spécialité</span>
                <span>{doctor?.specialties?.join(' · ')}</span>
              </div>
              {selectedSlot && (
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">Date & heure</span>
                  <span className="font-medium">
                    {formatInTimeZone(selectedSlot, PARIS_TZ, "EEEE d MMM 'à' HH:mm", { locale: fr })}
                  </span>
                </div>
              )}
              {finalReason && (
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">Motif</span>
                  <span>{finalReason}</span>
                </div>
              )}
              {animalIds.length > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">{animalIds.length > 1 ? 'Animaux' : 'Animal'}</span>
                  <span>{animals.filter(a => animalIds.includes(a.id)).map(a => a.name).join(', ')}</span>
                </div>
              )}
              {documents.length > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">Pièces jointes</span>
                  <span>{documents.length} fichier{documents.length > 1 ? 's' : ''}</span>
                </div>
              )}
              <div className="flex justify-between text-sm pt-2 border-t border-sage-200">
                <span className="text-gray-500">Tarif</span>
                <span className="font-bold text-sage-700">{doctor?.consultation_price}€</span>
              </div>
            </div>
            <div className="flex gap-3">
              <button className="btn-secondary flex-1" onClick={() => setStep(2)}>← Modifier</button>
              <button className="btn-primary flex-1" onClick={confirm} disabled={createAppt.isPending}>
                {createAppt.isPending ? 'Confirmation...' : '✓ Confirmer'}
              </button>
            </div>
            {createAppt.isError && bookingErrorKind && (
              <div className="mt-3 text-center" role="alert">
                <p className="text-red-500 text-sm">{BOOKING_ERROR_MESSAGES[bookingErrorKind]}</p>
                {bookingErrorAllowsAnotherSlot(bookingErrorKind) ? (
                  <button type="button" className="text-sage-600 text-sm font-medium underline mt-1"
                    onClick={() => { setSelectedSlot(null); setStep(1) }}>
                    ← Retour aux disponibilités
                  </button>
                ) : (
                  <Link to="/search" className="text-sage-600 text-sm font-medium underline mt-1 inline-block">
                    Retour à la recherche
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        {/* Succès */}
        {createAppt.isSuccess && (
          <div className="card p-10 text-center">
            <div className="text-5xl mb-4">🎉</div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">Rendez-vous confirmé !</h2>
            <p className="text-gray-500 text-sm mb-2">
              Votre rendez-vous avec <strong>{name}</strong> est enregistré.
            </p>
            <p className="text-gray-400 text-xs mb-6">
              Un email de confirmation vous a été envoyé.
            </p>
            <div className="flex gap-3 justify-center">
              <Link to="/dashboard/patient" className="btn-primary">Voir mes RDV</Link>
              <Link to="/search" className="btn-secondary">Retour à la recherche</Link>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
