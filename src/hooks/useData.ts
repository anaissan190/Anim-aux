// src/hooks/useData.ts
import { useEffect, useRef } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/lib/authStore'
import { isCareLinkAppointment } from '@/lib/careLink'
import { documentStoragePath } from '@/lib/storageUrls'
import { removeStoredFiles } from '@/lib/storageCleanup'
import type { SearchFilters, AppointmentStatus } from '@/types'
import { addMinutes } from 'date-fns'
import { geocodeAddress } from '@/lib/geo'
import { generateAvailableSlots } from '@/lib/slots'
import { parseQuotaState, DEFAULT_BOOKING_QUOTA } from '@/lib/bookingQuota'
import { parseSavedCard } from '@/lib/cardOnFile'
import { DEFAULT_STAY_SETTINGS, type BillingUnit, type StaySettings, type StayStatus, type StayUnit } from '@/lib/stays'
import {
  DEFAULT_LAUNCH_SETTINGS, parseLaunchSettings, parseThreshold, isIntendedPlan,
  type LaunchSettings, type IntendedPlan, type PrelaunchRow,
} from '@/lib/prelaunch'
import { findNextAvailableSlot } from '@/lib/nextSlot'
import { urlBase64ToUint8Array } from '@/lib/pushNotifications'
import { matchesAnySpecialty } from '@/lib/doctorSearch'
import { billingErrorMessage, type SubscriptionRow } from '@/lib/subscription'
import { quoteErrorMessage, type QuoteInput, type QuoteStatus } from '@/lib/cabinetQuote'
import { parisDateKey, parisDayOfWeek, parisTimeToUtc } from '@/lib/parisTime'

export function useDoctors(filters: SearchFilters = {}, enabled: boolean = true) {
  return useQuery({
    queryKey: ['doctors', filters],
    queryFn: async () => {
      // Un praticien membre d'un cabinet ne doit pas apparaître comme
      // résultat individuel — on ne doit le trouver qu'en passant par la
      // fiche du cabinet (voir get_clinic_member_doctor_ids, migration 044).
      const { data: clinicMembers, error: clinicMembersError } = await supabase.rpc('get_clinic_member_doctor_ids')
      if (clinicMembersError) console.error('get_clinic_member_doctor_ids error', clinicMembersError)
      const excludedIds = new Set((clinicMembers ?? []).map((m: any) => m.doctor_id))

      let q = supabase
        .from('doctors')
        // Colonnes explicites plutôt que "*" : verification_rejected_reason
        // (motif de rejet admin, potentiellement diffamatoire) n'est plus
        // lisible que par le praticien concerné (get_my_verification_rejected_reason,
        // migration 088) — un select('*') sur cette liste de recherche
        // publique échouerait entièrement (permission refusée) si la colonne
        // n'est pas explicitement exclue.
        .select('id, user_id, specialties, rpps_number, bio, consultation_price, address, city, lat, lng, is_verified, average_rating, review_count, created_at, updated_at, accepted_species, home_visit, verification_status, profiles!doctors_user_id_profiles_fkey(first_name, last_name, avatar_url)')
        // Un praticien dont le dossier de vérification n'est pas validé
        // (documents en attente ou rejetés) reste invisible du public,
        // même s'il peut déjà utiliser son tableau de bord — voir
        // DoctorPage.tsx pour la même règle appliquée à la fiche directe.
        .eq('verification_status', 'verified')
        // Interrupteur « Apparaître dans la recherche » (migration 126). Filtré
        // explicitement : la RLS laisse encore passer un praticien masqué à un
        // patient qui a un rendez-vous avec lui.
        .eq('is_listed', true)
      if (filters.city)      q = q.ilike('city', `%${filters.city}%`)
      if (filters.maxPrice !== undefined) q = q.lte('consultation_price', filters.maxPrice)
      if (filters.minRating) q = q.gte('average_rating', filters.minRating)
      if (filters.species && filters.species.length > 0) q = q.overlaps('accepted_species', filters.species)
      if (filters.homeVisit) q = q.eq('home_visit', true)
      const { data, error } = await q.order('average_rating', { ascending: false })
      if (error) throw error

      // Filtre spécialité/nom appliqué côté client : un praticien trouvé
      // par SON NOM reste visible même en cabinet, seule la recherche par
      // spécialité masque les membres de cabinet (voir plus haut).
      const term = filters.specialty?.trim().toLowerCase()
      const filtered = !term
        ? (data ?? []).filter((d: any) => !excludedIds.has(d.id))
        : (data ?? []).filter((d: any) => {
            const fullName = `${d.profiles?.first_name ?? ''} ${d.profiles?.last_name ?? ''}`.toLowerCase()
            if (fullName.includes(term)) return true
            return matchesAnySpecialty(d.specialties, term) && !excludedIds.has(d.id)
          })

      if (!filters.availability) return filtered

      // "Disponible aujourd'hui" / "Disponible dans la semaine" : garde
      // uniquement les praticiens ayant au moins un créneau réellement
      // réservable (hors RDV pris/congés) sur la période choisie — même
      // logique que useAvailableSlots, étendue sur une plage de jours
      // plutôt qu'une seule journée.
      const from = new Date()
      // Fin de journée à Paris (voir src/lib/parisTime.ts), pas celle de
      // l'appareil du visiteur — sinon le filtre "disponible aujourd'hui"
      // inclut/exclut à tort des praticiens près de la frontière du jour.
      const to = filters.availability === 'today'
        ? parisTimeToUtc(parisDateKey(from), '23:59:59.999')
        : new Date(from.getTime() + 7 * 24 * 60 * 60 * 1000)
      // Un praticien en offre gratuite n'a pas de réservation en ligne (migration
      // 128) : il ne peut pas être « disponible », même avec un agenda enregistré.
      const { data: proIds, error: proErr } = await supabase.rpc('get_pro_doctor_ids', { p_ids: filtered.map((d: any) => d.id) })
      if (proErr) console.error('get_pro_doctor_ids error', proErr)
      const proSet = new Set<string>((proIds ?? []) as string[])
      const bookable = proErr ? [] : filtered.filter((d: any) => proSet.has(d.id))
      const results = await Promise.all(
        bookable.map(async (d: any) => ({ d, ok: await hasAvailabilityInRange(d.id, from, to) }))
      )
      return results.filter(r => r.ok).map(r => r.d)
    },
    enabled,
  })
}

// Existe-t-il au moins un créneau réservable pour ce praticien entre `from`
// et `to` ? Réutilise le même principe que useAvailableSlots (disponibilités
// récurrentes moins RDV pris moins congés moins battement de 15 min), mais
// s'arrête au premier créneau libre trouvé plutôt que de tous les lister.
async function hasAvailabilityInRange(doctorId: string, from: Date, to: Date): Promise<boolean> {
  const { data: avail } = await supabase
    .from('availabilities')
    .select('*')
    .eq('doctor_id', doctorId)
    .eq('is_active', true)
  if (!avail || avail.length === 0) return false

  const { data: booked, error: bookedErr } = await supabase.rpc('get_booked_slots', {
    p_doctor_id: doctorId,
    p_from: from.toISOString(),
    p_to: to.toISOString(),
  })
  // En échec, on ne sait plus ce qui est réellement pris : mieux vaut
  // sous-déclarer la disponibilité (fail closed) que risquer d'afficher
  // "disponible" pour un créneau en réalité déjà occupé ou en congé.
  if (bookedErr) return false
  const bookedTimes = new Set((booked || []).map((a: any) => new Date(a.start_at).getTime()))

  const { data: blocked, error: blockedErr } = await supabase
    .from('blocked_slots')
    .select('start_at, end_at')
    .eq('doctor_id', doctorId)
    .lt('start_at', to.toISOString())
    .gt('end_at', from.toISOString())
  if (blockedErr) return false
  const blockedRanges = (blocked || []).map((b: any) => ({
    start: new Date(b.start_at).getTime(),
    end: new Date(b.end_at).getTime(),
  }))

  const minStart = Date.now() + 15 * 60 * 1000

  // Ancré sur le jour calendaire à Paris (voir src/lib/parisTime.ts), pas
  // sur le fuseau local de l'appareil qui exécute cette recherche — sinon
  // le filtre "disponible aujourd'hui/cette semaine" donne des résultats
  // faux pour un visiteur connecté depuis un autre fuseau.
  for (let day = new Date(from); day < to; day.setDate(day.getDate() + 1)) {
    const dateKey = parisDateKey(day)
    const dayOfWeek = parisDayOfWeek(dateKey)
    for (const a of avail) {
      if (a.day_of_week !== dayOfWeek) continue
      let cur = parisTimeToUtc(dateKey, a.start_time)
      const end = parisTimeToUtc(dateKey, a.end_time)
      while (cur < end) {
        const t = cur.getTime()
        const isBlocked = blockedRanges.some(r => t >= r.start && t < r.end)
        if (t >= minStart && !bookedTimes.has(t) && !isBlocked) return true
        cur = addMinutes(cur, a.slot_duration_minutes)
      }
    }
  }
  return false
}

// Prochain créneau réservable de chaque praticien d'une liste — utilisé
// pour le tri "Prochaine disponibilité" et le badge affiché sur chaque
// DoctorCard en résultat de recherche. Même source de données que
// hasAvailabilityInRange (disponibilités + RDV pris + congés), mais
// renvoie la date exacte du premier créneau plutôt qu'un simple booléen,
// sur une fenêtre de 30 jours.
// Ce praticien a-t-il toutes les fonctionnalités (abonné, ou membre d'un cabinet
// abonné) ? Source de vérité unique : la même fonction que celle qui verrouille
// la base (migration 127/128). Tant que la réponse n'est pas là, `undefined` :
// l'écran garde le comportement habituel, la base refuse de toute façon une
// réservation chez un praticien gratuit.
// `pollMs` : relire régulièrement (page « Mon abonnement » juste après un paiement, le
// temps que la confirmation de Stripe active l'offre) ; `false` = pas de relecture.
export function useDoctorHasPro(doctorId?: string, pollMs: number | false = false) {
  return useQuery({
    queryKey: ['doctor-has-pro', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('doctor_has_pro', { p_doctor_id: doctorId })
      if (error) throw error
      return data === true
    },
    enabled: !!doctorId,
    refetchInterval: pollMs,
  })
}

// Rendez-vous offerts (migration 139) : abonné ?, rendez-vous comptés, quota. null tant que la base n'a pas
// répondu ou si la réponse est illisible : l'écran n'affiche alors rien, jamais de blocage sur une erreur.
// `pollMs` : relire régulièrement juste après un paiement (page « Mon abonnement »).
export function useDoctorQuota(doctorId?: string, pollMs: number | false = false) {
  return useQuery({
    queryKey: ['doctor-quota', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('doctor_quota_state', { p_doctor_id: doctorId })
      if (error) throw error
      return parseQuotaState(data)
    },
    enabled: !!doctorId,
    refetchInterval: pollMs,
  })
}

// Administration : rendez-vous comptés de chaque praticien (doctor_id -> nombre).
export function useAdminBookingCounts() {
  return useQuery({
    queryKey: ['admin_booking_counts'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_booking_counts')
      if (error) throw error
      const counts: Record<string, number> = {}
      for (const row of (data ?? []) as { doctor_id: string; used: number }[]) counts[row.doctor_id] = row.used
      return counts
    },
  })
}

// Parmi une liste de praticiens, l'ensemble de ceux qui ont toutes les
// fonctionnalités (une seule requête pour toute la liste de résultats).
export function useProDoctorIds(doctorIds: string[]) {
  const sortedIds = [...doctorIds].sort()
  return useQuery({
    queryKey: ['pro-doctor-ids', sortedIds],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_pro_doctor_ids', { p_ids: sortedIds })
      if (error) throw error
      return new Set<string>((data ?? []) as string[])
    },
    enabled: sortedIds.length > 0,
  })
}

export function useNextAvailableSlots(doctorIds: string[]) {
  const sortedIds = [...doctorIds].sort()
  return useQuery({
    queryKey: ['next-available-slots', sortedIds],
    queryFn: async () => {
      const now = new Date()
      const to = new Date(now)
      to.setDate(to.getDate() + 30)

      const entries = await Promise.all(sortedIds.map(async (doctorId): Promise<[string, string | null]> => {
        const { data: avail } = await supabase
          .from('availabilities')
          .select('day_of_week, start_time, end_time, slot_duration_minutes')
          .eq('doctor_id', doctorId)
          .eq('is_active', true)
        if (!avail || avail.length === 0) return [doctorId, null]

        const { data: booked, error: bookedErr } = await supabase.rpc('get_booked_slots', {
          p_doctor_id: doctorId,
          p_from: now.toISOString(),
          p_to: to.toISOString(),
        })
        // Fail closed : sur erreur, on ne peut plus garantir qu'un créneau
        // proposé est réellement libre, donc on n'en propose aucun pour ce
        // praticien plutôt que d'ignorer silencieusement ses RDV/congés.
        if (bookedErr) return [doctorId, null]
        const bookedTimes = new Set<number>((booked || []).map((a: any) => new Date(a.start_at).getTime()))

        const { data: blocked, error: blockedErr } = await supabase
          .from('blocked_slots')
          .select('start_at, end_at')
          .eq('doctor_id', doctorId)
          .lt('start_at', to.toISOString())
          .gt('end_at', now.toISOString())
        if (blockedErr) return [doctorId, null]
        const blockedRanges = (blocked || []).map((b: any) => ({
          start: new Date(b.start_at).getTime(),
          end: new Date(b.end_at).getTime(),
        }))

        const next = findNextAvailableSlot(avail, bookedTimes, blockedRanges, now.getTime(), now, 30)
        return [doctorId, next ? next.toISOString() : null]
      }))

      return Object.fromEntries(entries) as Record<string, string | null>
    },
    enabled: sortedIds.length > 0,
  })
}

// Recherche de cabinets (équipe de plusieurs praticiens), groupés comme
// leur propre "profil" dans les résultats de recherche — voir RPC
// search_clinics (migration 034), nécessaire car la RLS sur `clinics` ne
// laisse pas un visiteur lire les cabinets dont il n'est pas membre.
export function useClinicsSearch(filters: SearchFilters = {}, enabled: boolean = true) {
  return useQuery({
    queryKey: ['clinics-search', filters.city, filters.specialty],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('search_clinics', {
        p_city: filters.city || null,
        p_specialty: filters.specialty || null,
      })
      if (error) throw error
      return data ?? []
    },
    enabled,
  })
}

// Fiche publique d'un cabinet, pour la page /cabinet/:id
export function useClinicInfo(clinicId?: string) {
  return useQuery({
    queryKey: ['clinic-info', clinicId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_clinic_info', { p_clinic_id: clinicId })
      if (error) throw error
      return data?.[0] ?? null
    },
    enabled: !!clinicId,
  })
}

// Équipe PUBLIQUE d'un cabinet : seulement les praticiens vérifiés ET visibles
// (migration 132). La page publique du cabinet n'affiche donc plus un membre
// masqué ou en attente de vérification.
export function useClinicPublicTeam(clinicId?: string) {
  return useQuery({
    queryKey: ['clinic-public-team', clinicId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_clinic_public_team', { p_clinic_id: clinicId })
      if (error) throw error
      return data ?? []
    },
    enabled: !!clinicId,
  })
}

// Équipe complète d'un cabinet (tous les praticiens membres) — pour le
// secrétariat et l'espace du cabinet, pas pour la page publique.
export function useClinicTeam(clinicId?: string) {
  return useQuery({
    queryKey: ['clinic-team', clinicId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_clinic_team', { p_clinic_id: clinicId })
      if (error) throw error
      return data ?? []
    },
    enabled: !!clinicId,
  })
}

// Disponibilités hebdomadaires (récurrentes) de plusieurs praticiens à la
// fois — `availabilities` est en lecture publique, pas besoin de RPC.
export function useDoctorsAvailabilities(doctorIds: string[]) {
  return useQuery({
    queryKey: ['availabilities-batch', ...doctorIds],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('availabilities')
        .select('*')
        .in('doctor_id', doctorIds)
        .eq('is_active', true)
        .order('day_of_week')
      if (error) throw error
      return data ?? []
    },
    enabled: doctorIds.length > 0,
  })
}

export function useDoctor(id: string) {
  return useQuery({
    queryKey: ['doctor', id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('doctors')
        // Voir useDoctors : même exclusion de verification_rejected_reason.
        .select('id, user_id, specialties, rpps_number, bio, consultation_price, address, city, lat, lng, is_verified, average_rating, review_count, created_at, updated_at, accepted_species, home_visit, verification_status, is_listed, ethics_charter_accepted_at, profiles!doctors_user_id_profiles_fkey(first_name, last_name, avatar_url, phone)')
        .eq('id', id)
        .single()
      if (error) throw error
      return data
    },
    enabled: !!id,
  })
}

export function useCurrentDoctor() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['currentDoctor', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('doctors')
        // Même exclusion de verification_rejected_reason que useDoctor/
        // useDoctors — le praticien lit son propre motif de rejet via
        // useMyVerificationRejectedReason (RPC dédiée) sur DoctorDashboard.
        .select('id, user_id, specialties, rpps_number, bio, consultation_price, address, city, lat, lng, is_verified, average_rating, review_count, created_at, updated_at, accepted_species, home_visit, verification_status, ethics_charter_accepted_at, messaging_enabled, is_listed, plan')
        .eq('user_id', user!.id)
        .single()
      if (error) throw error
      return data
    },
    enabled: !!user && user.role === 'doctor',
  })
}

// Acceptation rétroactive de l'engagement bien-être animal (migration 092) —
// pour tout praticien inscrit avant l'ajout de cette case à cocher
// obligatoire, jamais tacitement considéré comme ayant accepté.
export function useAcceptEthicsCharter() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from('doctors')
        .update({ ethics_charter_accepted_at: new Date().toISOString() })
        .eq('user_id', user!.id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['currentDoctor', user?.id] })
    },
  })
}

// Motif de rejet du dossier de vérification (verification_rejected_reason) :
// plus lisible via useCurrentDoctor (colonne exclue, migration 088, revoke
// select depuis authenticated) — seule cette RPC y donne accès, réservée au
// praticien concerné (résout doctor_id depuis auth.uid() côté serveur).
export function useMyVerificationRejectedReason(enabled: boolean) {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['my-verification-rejected-reason', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_my_verification_rejected_reason')
      if (error) throw error
      return data as string | null
    },
    enabled: enabled && !!user && user.role === 'doctor',
  })
}

export function useAvailabilities(doctorId: string) {
  return useQuery({
    queryKey: ['availabilities', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('availabilities')
        .select('*')
        .eq('doctor_id', doctorId)
        .eq('is_active', true)
        .order('day_of_week')
      if (error) throw error
      return data
    },
    enabled: !!doctorId,
  })
}

export function useAvailableSlots(doctorId: string, date: Date | null) {
  return useQuery({
    queryKey: ['slots', doctorId, date ? parisDateKey(date) : null],
    queryFn: async () => {
      if (!date || !doctorId) return []
      // Ancré sur le jour calendaire à Paris, pas sur le fuseau local de
      // l'appareil — voir src/lib/parisTime.ts et le commentaire de
      // generateAvailableSlots (src/lib/slots.ts) pour le bug que ça corrige.
      const dateKey = parisDateKey(date)
      const dayOfWeek = parisDayOfWeek(dateKey)
      const { data: avail } = await supabase
        .from('availabilities')
        .select('*')
        .eq('doctor_id', doctorId)
        .eq('day_of_week', dayOfWeek)
        .eq('is_active', true)
      if (!avail || avail.length === 0) return []

      // Bornes de la journée à Paris, converties en instants UTC corrects.
      const dayStart = parisTimeToUtc(dateKey, '00:00:00')
      const dayEnd   = parisTimeToUtc(dateKey, '23:59:59.999')

      // Passe par une RPC plutôt qu'une requête directe sur `appointments` :
      // la policy RLS "patient voit les siens" limite un patient à SES
      // propres RDV, donc il ne pouvait jamais voir les créneaux réservés
      // par un AUTRE patient — ceux-ci réapparaissaient comme disponibles.
      const { data: booked, error: bookedErr } = await supabase.rpc('get_booked_slots', {
        p_doctor_id: doctorId,
        p_from: dayStart.toISOString(),
        p_to: dayEnd.toISOString(),
      })
      if (bookedErr) throw bookedErr
      const bookedTimes = new Set<number>((booked || []).map((a: any) => new Date(a.start_at).getTime()))

      // Périodes de congés/indisponibilités posées par le praticien
      // (blocked_slots) : on exclut tout créneau qui tombe dedans.
      const { data: blocked, error: blockedErr } = await supabase
        .from('blocked_slots')
        .select('start_at, end_at')
        .eq('doctor_id', doctorId)
        .lt('start_at', dayEnd.toISOString())
        .gt('end_at', dayStart.toISOString())
      if (blockedErr) throw blockedErr
      const blockedRanges: { start: number; end: number }[] = (blocked || []).map((b: any) => ({
        start: new Date(b.start_at).getTime(),
        end: new Date(b.end_at).getTime(),
      }))

      // Délai de battement minimum avant un RDV : un créneau qui commence
      // dans moins de 15 min n'est plus réservable (le reste de la
      // journée reste visible normalement).
      const minStart = Date.now() + 15 * 60 * 1000

      return generateAvailableSlots(date, avail, bookedTimes, blockedRanges, minStart)
    },
    enabled: !!doctorId && !!date,
  })
}

export function useCreateAvailability() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (avail: {
      doctor_id: string
      day_of_week: number
      start_time: string
      end_time: string
      slot_duration_minutes?: number
    }) => {
      const { error } = await supabase
        .from('availabilities')
        .insert({ slot_duration_minutes: 30, is_active: true, ...avail })
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['availabilities', vars.doctor_id] }),
  })
}

// Plusieurs plages et plusieurs jours en une seule requête : tout est enregistré ou rien
// (une insertion en plusieurs fois laisserait la semaine à moitié remplie en cas d'erreur).
export function useCreateAvailabilities() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ rows }: {
      doctorId: string
      rows: { doctor_id: string; day_of_week: number; start_time: string; end_time: string }[]
    }) => {
      if (rows.length === 0) return
      const { error } = await supabase
        .from('availabilities')
        .insert(rows.map(r => ({ slot_duration_minutes: 30, is_active: true, ...r })))
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['availabilities', vars.doctorId] }),
  })
}

export function useDeleteAvailability() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string; doctorId: string }) => {
      const { error } = await supabase.from('availabilities').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['availabilities', vars.doctorId] }),
  })
}

// ── CONGÉS / INDISPONIBILITÉS (blocked_slots) ────────────────────────────────
// Permet à un praticien de geler une période précise (vacances, etc.), par-
// dessus son planning récurrent hebdomadaire.

export function useBlockedSlots(doctorId?: string) {
  return useQuery({
    queryKey: ['blocked-slots', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('blocked_slots')
        .select('*')
        .eq('doctor_id', doctorId!)
        .order('start_at')
      if (error) throw error
      return data
    },
    enabled: !!doctorId,
  })
}

export function useCreateBlockedSlot() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (slot: { doctor_id: string; start_at: string; end_at: string; reason?: string }) => {
      const { error } = await supabase.from('blocked_slots').insert(slot)
      if (error) throw error
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['blocked-slots', vars.doctor_id] })
      qc.invalidateQueries({ queryKey: ['slots'] })
    },
  })
}

export function useDeleteBlockedSlot() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string; doctorId: string }) => {
      const { error } = await supabase.from('blocked_slots').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['blocked-slots', vars.doctorId] })
      qc.invalidateQueries({ queryKey: ['slots'] })
    },
  })
}

export function usePatientAppointments() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['appointments', 'patient', user?.id],
    queryFn: async () => {
      // Colonnes explicites plutôt que "*" : `notes` (notes internes du
      // médecin, voir 001_schema.sql) ne doit jamais transiter jusqu'au
      // navigateur du patient, même si rien ne l'affiche à l'écran —
      // "*" l'incluait quand même dans la réponse réseau.
      const { data, error } = await supabase
        .from('appointments')
        .select('id, patient_id, doctor_id, start_at, end_at, status, reason, confirmed_by_patient_at, doctors!inner(id, specialties, city, profiles!doctors_user_id_profiles_fkey(first_name, last_name, avatar_url)), reviews(id, rating, comment)')
        .eq('patient_id', user!.id)
        .order('start_at', { ascending: false })
      if (error) throw error
      return data
    },
    enabled: !!user,
  })
}

// Tuile "Rappels" du dashboard patient : regroupe les rendez-vous déjà
// planifiés (à venir) et les rappels de suivi (date de rappel renseignée,
// tous types confondus — vaccin, vermifuge, bilan annuel..., voir
// care_items/migration 100 du 23/09/2026) de tous ses animaux. Le
// commentaire précédent ("pas de champ check-up dans le schéma") n'est
// plus d'actualité : care_type='checkup' couvre justement ce cas, sans
// avoir eu besoin d'une troisième source de données séparée.
export function usePatientReminders() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['patient-reminders', user?.id],
    queryFn: async () => {
      const { data: appts, error: apptErr } = await supabase
        .from('appointments')
        .select('id, start_at, reason, doctors!inner(specialties, profiles!doctors_user_id_profiles_fkey(first_name, last_name))')
        .eq('patient_id', user!.id)
        .eq('status', 'confirmed')
        .gte('start_at', new Date().toISOString())
        .order('start_at', { ascending: true })
      if (apptErr) throw apptErr

      const { data: animals, error: animalErr } = await supabase
        .from('animals')
        .select('id, name, species')
        .eq('owner_id', user!.id)
      if (animalErr) throw animalErr
      const animalIds = (animals ?? []).map((a: any) => a.id)
      const animalById = new Map((animals ?? []).map((a: any) => [a.id, a]))

      let careReminders: any[] = []
      if (animalIds.length > 0) {
        const { data: careItems, error: careErr } = await supabase
          .from('care_items')
          .select('id, name, care_type, next_due_date, animal_id')
          .in('animal_id', animalIds)
          .not('next_due_date', 'is', null)
          .order('next_due_date', { ascending: true })
        if (careErr) throw careErr
        careReminders = (careItems ?? []).map((c: any) => ({ ...c, animal: animalById.get(c.animal_id) }))
      }

      return { appointments: appts ?? [], careReminders }
    },
    enabled: !!user,
  })
}

export function useDoctorAppointments(doctorId?: string) {
  return useQuery({
    queryKey: ['appointments', 'doctor', doctorId],
    queryFn: async () => {
      // `users!patient_id(...)` est bloqué par le RLS : un praticien n'a pas
      // le droit de lire la ligne `users` d'un autre utilisateur, donc cet
      // embed renvoyait null silencieusement (nom du patient jamais affiché
      // sur "Liste RDV"). Même bug que useDoctorPatientAnimals/
      // useClinicAppointments : deux requêtes séparées (RDV, puis profils
      // des patients via `profiles`, autorisé) fusionnées côté client.
      // Colonnes explicites plutôt que "*" : `notes` (notes internes du
      // médecin) n'est lu nulle part dans l'UI — aucune raison de le
      // renvoyer, et la colonne est de toute façon verrouillée en lecture
      // côté base (migration 080) pour le rôle authenticated.
      const { data, error } = await supabase
        .from('appointments')
        .select('id, patient_id, doctor_id, start_at, end_at, status, reason, created_at, updated_at, confirmed_by_patient_at, appointment_animals(animals(id, name, species, avatar_url))')
        .eq('doctor_id', doctorId!)
        .order('start_at', { ascending: true })
      if (error) throw error

      const patientIds = [...new Set((data ?? []).map((a: any) => a.patient_id))]
      const profilesByPatient = new Map<string, any>()
      if (patientIds.length > 0) {
        const { data: profilesData, error: profErr } = await supabase
          .from('profiles')
          .select('user_id, first_name, last_name, avatar_url, phone')
          .in('user_id', patientIds)
        if (profErr) throw profErr
        ;(profilesData ?? []).forEach((p: any) => profilesByPatient.set(p.user_id, p))
      }

      // Aligne la forme des données sur le type Appointment : profiles au
      // niveau racine, et animaux à plat (un RDV peut concerner plusieurs animaux).
      return (data ?? []).map((a: any) => ({
        ...a,
        profiles: profilesByPatient.get(a.patient_id) ?? null,
        animals: (a.appointment_animals ?? []).map((link: any) => link.animals).filter(Boolean),
      }))
    },
    enabled: !!doctorId,
  })
}

export function useCreateAppointment() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async (data: {
      doctor_id: string
      start_at: string
      end_at: string
      reason?: string
      animal_ids?: string[]
      documents?: { file_name: string; file_url: string; file_type: string }[]
    }) => {
      const { animal_ids, documents, ...apptData } = data
      // .select('id') plutôt que .select() ("*" implicite) : seul appt.id
      // sert plus bas, et "*" inclurait notes (verrouillée en lecture,
      // migration 080) alors qu'elle est toujours vide à la création.
      const { data: appt, error } = await supabase
        .from('appointments')
        .insert({ ...apptData, patient_id: user!.id, status: 'confirmed' })
        .select('id')
        .single()
      if (error) throw error

      // Lie le(s) animal(aux) choisi(s) au RDV (table de liaison many-to-many).
      // Sur échec ici ou pour les documents ci-dessous, on annule le RDV déjà
      // inséré plutôt que de le laisser orphelin : sans ça, il restait
      // "confirmed" sans animal rattaché, occupait quand même le créneau
      // (index unique partiel, migration 070), et un nouvel essai de
      // réservation entrait en collision avec ce propre RDV cassé — impossible
      // à corriger par un simple nouvel essai.
      if (animal_ids && animal_ids.length > 0) {
        const { error: linkError } = await supabase
          .from('appointment_animals')
          .insert(animal_ids.map(animal_id => ({ appointment_id: appt.id, animal_id })))
        if (linkError) {
          await supabase.from('appointments').delete().eq('id', appt.id)
          throw linkError
        }
      }

      // Pièces jointes (documents/photos) : déjà uploadées vers le storage au
      // moment de la sélection (étape 2), il ne reste qu'à créer les lignes
      // qui les lient à ce RDV.
      if (documents && documents.length > 0) {
        const { error: docError } = await supabase.from('appointment_documents').insert(
          documents.map(d => ({
            appointment_id: appt.id,
            uploaded_by: user!.id,
            file_url: d.file_url,
            file_name: d.file_name,
            file_type: d.file_type,
          }))
        )
        if (docError) {
          await supabase.from('appointment_animals').delete().eq('appointment_id', appt.id)
          await supabase.from('appointments').delete().eq('id', appt.id)
          throw docError
        }
      }

      // Email de confirmation + notification in-app (Edge Function
      // send-appointment-confirmation, service Resend). En "best effort" :
      // le RDV reste confirmé même si l'envoi échoue (clé Resend absente,
      // domaine pas encore vérifié...), on ne bloque jamais la réservation.
      try {
        await supabase.functions.invoke('send-appointment-confirmation', {
          body: { appointmentId: appt.id },
        })
      } catch (emailError) {
        console.error('Confirmation email non envoyée :', emailError)
      }

      return appt
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['appointments'] })
      qc.invalidateQueries({ queryKey: ['slots'] })
      qc.invalidateQueries({ queryKey: ['clinic_appointments'] })
      // Un nouveau RDV change la prochaine disponibilité du praticien
      // (badge de recherche) et peut le faire sortir des résultats filtrés
      // "disponible aujourd'hui/cette semaine" — ces deux caches restaient
      // périmés tant qu'un composant les affichant restait monté.
      qc.invalidateQueries({ queryKey: ['next-available-slots'] })
      qc.invalidateQueries({ queryKey: ['doctors'] })
    },
  })
}

// Liste d'attente (migration 065) : un patient s'inscrit pour un praticien
// donné et reçoit une notification in-app dès qu'un RDV chez ce praticien
// est annulé (trigger notify_waitlist_on_cancellation, alerte à usage
// unique — l'entrée est marquée notified_at et ne redéclenche plus rien).
export function useMyWaitlistEntry(doctorId?: string) {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['waitlist_entry', doctorId, user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('waitlist_entries')
        .select('id')
        .eq('doctor_id', doctorId!)
        .eq('patient_id', user!.id)
        .maybeSingle()
      if (error) throw error
      return data
    },
    enabled: !!user && !!doctorId,
  })
}

export function useJoinWaitlist() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async (doctorId: string) => {
      const { error } = await supabase.from('waitlist_entries').insert({
        doctor_id: doctorId, patient_id: user!.id,
      })
      if (error) throw error
    },
    onSuccess: (_, doctorId) => qc.invalidateQueries({ queryKey: ['waitlist_entry', doctorId] }),
  })
}

export function useLeaveWaitlist() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async (doctorId: string) => {
      const { error } = await supabase.from('waitlist_entries')
        .delete()
        .eq('doctor_id', doctorId)
        .eq('patient_id', user!.id)
      if (error) throw error
    },
    onSuccess: (_, doctorId) => qc.invalidateQueries({ queryKey: ['waitlist_entry', doctorId] }),
  })
}

// Pièces jointes liées à un RDV (documents envoyés par le patient à la réservation)
// Liens temporaires (1 h) pour les documents du bucket "documents", qui n'est
// plus public (migration 122) : une URL publique stockée en base ne sert plus à
// rien, on en retrouve le chemin et on demande un lien signé. Renvoie une
// fonction `resolve(fileUrl)` à utiliser dans le rendu. Tant que le lien signé
// n'est pas prêt — ou s'il échoue — elle renvoie `undefined` : un lien sans
// `href` est inerte, alors que l'URL publique d'origine ouvrirait une page
// « Bucket not found » (constaté le 06/10/2026 en cliquant trop vite). Une URL
// qui ne vient pas de ce bucket est renvoyée telle quelle.
export function useSignedDocumentUrls(fileUrls: (string | null | undefined)[]) {
  const paths = [...new Set(fileUrls.map(documentStoragePath).filter((p): p is string => !!p))].sort()
  const { data: signedByPath = {} } = useQuery({
    queryKey: ['signed-document-urls', paths.join('|')],
    queryFn: async () => {
      const { data, error } = await supabase.storage.from('documents').createSignedUrls(paths, 60 * 60)
      if (error) throw error
      const map: Record<string, string> = {}
      for (const item of data ?? []) {
        if (item.path && item.signedUrl) map[item.path] = item.signedUrl
      }
      return map
    },
    enabled: paths.length > 0,
    // Renouvelé bien avant l'expiration d'1 h des liens.
    staleTime: 1000 * 60 * 45,
  })
  return (fileUrl: string | null | undefined): string | undefined => {
    const path = documentStoragePath(fileUrl)
    if (!path) return fileUrl || undefined
    return signedByPath[path] || undefined
  }
}

export function useAppointmentDocuments(appointmentId?: string) {
  return useQuery({
    queryKey: ['appointment_documents', appointmentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('appointment_documents')
        .select('*')
        .eq('appointment_id', appointmentId!)
        .order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
    enabled: !!appointmentId,
  })
}

// Tous les animaux des patients d'un praticien (RDV confirmé ou terminé).
// Si `clinicId` est fourni, inclut aussi les patients vus par n'importe quel
// collègue du même cabinet (pour pouvoir couvrir un collègue absent/en
// congé) — chaque animal est alors annoté du praticien référent (doctor_id
// du RDV le plus récent), pour affichage d'un badge dans "Mes patients".
// `clinicReady` doit passer à false tant que la recherche du cabinet
// (useMyClinic) n'est pas terminée : sans ça, cette requête se déclenche
// une première fois avec clinicId=undefined (patients perso uniquement),
// puis une seconde fois dès que le cabinet est trouvé — ce qui fait
// clignoter "Mes patients" (vide puis rempli) à chaque chargement/
// changement de page.
export function useDoctorPatientAnimals(doctorId?: string, clinicId?: string, clinicReady: boolean = true) {
  return useQuery({
    queryKey: ['doctor-patient-animals', doctorId, clinicId],
    queryFn: async () => {
      let doctorIds = [doctorId!]
      if (clinicId) {
        const { data: members, error: membersErr } = await supabase
          .from('clinic_members')
          .select('doctor_id')
          .eq('clinic_id', clinicId)
        if (membersErr) throw membersErr
        doctorIds = (members ?? []).map((m: any) => m.doctor_id)
        if (doctorIds.length === 0) doctorIds = [doctorId!]
      }

      const { data: appts, error: apptErr } = await supabase
        .from('appointments')
        .select('patient_id, doctor_id, start_at, status')
        .in('doctor_id', doctorIds)
        .neq('status', 'cancelled')
        .order('start_at', { ascending: true })
      if (apptErr) throw apptErr

      // Praticien référent = doctor_id du RDV confirmé/terminé le plus
      // récent pour ce patient (dernier itéré, grâce au tri croissant).
      const referentByPatient = new Map<string, string>()
      ;(appts ?? []).forEach((a: any) => referentByPatient.set(a.patient_id, a.doctor_id))

      // Fidélité : nombre de RDV et date du dernier, tous confrères du
      // cabinet confondus (même périmètre que le praticien référent
      // ci-dessus) — affiché sur "Mes patients" pour repérer les habitués.
      // Ne compte que des visites réellement passées et honorées : un RDV
      // à venir (encore juste réservé) ou un no_show gonflait le compteur
      // et pouvait même s'afficher comme "dernier RDV" alors qu'il n'a
      // jamais eu lieu.
      const now = Date.now()
      const loyaltyByPatient = new Map<string, { count: number; lastAt: string }>()
      ;(appts ?? []).forEach((a: any) => {
        if (a.status === 'no_show' || new Date(a.start_at).getTime() > now) return
        const prev = loyaltyByPatient.get(a.patient_id)
        loyaltyByPatient.set(a.patient_id, {
          count: (prev?.count ?? 0) + 1,
          lastAt: a.start_at, // tri croissant : la dernière itération est la plus récente
        })
      })

      // Seuls les patients avec un lien de soin valide (rendez-vous maintenu de
      // moins d'un an, voir src/lib/careLink.ts / migration 116) : au-delà, la
      // base masque de toute façon leurs animaux — inutile de lister des
      // patients qui apparaîtraient sans aucun animal.
      const patientIds = [...new Set((appts ?? []).filter((a: any) => isCareLinkAppointment(a)).map((a: any) => a.patient_id))]
      if (patientIds.length === 0) return []

      // Requête directe sur `profiles` (policy RLS "médecin voit ses
      // patients") plutôt qu'un embed via `users` : aucune policy RLS ne
      // permet à un praticien de lire la ligne `users` d'un autre
      // utilisateur, donc l'embed users!patient_id(...) renvoyait null
      // silencieusement et aucun animal ne remontait jamais.
      const { data: profilesData, error: profErr } = await supabase
        .from('profiles')
        .select('user_id, first_name, last_name')
        .in('user_id', patientIds)
      if (profErr) throw profErr

      const ownerNames = new Map<string, string>()
      ;(profilesData ?? []).forEach((p: any) => {
        ownerNames.set(p.user_id, `${p.first_name} ${p.last_name}`.trim())
      })

      const { data: animals, error: animalErr } = await supabase
        .from('animals')
        .select('*')
        .in('owner_id', patientIds)
        .order('name')
      if (animalErr) throw animalErr

      return (animals ?? []).map((an: any) => ({
        ...an,
        ownerName: ownerNames.get(an.owner_id) ?? '',
        referentDoctorId: referentByPatient.get(an.owner_id) ?? null,
        ownerAppointmentCount: loyaltyByPatient.get(an.owner_id)?.count ?? 0,
        ownerLastAppointmentAt: loyaltyByPatient.get(an.owner_id)?.lastAt ?? null,
      }))
    },
    enabled: !!doctorId && clinicReady,
  })
}

// ── AGENDA PARTAGÉ DU CABINET (disponibilités + congés de tous les membres) ──

export function useClinicAvailabilities(clinicId?: string) {
  return useQuery({
    queryKey: ['clinic-availabilities', clinicId],
    queryFn: async () => {
      const { data: members, error: membersErr } = await supabase
        .from('clinic_members')
        .select('doctor_id')
        .eq('clinic_id', clinicId!)
      if (membersErr) throw membersErr
      const doctorIds = (members ?? []).map((m: any) => m.doctor_id)
      if (doctorIds.length === 0) return []
      const { data, error } = await supabase
        .from('availabilities')
        .select('*')
        .in('doctor_id', doctorIds)
        .eq('is_active', true)
      if (error) throw error
      return data ?? []
    },
    enabled: !!clinicId,
  })
}

export function useClinicBlockedSlotsAll(clinicId?: string) {
  return useQuery({
    queryKey: ['clinic-blocked-slots-all', clinicId],
    queryFn: async () => {
      const { data: members, error: membersErr } = await supabase
        .from('clinic_members')
        .select('doctor_id')
        .eq('clinic_id', clinicId!)
      if (membersErr) throw membersErr
      const doctorIds = (members ?? []).map((m: any) => m.doctor_id)
      if (doctorIds.length === 0) return []
      const { data, error } = await supabase
        .from('blocked_slots')
        .select('*')
        .in('doctor_id', doctorIds)
        .order('start_at')
      if (error) throw error
      return data ?? []
    },
    enabled: !!clinicId,
  })
}

// Profil du propriétaire d'un animal (accessible au praticien via RLS)
export function useAnimalOwner(userId?: string) {
  return useQuery({
    queryKey: ['animal-owner-profile', userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('first_name, last_name, phone')
        .eq('user_id', userId!)
        .single()
      if (error) throw error
      return data
    },
    enabled: !!userId,
  })
}

// Nombre de patients en liste d'attente pour CE praticien (migration 111,
// RPC security definer — aucune policy SELECT directe sur waitlist_entries
// pour un praticien, volontairement : seul un compte agrégé est exposé, pas
// l'identité de chaque patient en attente).
export function useMyWaitlistCount(doctorId?: string) {
  return useQuery({
    queryKey: ['my-waitlist-count', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_my_waitlist_count')
      if (error) throw error
      return (data ?? 0) as number
    },
    enabled: !!doctorId,
  })
}

export function useUpdateAppointmentStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, status, notes }: { id: string; status: AppointmentStatus; notes?: string }) => {
      const { data, error } = await supabase
        .from('appointments')
        .update({
          status, notes, updated_at: new Date().toISOString(),
          // Point de départ de la fenêtre du rappel "laisser un avis"
          // (voir send-reminders) : ne se déclenche que sur ce passage à
          // completed, jamais réécrit ensuite par une autre transition.
          ...(status === 'completed' ? { completed_at: new Date().toISOString() } : {}),
        })
        .eq('id', id)
        .select('id')
        .single()
      if (error) {
        // .single() sans ligne retournée (PGRST116) : la policy RLS a
        // silencieusement bloqué l'update (ex. délai d'1h dépassé entre
        // l'affichage du bouton et le clic) plutôt qu'une vraie erreur
        // serveur — sans .select(), ce cas passait pour un succès alors que
        // rien n'avait changé côté base.
        if (error.code === 'PGRST116') {
          throw new Error("Action impossible : ce rendez-vous n'est plus modifiable (délai dépassé ou déjà traité).")
        }
        throw error
      }
      return data
    },
    // ['slots']/['clinic_appointments'] manquaient : un patient annulé/
    // no-show ne libérait pas le créneau immédiatement dans le cache — il
    // restait affiché comme indisponible jusqu'à expiration naturelle.
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['appointments'] })
      qc.invalidateQueries({ queryKey: ['slots'] })
      qc.invalidateQueries({ queryKey: ['clinic_appointments'] })
      qc.invalidateQueries({ queryKey: ['next-available-slots'] })
      qc.invalidateQueries({ queryKey: ['doctors'] })
    },
  })
}

// Report d'un RDV confirmé par le praticien (nouveau créneau plutôt
// qu'une annulation) — la notification patient (in-app + email + SMS) est
// gérée côté base par un trigger sur ce changement de start_at, pas ici
// (même mécanisme que l'annulation, voir migrations 076/077).
export function useRescheduleAppointment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, start_at, end_at }: { id: string; start_at: string; end_at: string }) => {
      const { data, error } = await supabase
        .from('appointments')
        // Le patient n'a confirmé sa présence que pour l'ancien créneau —
        // sans cette remise à zéro, le badge "Présence confirmée" resterait
        // affiché à tort après un report vers une toute autre date.
        .update({ start_at, end_at, confirmed_by_patient_at: null, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select('id')
        .single()
      if (error) {
        // Même cas que useUpdateAppointmentStatus : 0 ligne retournée = RLS
        // a bloqué (délai d'1h dépassé), pas une vraie erreur serveur.
        if (error.code === 'PGRST116') {
          throw new Error('Ce rendez-vous ne peut plus être reporté (délai dépassé ou déjà modifié).')
        }
        throw error
      }
      return data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['appointments'] })
      qc.invalidateQueries({ queryKey: ['slots'] })
      qc.invalidateQueries({ queryKey: ['clinic_appointments'] })
      qc.invalidateQueries({ queryKey: ['next-available-slots'] })
      qc.invalidateQueries({ queryKey: ['doctors'] })
    },
  })
}

// Praticiens favoris du patient — accès rapide depuis l'accueil,
// indépendant de tout historique de RDV (contrairement à
// usePatientAppointments, utilisé pour "derniers praticiens consultés").
export function useFavorites() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['favorites', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('favorites')
        .select('id, doctor_id, created_at, doctors!inner(id, specialties, profiles!doctors_user_id_profiles_fkey(first_name, last_name, avatar_url))')
        .eq('patient_id', user!.id)
        .order('created_at', { ascending: false })
      if (error) throw error
      return data
    },
    enabled: !!user,
  })
}

export function useIsFavorite(doctorId: string) {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['favorite', user?.id, doctorId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('favorites')
        .select('id')
        .eq('patient_id', user!.id)
        .eq('doctor_id', doctorId)
        .maybeSingle()
      if (error) throw error
      return !!data
    },
    enabled: !!user && !!doctorId,
  })
}

// Historique du patient avec CE praticien précis (fiche praticien) —
// symétrique à l'indicateur de fidélité affiché côté praticien sur
// "Mes patients" (voir useDoctorPatientAnimals).
export function useMyHistoryWithDoctor(doctorId?: string) {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['my-history-with-doctor', user?.id, doctorId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('appointments')
        .select('start_at')
        .eq('patient_id', user!.id)
        .eq('doctor_id', doctorId!)
        .neq('status', 'cancelled')
        .order('start_at', { ascending: false })
      if (error) throw error
      return { count: data.length, lastAt: data[0]?.start_at ?? null }
    },
    enabled: !!user && user.role === 'patient' && !!doctorId,
  })
}

export function useToggleFavorite() {
  const { user } = useAuthStore()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ doctorId, isFavorite }: { doctorId: string; isFavorite: boolean }) => {
      if (isFavorite) {
        const { error } = await supabase.from('favorites').delete().eq('patient_id', user!.id).eq('doctor_id', doctorId)
        if (error) throw error
      } else {
        const { error } = await supabase.from('favorites').insert({ patient_id: user!.id, doctor_id: doctorId })
        if (error) throw error
      }
    },
    onSuccess: (_, { doctorId }) => {
      qc.invalidateQueries({ queryKey: ['favorite', user?.id, doctorId] })
      qc.invalidateQueries({ queryKey: ['favorites', user?.id] })
    },
  })
}

export function useDoctorReviews(doctorId: string) {
  return useQuery({
    queryKey: ['reviews', doctorId],
    queryFn: async () => {
      // Passe par une RPC SECURITY DEFINER : le prénom/nom du patient
      // (profiles) est privé par RLS, un embed direct renvoie toujours
      // `null` pour l'auteur même si l'avis lui-même est public.
      const { data, error } = await supabase.rpc('get_doctor_reviews', { p_doctor_id: doctorId })
      if (error) throw error
      const rows: any[] = data ?? []
      return rows.map(r => ({
        ...r,
        profiles: { first_name: r.patient_first_name, last_name: r.patient_last_name, avatar_url: r.patient_avatar_url },
      }))
    },
    enabled: !!doctorId,
  })
}

export function useCreateReview() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async ({ appointmentId, doctorId, rating, comment }: {
      appointmentId?: string
      doctorId: string
      rating: number
      comment?: string
    }) => {
      // Un patient peut laisser plusieurs avis sur un même praticien
      // (indépendant de tout RDV précis) : simple insertion à chaque envoi.
      const { error } = await supabase.from('reviews').insert({
        appointment_id: appointmentId,
        doctor_id: doctorId,
        patient_id: user!.id,
        rating,
        comment: comment || undefined,
      })
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['appointments'] })
      qc.invalidateQueries({ queryKey: ['reviews'] })
      // ['my-review', doctorId] retiré : aucun useQuery n'utilise cette clé,
      // c'était un no-op silencieux.
    },
  })
}

export function useReplyToReview() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ reviewId, reply }: { reviewId: string; doctorId: string; reply: string }) => {
      const { error } = await supabase.rpc('reply_to_review', { p_review_id: reviewId, p_reply: reply })
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['reviews', vars.doctorId] }),
  })
}

export function useConversation(otherUserId: string) {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['messages', user?.id, otherUserId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .or(`and(sender_id.eq.${user!.id},receiver_id.eq.${otherUserId}),and(sender_id.eq.${otherUserId},receiver_id.eq.${user!.id})`)
        .order('created_at', { ascending: true })
      if (error) throw error
      return data
    },
    enabled: !!user && !!otherUserId,
    refetchInterval: 5000,
  })
}

export function useSendMessage() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async ({ receiverId, content, appointmentId }: {
      receiverId: string; content: string; appointmentId?: string
    }) => {
      const { error } = await supabase.from('messages').insert({
        sender_id: user!.id,
        receiver_id: receiverId,
        content,
        appointment_id: appointmentId,
      })
      if (error) {
        // 42501 = RLS a bloqué l'insert, pas une vraie erreur serveur. Trois
        // policies restrictives peuvent en être la cause : messagerie désactivée
        // par le praticien (109), pas de relation avec lui (118), praticien en offre
        // gratuite (128) — d'où un message qui n'en désigne aucune en particulier.
        if (error.code === '42501') {
          throw new Error("Ce praticien ne peut pas recevoir de messages pour le moment.")
        }
        throw error
      }
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['messages', user?.id, vars.receiverId] })
      qc.invalidateQueries({ queryKey: ['conversation-partners'] })
    },
  })
}

// Résumé par contact (dernier message + nombre de non-lus), pour trier et
// signaler les nouvelles conversations dans la liste sans avoir à chercher
// manuellement la personne qui vient d'écrire.
// Construit la liste des conversations directement depuis la table
// `messages` (via une RPC SECURITY DEFINER) plutôt que depuis les RDV : plus
// fiable, résout aussi le prénom/nom de l'interlocuteur sans dépendre des
// policies RLS sur `profiles`/`users` qui bloquaient parfois silencieusement
// certains embeds.
export function useConversationPartners() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['conversation-partners', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_conversation_partners')
      if (error) throw error
      return (data ?? []) as {
        user_id: string
        first_name: string
        last_name: string
        avatar_url: string | null
        last_message_at: string
        last_message_content: string
        unread_count: number
      }[]
    },
    enabled: !!user,
    refetchInterval: 5000,
  })
}

export function useMarkConversationRead() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async (otherUserId: string) => {
      const { error } = await supabase
        .from('messages')
        .update({ is_read: true })
        .eq('receiver_id', user!.id)
        .eq('sender_id', otherUserId)
        .eq('is_read', false)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conversation-partners'] }),
  })
}

// Note : il n'existe plus de suppression de conversation côté base — elle
// supprimait les messages pour les deux personnes à la fois (une conversation
// est une donnée partagée). "Supprimer une conversation" est désormais un
// masquage 100% personnel (localStorage, voir hiddenIds/hiddenConvIds dans
// MessagesPage.tsx et DoctorDashboard.tsx) : ça ne retire rien à l'autre
// personne, qui garde tout son historique.

// Abonnement temps réel aux nouveaux messages reçus, partagé entre
// MessagesPage.tsx (patient) et DoctorDashboard.tsx (médecin) — logique
// identique dans les deux, seul le préfixe de canal changeait. Filtre côté
// serveur sur receiver_id : sans lui, ce canal se déclenchait sur CHAQUE
// message envoyé par n'importe quel utilisateur de la plateforme, pas
// seulement ceux adressés à cet utilisateur.
export function useMessagingRealtime(
  userId: string | undefined,
  channelPrefix: string,
  onNewMessage: (senderId: string) => void
) {
  const qc = useQueryClient()
  // Ref plutôt que dépendance directe : l'effet ne doit se ré-abonner que
  // si userId change, mais doit toujours appeler la DERNIÈRE version de
  // onNewMessage (ex: unhideContact, qui ferme sur hiddenIds) — sinon un
  // message arrivant après que la liste masquée ait changé retombe sur une
  // version obsolète du callback et le "révéler à l'arrivée d'un message"
  // ne se déclenche jamais.
  const onNewMessageRef = useRef(onNewMessage)
  onNewMessageRef.current = onNewMessage

  useEffect(() => {
    if (!userId) return
    const channel = supabase.channel(`${channelPrefix}-${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `receiver_id=eq.${userId}` }, (payload: any) => {
        qc.invalidateQueries({ queryKey: ['messages'] })
        qc.invalidateQueries({ queryKey: ['conversation-partners'] })
        // Si la personne qui vient d'écrire avait été masquée (suite à une
        // suppression de conversation de notre côté), on la ré-affiche : un
        // nouveau message mérite de réapparaître dans le feed, même sans
        // réponse de notre part.
        const m = payload.new
        if (m) onNewMessageRef.current(m.sender_id)
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [userId])
}

export function useNotifications() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['notifications', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('user_id', user!.id)
        .order('created_at', { ascending: false })
        .limit(20)
      if (error) throw error
      return data
    },
    enabled: !!user,
  })
}

export function useMarkNotificationsRead() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', user!.id)
        .eq('is_read', false)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  })
}

export function useDeleteNotification() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('notifications').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  })
}

export function useDeleteAllNotifications() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('notifications').delete().eq('user_id', user!.id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  })
}

export function useSpecialties() {
  return useQuery({
    queryKey: ['specialties'],
    queryFn: async () => {
      const { data, error } = await supabase.from('specialties').select('name').order('name')
      if (error) throw error
      return data.map(s => s.name)
    },
    staleTime: Infinity,
  })
}

// ─── ANIMALS ─────────────────────────────────────────────────

export function useAnimals() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['animals', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('animals')
        .select('*')
        .eq('owner_id', user!.id)
        .order('created_at', { ascending: false })
      if (error) throw error
      return data
    },
    enabled: !!user,
  })
}

export function useAnimal(id: string) {
  return useQuery({
    queryKey: ['animal', id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('animals')
        .select('*')
        .eq('id', id)
        .single()
      if (error) throw error
      return data
    },
    enabled: !!id,
  })
}

export function useCreateAnimal() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async (animal: {
      name: string
      species: string
      breed?: string
      date_of_birth?: string
      gender?: string
      weight_kg?: number
      microchip_number?: string
      tattoo_number?: string
      avatar_url?: string
    }) => {
      const { data, error } = await supabase
        .from('animals')
        .insert({ ...animal, owner_id: user!.id })
        .select()
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['animals'] }),
  })
}

export function useUpdateAnimal() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string; [key: string]: any }) => {
      const { error } = await supabase
        .from('animals')
        .update(updates)
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['animals'] }),
  })
}

export function useDeleteAnimal() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      // Fichiers de l'animal (photo + documents) relevés avant la suppression :
      // la base les efface en cascade, pas le stockage.
      const [{ data: animal }, { data: docs }] = await Promise.all([
        supabase.from('animals').select('avatar_url').eq('id', id).maybeSingle(),
        supabase.from('animal_documents').select('file_url').eq('animal_id', id),
      ])
      const { error } = await supabase.from('animals').delete().eq('id', id)
      if (error) throw error
      await removeStoredFiles([animal?.avatar_url, ...(docs ?? []).map((d: any) => d.file_url)])
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['animals'] }),
  })
}

// "vaccines" généralisée en "care_items" le 23/09/2026 (migration 100) :
// un même mécanisme (table, RLS, rappels) couvre désormais vaccin,
// vermifuge, bilan annuel et "autre" via le champ care_type, plutôt que
// de dupliquer toute la mécanique pour chaque nouveau type de suivi.
export type CareType = 'vaccine' | 'deworming' | 'checkup' | 'other'

// Version "plusieurs animaux" de useCareItems : une seule requête pour
// toute la liste "Mes animaux" (AnimalsPage.tsx) au lieu d'une par ligne
// (PetRow/AnimalDesktopCard en faisaient chacun 2 — poids + suivis — soit
// 2N requêtes en parallèle pour N animaux, repéré pendant l'audit perf du
// 23/09/2026). Colonnes minimales : la liste n'a besoin que de savoir s'il
// existe un suivi et sa prochaine échéance, pas le détail complet.
export function useAnimalsCareItems(animalIds: string[]) {
  return useQuery({
    queryKey: ['care_items-batch', ...animalIds],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('care_items')
        .select('animal_id, next_due_date')
        .in('animal_id', animalIds)
      if (error) throw error
      return data ?? []
    },
    enabled: animalIds.length > 0,
  })
}

export function useCareItems(animalId: string) {
  return useQuery({
    queryKey: ['care_items', animalId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('care_items')
        .select('*')
        .eq('animal_id', animalId)
        .order('date_administered', { ascending: false })
      if (error) throw error
      return data
    },
    enabled: !!animalId,
  })
}

export function useCreateCareItem() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (careItem: {
      animal_id: string
      care_type: CareType
      name: string
      date_administered: string
      next_due_date?: string
      administered_by?: string
      notes?: string
    }) => {
      const { error } = await supabase.from('care_items').insert(careItem)
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['care_items', vars.animal_id] }),
  })
}

export function useUpdateCareItem() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, animal_id, ...updates }: {
      id: string
      animal_id: string
      care_type?: CareType
      name?: string
      date_administered?: string
      next_due_date?: string
      administered_by?: string
      notes?: string
    }) => {
      const { error } = await supabase.from('care_items').update(updates).eq('id', id)
      if (error) throw error
      return animal_id
    },
    onSuccess: (animalId) => qc.invalidateQueries({ queryKey: ['care_items', animalId] }),
  })
}

export function useDeleteCareItem() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string; animal_id: string }) => {
      const { error } = await supabase.from('care_items').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['care_items', vars.animal_id] }),
  })
}

// Version "plusieurs animaux" de useWeightTracking — même raison que
// useAnimalsCareItems ci-dessus.
export function useAnimalsWeightTracking(animalIds: string[]) {
  return useQuery({
    queryKey: ['weight-batch', ...animalIds],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('weight_tracking')
        .select('animal_id, weight_kg, measured_at')
        .in('animal_id', animalIds)
        .order('measured_at', { ascending: true })
      if (error) throw error
      return data ?? []
    },
    enabled: animalIds.length > 0,
  })
}

export function useWeightTracking(animalId: string) {
  return useQuery({
    queryKey: ['weight', animalId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('weight_tracking')
        .select('*')
        .eq('animal_id', animalId)
        .order('measured_at', { ascending: true })
      if (error) throw error
      return data
    },
    enabled: !!animalId,
  })
}

export function useCreateWeight() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (entry: {
      animal_id: string
      weight_kg: number
      measured_at: string
      notes?: string
    }) => {
      const { error } = await supabase.from('weight_tracking').insert(entry)
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['weight', vars.animal_id] }),
  })
}

export function useUpdateWeight() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, animal_id, ...updates }: {
      id: string
      animal_id: string
      weight_kg?: number
      measured_at?: string
      notes?: string
    }) => {
      const { error } = await supabase.from('weight_tracking').update(updates).eq('id', id)
      if (error) throw error
      return animal_id
    },
    onSuccess: (animalId) => qc.invalidateQueries({ queryKey: ['weight', animalId] }),
  })
}

export function useDeleteWeight() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string; animal_id: string }) => {
      const { error } = await supabase.from('weight_tracking').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['weight', vars.animal_id] }),
  })
}

export function useHealthRecords(animalId: string) {
  return useQuery({
    queryKey: ['health_records', animalId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('health_records')
        .select('*')
        .eq('animal_id', animalId)
        .order('date', { ascending: false })
      if (error) throw error
      return data
    },
    enabled: !!animalId,
  })
}

// ── ANIMAL DOCUMENTS (onglet Documents du dossier animal) ────────────────────

// `uploaded_by` référence auth.users (pas public.profiles), donc pas
// d'embed PostgREST possible — on résout le nom via une seconde requête
// groupée sur `profiles.user_id`, qui existe pour tout le monde (patient
// comme praticien, créé automatiquement à l'inscription).
async function attachUploaderNames<T extends { uploaded_by: string }>(docs: T[]): Promise<(T & { uploaderName: string })[]> {
  const ids = [...new Set(docs.map(d => d.uploaded_by))]
  if (ids.length === 0) return docs as (T & { uploaderName: string })[]
  const { data: profilesData, error } = await supabase
    .from('profiles')
    .select('user_id, first_name, last_name')
    .in('user_id', ids)
  if (error) throw error
  const names = new Map<string, string>()
  ;(profilesData ?? []).forEach((p: any) => names.set(p.user_id, `${p.first_name} ${p.last_name}`.trim()))
  return docs.map(d => ({ ...d, uploaderName: names.get(d.uploaded_by) || 'Utilisateur' }))
}

export function useAnimalDocuments(animalId?: string) {
  return useQuery({
    queryKey: ['animal_documents', animalId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('animal_documents')
        .select('*')
        .eq('animal_id', animalId!)
        .order('created_at', { ascending: false })
      if (error) throw error
      return attachUploaderNames(data ?? [])
    },
    enabled: !!animalId,
  })
}

export type DocumentType = 'ordonnance' | 'analyse' | 'radio' | 'certificat' | 'autre'

export function useCreateAnimalDocument() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async ({ animal_id, file, label, document_type }: {
      animal_id: string; file: File; label?: string; document_type?: DocumentType
    }) => {
      const ext = file.name.split('.').pop()
      const path = `animals/${animal_id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
      const { error: uploadError } = await supabase.storage.from('documents').upload(path, file)
      if (uploadError) throw uploadError
      const { data: pub } = supabase.storage.from('documents').getPublicUrl(path)
      const { error } = await supabase.from('animal_documents').insert({
        animal_id,
        uploaded_by: user!.id,
        file_url: pub.publicUrl,
        file_name: file.name,
        file_type: file.type,
        label: label || undefined,
        document_type: document_type || 'autre',
      })
      if (error) throw error
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['animal_documents', vars.animal_id] })
      qc.invalidateQueries({ queryKey: ['patient-doctor-documents'] })
    },
  })
}

// Tous les documents (ordonnances, analyses, radios...) déposés par un
// praticien dans le dossier des animaux du patient connecté — pas ceux que
// le patient a lui-même envoyés, qu'il a déjà sous les yeux dans l'onglet
// "Documents" de chaque animal. La RLS "animal_documents: propriétaire voit
// les siens" limite déjà le résultat aux documents des animaux qui lui
// appartiennent ; on filtre ensuite côté client sur uploaded_by ≠
// owner_id (impossible à exprimer proprement en un seul filtre PostgREST
// puisque ce sont deux colonnes de deux tables différentes).
//
// Complété par les pièces jointes envoyées par le patient lui-même au
// moment de la prise de RDV (appointment_documents, étape 2 de BookPage) :
// une ordonnance jointe pour justifier un renouvellement, par exemple, doit
// rester consultable ici même si c'est le patient qui l'a déposée.
export function usePatientDoctorDocuments() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['patient-doctor-documents', user?.id],
    queryFn: async () => {
      const { data: animalDocs, error: animalErr } = await supabase
        .from('animal_documents')
        .select('*, animals(id, name, species, avatar_url, owner_id)')
        .order('created_at', { ascending: false })
      if (animalErr) throw animalErr
      const doctorAnimalDocs = (animalDocs ?? [])
        .filter((d: any) => d.uploaded_by !== d.animals?.owner_id)
        .map((d: any) => ({ ...d, source: 'animal' as const }))

      // RLS "appointment_documents: patient voit les siens" limite déjà le
      // résultat aux pièces jointes de ses propres RDV.
      const { data: apptDocs, error: apptErr } = await supabase
        .from('appointment_documents')
        .select('*, appointments(start_at, doctors(specialties, profiles!doctors_user_id_profiles_fkey(first_name, last_name)))')
        .order('created_at', { ascending: false })
      if (apptErr) throw apptErr
      const bookingDocs = (apptDocs ?? []).map((d: any) => ({ ...d, source: 'appointment' as const }))

      const merged = [...doctorAnimalDocs, ...bookingDocs].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      )
      return attachUploaderNames(merged)
    },
    enabled: !!user,
  })
}

export function useDeleteAnimalDocument() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string; animal_id: string }) => {
      // Adresse du fichier lue AVANT la suppression de la ligne, pour pouvoir
      // supprimer aussi le fichier réel (sinon il restait indéfiniment dans le
      // stockage). Un échec de lecture ne bloque pas la suppression elle-même.
      const { data: row } = await supabase.from('animal_documents').select('file_url').eq('id', id).maybeSingle()
      const { error } = await supabase.from('animal_documents').delete().eq('id', id)
      if (error) throw error
      await removeStoredFiles([row?.file_url])
    },
    // ['patient-doctor-documents'] manquait (présent sur useCreateAnimalDocument) :
    // le document supprimé restait visible dans la vue agrégée côté médecin.
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['animal_documents', vars.animal_id] })
      qc.invalidateQueries({ queryKey: ['patient-doctor-documents'] })
    },
  })
}

// ── PARTAGE DE DOSSIER ENTRE PRATICIENS (animal_referrals, migration 105) ────
// Un médecin avec un accès légitime à l'animal (RDV/cabinet) propose de
// transmettre le dossier à un confrère ; le propriétaire doit accepter
// avant que le confrère n'ait le moindre accès (lecture seule, limité à
// cet animal). Voir migrations 105/106 pour la mécanique RLS complète.

export function useCreateAnimalReferral() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (referral: { animal_id: string; referring_doctor_id: string; target_doctor_id: string; reason?: string }) => {
      const { error } = await supabase.from('animal_referrals').insert(referral)
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['animal-referrals', vars.animal_id] }),
  })
}

// Demandes en attente sur un animal, côté propriétaire — jointes aux
// profils des deux médecins pour l'affichage (nom du référent + du
// destinataire dans le bandeau d'accord).
// Tous les statuts : pending (à accepter/refuser) et accepted (révocable) sont
// actionnables ; declined/revoked s'affichent en simple historique (le
// propriétaire voit ainsi ce qu'il a refusé ou révoqué, au lieu que ça
// disparaisse sans trace — ajouté le 05/10/2026).
export function useOwnerReferralsForAnimal(animalId: string) {
  return useQuery({
    queryKey: ['animal-referrals', animalId, 'owner'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('animal_referrals')
        .select(`
          id, reason, status, created_at,
          referring_doctor:doctors!referring_doctor_id(id, profiles!doctors_user_id_profiles_fkey(first_name, last_name)),
          target_doctor:doctors!target_doctor_id(id, profiles!doctors_user_id_profiles_fkey(first_name, last_name))
        `)
        .eq('animal_id', animalId)
        .order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
    enabled: !!animalId,
  })
}

// Partages que CE praticien a envoyés pour cet animal, tous statuts — pour
// qu'il voie où en est chaque demande (en attente, acceptée, refusée...)
// sans avoir à demander au propriétaire. Policy "médecin référent voit ses
// envois" (migration 105).
export function useSentReferralsForAnimal(animalId: string, doctorId?: string) {
  return useQuery({
    queryKey: ['animal-referrals', animalId, 'sent', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('animal_referrals')
        .select(`
          id, reason, status, created_at,
          target_doctor:doctors!target_doctor_id(id, profiles!doctors_user_id_profiles_fkey(first_name, last_name))
        `)
        .eq('animal_id', animalId)
        .eq('referring_doctor_id', doctorId!)
        .order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
    enabled: !!animalId && !!doctorId,
  })
}

// Réponse du propriétaire : accepter/refuser une demande, ou révoquer un
// accès déjà accepté — même statut, transition validée côté serveur
// (trigger prevent_animal_referral_tampering, 105). .select().single()
// + PGRST116 : même garde-fou que useUpdateAppointmentStatus — une
// demande déjà répondue par ailleurs (autre onglet) ne doit jamais
// passer pour un succès silencieux.
export function useRespondToAnimalReferral() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; animal_id: string; status: 'accepted' | 'declined' | 'revoked' }) => {
      const { data, error } = await supabase
        .from('animal_referrals')
        .update({ status })
        .eq('id', id)
        .select('id')
        .single()
      if (error) {
        if (error.code === 'PGRST116') {
          throw new Error('Cette demande a déjà été traitée ou n\'existe plus.')
        }
        throw error
      }
      return data
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['animal-referrals', vars.animal_id] }),
  })
}

// Dossiers reçus en référence, côté médecin destinataire — pour la
// sous-section dédiée de DoctorDashboard (séparée de "Mes patients" :
// portée différente, un seul animal, pas tout le patient).
export function useReceivedReferrals(doctorId?: string) {
  return useQuery({
    queryKey: ['received-referrals', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('animal_referrals')
        .select(`
          id, reason, responded_at,
          animals(id, name, species, avatar_url),
          referring_doctor:doctors!referring_doctor_id(id, profiles!doctors_user_id_profiles_fkey(first_name, last_name))
        `)
        .eq('target_doctor_id', doctorId!)
        .eq('status', 'accepted')
        .order('responded_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
    enabled: !!doctorId,
  })
}

// Contexte d'un partage accepté pour CET animal + CE médecin — pour le
// bandeau "Reçu en référence de Dr X" sur AnimalHealthPage quand la page
// est atteinte via un partage plutôt qu'un lien cabinet/RDV classique.
export function useReferralContext(animalId: string, doctorId?: string) {
  return useQuery({
    queryKey: ['animal-referrals', animalId, 'context', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('animal_referrals')
        .select('id, reason, referring_doctor:doctors!referring_doctor_id(id, profiles!doctors_user_id_profiles_fkey(first_name, last_name))')
        .eq('animal_id', animalId)
        .eq('target_doctor_id', doctorId!)
        .eq('status', 'accepted')
        .maybeSingle()
      if (error) throw error
      return data
    },
    enabled: !!animalId && !!doctorId,
  })
}

// ── CLINICS ──────────────────────────────────────────────────────────────────

export function useMyClinic(doctorId?: string) {
  return useQuery({
    queryKey: ['clinic', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('clinic_members')
        .select('clinic_id, clinics(id, name, address, city, phone, logo_url, invite_code, owner_id, plan, max_practitioners)')
        .eq('doctor_id', doctorId!)
        .single()
      // PGRST116 = aucune ligne ("single()" sur 0 résultat) : cas légitime
      // "ce médecin n'a pas de cabinet". Toute autre erreur (réseau, RLS,
      // timeout) était traitée pareil avant ce correctif — un blip réseau
      // faisait passer un médecin membre d'un cabinet pour un médecin sans
      // cabinet, au lieu de laisser TanStack Query réessayer/signaler l'échec.
      if (error) {
        if (error.code === 'PGRST116') return null
        throw error
      }
      return (data?.clinics ?? null) as any
    },
    enabled: !!doctorId,
  })
}

// Fiche praticien publique (accessible sans connexion) : passe par une RPC
// SECURITY DEFINER car un embed direct clinic_members->clinics serait
// bloqué par le RLS pour un visiteur qui n'est ni owner ni membre.
export function useDoctorPublicClinic(doctorId?: string) {
  return useQuery({
    queryKey: ['doctor-public-clinic', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_doctor_clinic', { p_doctor_id: doctorId })
      if (error) throw error
      return (data?.[0] ?? null) as {
        clinic_id: string; clinic_name: string; address: string | null; city: string | null
        phone: string | null; logo_url: string | null; lat: number | null; lng: number | null
      } | null
    },
    enabled: !!doctorId,
  })
}

// Retirer un membre du cabinet — réservé au créateur (vérifié côté RPC,
// SECURITY DEFINER, car on ne connaît pas le détail du RLS de clinic_members
// pour ce genre d'opération croisée entre utilisateurs).
export function useRemoveClinicMember() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ clinicMemberId }: { clinicMemberId: string; clinicId: string }) => {
      const { error } = await supabase.rpc('remove_clinic_member', { p_clinic_member_id: clinicMemberId })
      if (error) throw new Error(error.message)
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['clinic_members', vars.clinicId] }),
  })
}

export function useClinicMembers(clinicId?: string) {
  return useQuery({
    queryKey: ['clinic_members', clinicId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('clinic_members')
        .select(`
          id, doctor_id, joined_at,
          doctors(id, specialties, user_id, consultation_price,
            profiles!doctors_user_id_profiles_fkey(first_name, last_name, avatar_url)
          )
        `)
        .eq('clinic_id', clinicId!)
      if (error) throw error
      return data ?? []
    },
    enabled: !!clinicId,
  })
}

// ── SECRÉTARIAT DE CABINET ────────────────────────────────────────────────

// Crée l'accès secrétariat (Edge Function invite-clinic-secretary : compte
// créé côté serveur avec un mot de passe généré, jamais choisi par la
// secrétaire, envoyé par email avec le propriétaire du cabinet en copie).
// Contrairement à l'email de confirmation de RDV, l'appel n'est pas
// best-effort : c'est l'action elle-même, ses erreurs doivent remonter à
// l'écran (email déjà utilisé, etc.).
// Codes d'erreur renvoyés par la fonction invite-clinic-secretary, en français.
const CLINIC_INVITE_ERRORS: Record<string, string> = {
  cabinet_not_active: "Le secrétariat est réservé aux cabinets abonnés. Activez l'abonnement cabinet pour inviter un secrétariat.",
}

export function useInviteClinicSecretary() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ clinicId, email }: { clinicId: string; email: string }) => {
      const { data, error } = await supabase.functions.invoke('invite-clinic-secretary', {
        body: { clinicId, email },
      })
      if (error) {
        // Sur une réponse non-2xx, supabase-js laisse `data` à null et met le
        // corps réel de la réponse dans `error.context` (un objet Response) —
        // sans ça, l'utilisateur ne voit que le message générique "Edge
        // Function returned a non-2xx status code" au lieu de l'erreur précise
        // renvoyée par la fonction (cabinet introuvable, email déjà utilisé...).
        let message = error.message
        try {
          const body = await (error as any).context?.json()
          if (body?.error) message = body.error
        } catch {}
        throw new Error(CLINIC_INVITE_ERRORS[message] ?? message)
      }
      if (data?.ok === false) throw new Error(CLINIC_INVITE_ERRORS[data.error] ?? data.error ?? "Erreur lors de l'invitation")
      return data
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['clinic_staff_list', vars.clinicId] }),
  })
}

// Liste des secrétaires déjà invitées (onglet Secrétariat du tableau de
// bord praticien) — RPC réservée au propriétaire du cabinet.
// Retire un compte secrétariat du cabinet — réservé au créateur, vérifié côté
// RPC (migration 115). Le compte est supprimé s'il n'appartient à aucun autre
// cabinet, sinon seul son lien avec celui-ci est retiré.
export function useRemoveClinicSecretary() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ clinicId, userId }: { clinicId: string; userId: string }) => {
      const { error } = await supabase.rpc('remove_clinic_secretary', { p_clinic_id: clinicId, p_user_id: userId })
      if (error) throw new Error(error.message)
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['clinic_staff_list', vars.clinicId] }),
  })
}

export function useClinicStaffList(clinicId?: string) {
  return useQuery({
    queryKey: ['clinic_staff_list', clinicId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_clinic_staff_list', { p_clinic_id: clinicId })
      if (error) throw error
      return data ?? []
    },
    enabled: !!clinicId,
  })
}

// Cabinet lié au compte secrétariat connecté via clinic_staff, pour
// amorcer son tableau de bord dédié. L'espace secrétariat est un compte
// à part entière (dashboard parallèle, jamais un accès ajouté à un
// compte praticien/patient existant) — restreint au rôle 'secretary'.
export function useMyClinicStaffInfo() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['my-clinic-staff-info', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_my_clinic_staff_info')
      if (error) throw error
      return data?.[0] ?? null
    },
    enabled: !!user && user.role === 'secretary',
  })
}

// Agenda du cabinet (tous les praticiens membres) sur une période — RPC
// autorisée au propriétaire, à un membre secrétariat, ou à un praticien du
// même cabinet (voir migration 048).
export function useClinicAgenda(clinicId?: string, from?: Date, to?: Date) {
  return useQuery({
    queryKey: ['clinic-agenda', clinicId, from?.toDateString(), to?.toDateString()],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_clinic_agenda', {
        p_clinic_id: clinicId,
        p_from: from!.toISOString(),
        p_to: to!.toISOString(),
      })
      if (error) throw error
      return data ?? []
    },
    enabled: !!clinicId && !!from && !!to,
  })
}

// Patientèle agrégée du cabinet — même autorisation que useClinicAgenda.
export function useClinicPatients(clinicId?: string) {
  return useQuery({
    queryKey: ['clinic-patients', clinicId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_clinic_patients', { p_clinic_id: clinicId })
      if (error) throw error
      return data ?? []
    },
    enabled: !!clinicId,
  })
}

export function useClinicAppointments(clinicId?: string) {
  return useQuery({
    queryKey: ['clinic_appointments', clinicId],
    queryFn: async () => {
      // Récupère tous les doctor_ids du cabinet
      const { data: members, error: membersError } = await supabase
        .from('clinic_members')
        .select('doctor_id')
        .eq('clinic_id', clinicId!)
      // Une erreur ici (réseau, RLS) rendait auparavant l'agenda du cabinet
      // silencieusement vide au lieu de signaler l'échec — risque de
      // double-booking si un praticien/secrétariat croit l'agenda vide.
      if (membersError) throw membersError
      if (!members || members.length === 0) return []
      const doctorIds = members.map(m => m.doctor_id)
      // `profiles!patient_id(...)` n'est pas un embed valide : patient_id
      // référence `users`, pas `profiles` directement (PostgREST renvoie
      // "Could not find a relationship"). Et un embed via `users!patient_id`
      // est bloqué par le RLS pour un praticien qui n'est ni l'utilisateur
      // ni admin (revient null silencieusement). Donc : deux requêtes
      // séparées puis fusion côté client, comme pour "Mes patients".
      // Colonnes explicites plutôt que "*" : voir useDoctorAppointments,
      // même raison (notes verrouillée en lecture, migration 080).
      const { data, error } = await supabase
        .from('appointments')
        .select(`id, patient_id, doctor_id, start_at, end_at, status, reason, created_at, updated_at, confirmed_by_patient_at,
          doctors!inner(specialties, user_id, profiles!doctors_user_id_profiles_fkey(first_name, last_name)),
          appointment_animals(animals(id, name, species))
        `)
        .in('doctor_id', doctorIds)
        .order('start_at')
      if (error) throw error

      const patientIds = [...new Set((data ?? []).map((a: any) => a.patient_id))]
      const ownerNames = new Map<string, { first_name: string; last_name: string }>()
      if (patientIds.length > 0) {
        const { data: profilesData, error: profErr } = await supabase
          .from('profiles')
          .select('user_id, first_name, last_name')
          .in('user_id', patientIds)
        if (profErr) throw profErr
        ;(profilesData ?? []).forEach((p: any) => ownerNames.set(p.user_id, p))
      }

      return (data ?? []).map((a: any) => ({
        ...a,
        patientProfile: ownerNames.get(a.patient_id) ?? null,
        animals: (a.appointment_animals ?? []).map((link: any) => link.animals).filter(Boolean),
      }))
    },
    enabled: !!clinicId,
    // Un RDV pris par un patient avec un collègue doit apparaître dans
    // l'agenda partagé sans que le praticien qui regarde le calendrier
    // ait besoin de recharger la page.
    refetchInterval: 10000,
  })
}

// Avis de tous les praticiens d'un cabinet (lecture publique), pour les statistiques du créateur.
export function useClinicReviews(doctorIds: string[]) {
  const sortedIds = [...doctorIds].sort()
  return useQuery({
    queryKey: ['clinic_reviews', sortedIds],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('reviews')
        .select('doctor_id, rating, created_at, doctor_reply')
        .in('doctor_id', sortedIds)
      if (error) throw error
      return (data ?? []) as { doctor_id: string; rating: number; created_at: string; doctor_reply: string | null }[]
    },
    enabled: sortedIds.length > 0,
  })
}

export function useCreateClinic() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ name, address, city, doctorId }: { name: string; address?: string; city?: string; doctorId: string }) => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('Non authentifié')

      const inviteCode = Math.random().toString(36).substring(2, 6).toUpperCase() +
                         Math.random().toString(36).substring(2, 6).toUpperCase()

      const { data: clinic, error } = await supabase
        .from('clinics')
        .insert({ name, address, city, owner_id: user.id, invite_code: inviteCode })
        .select()
        .single()
      if (error) throw new Error(error.message)

      const { error: memberError } = await supabase
        .from('clinic_members')
        .insert({ clinic_id: clinic.id, doctor_id: doctorId })
      if (memberError) throw new Error(memberError.message)

      return clinic
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['clinic', vars.doctorId] }),
  })
}

// Fermeture du cabinet par son créateur (ex. reprise d'une activité seule ou
// salariée) — delete direct autorisé par la policy "clinics: owner
// supprime" (migration 039). Le trigger clinics_prevent_deletion_with_members
// (migration 112) refuse côté serveur tant que d'autres praticiens sont
// encore membres : son message d'erreur (error.message) est déjà rédigé
// pour être affiché tel quel à l'utilisateur, comme les autres RPC/triggers
// métier de ce fichier.
export function useDeleteClinic() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ clinicId }: { clinicId: string; doctorId: string }) => {
      // .select() pour récupérer les lignes réellement supprimées : une
      // policy RLS qui refuse un delete ne renvoie AUCUNE erreur, juste 0
      // ligne — sans ce contrôle, l'écran annonçait "cabinet fermé" alors
      // que rien n'avait été supprimé (même piège que PGRST116 sur les
      // updates, voir useUpdateAppointmentStatus).
      const { data, error } = await supabase.from('clinics').delete().eq('id', clinicId).select('id')
      if (error) throw new Error(error.message)
      if (!data || data.length === 0) {
        throw new Error("Le cabinet n'a pas pu être supprimé (droits insuffisants ou déjà supprimé).")
      }
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['clinic', vars.doctorId] })
      qc.invalidateQueries({ queryKey: ['clinic_members', vars.clinicId] })
      qc.invalidateQueries({ queryKey: ['clinic_staff_list', vars.clinicId] })
    },
  })
}

export function useJoinClinic() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ inviteCode, doctorId }: { inviteCode: string; doctorId: string }) => {
      // Passe par une RPC SECURITY DEFINER : une requête directe sur `clinics`
      // est bloquée par le RLS tant qu'on n'est pas déjà membre du cabinet
      // (donc la recherche par code échouait toujours pour un nouveau membre).
      const { error } = await supabase.rpc('join_clinic_by_code', {
        p_invite_code: inviteCode.toUpperCase(),
        p_doctor_id: doctorId,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['clinic', vars.doctorId] }),
  })
}

export function useClinicServices(clinicId?: string) {
  return useQuery({
    queryKey: ['clinic_services', clinicId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('clinic_services')
        .select('*, doctors(id, user_id, specialties, profiles!doctors_user_id_profiles_fkey(first_name, last_name))')
        .eq('clinic_id', clinicId!)
        .order('created_at')
      if (error) throw error
      return data ?? []
    },
    enabled: !!clinicId,
  })
}

// Chaque membre du cabinet inscrit ses propres tarifs — la RPC détermine
// elle-même l'auteur (via auth.uid()) et vérifie l'appartenance au cabinet,
// impossible de créer un tarif au nom d'un autre praticien.
export function useAddClinicService() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ clinicId, name, price, duration, billingUnit = 'prestation' }: { clinicId: string; name: string; price: number | null; duration: string; billingUnit?: BillingUnit }) => {
      const { error } = await supabase.rpc('add_clinic_service', {
        p_clinic_id: clinicId, p_name: name, p_price: price, p_duration: duration, p_billing_unit: billingUnit,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['clinic_services', vars.clinicId] }),
  })
}

// Suppression réservée au praticien propriétaire du tarif, ou à l'admin du
// cabinet (vérifié côté RPC).
export function useDeleteClinicService() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string; clinicId: string }) => {
      const { error } = await supabase.rpc('delete_clinic_service', { p_service_id: id })
      if (error) throw new Error(error.message)
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['clinic_services', vars.clinicId] }),
  })
}

// Tarifs personnels d'un praticien SANS cabinet — même table que les
// tarifs de cabinet (clinic_services), mais avec clinic_id = null. Écriture
// directe (pas de RPC nécessaire) car il n'y a pas de logique
// cross-utilisateur à vérifier : le RLS suffit (voir migration 045).
export function useDoctorServices(doctorId?: string) {
  return useQuery({
    queryKey: ['doctor_services', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('clinic_services')
        .select('*')
        .eq('doctor_id', doctorId!)
        .is('clinic_id', null)
        .order('created_at')
      if (error) throw error
      return data ?? []
    },
    enabled: !!doctorId,
  })
}

export function useAddDoctorService() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ doctorId, name, price, duration, billingUnit = 'prestation' }: { doctorId: string; name: string; price: number | null; duration: string; billingUnit?: BillingUnit }) => {
      const { error } = await supabase
        .from('clinic_services')
        .insert({ doctor_id: doctorId, clinic_id: null, name, price, duration, billing_unit: billingUnit })
      if (error) throw new Error(error.message)
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['doctor_services', vars.doctorId] }),
  })
}

export function useDeleteDoctorService() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string; doctorId: string }) => {
      const { error } = await supabase.from('clinic_services').delete().eq('id', id)
      if (error) throw new Error(error.message)
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['doctor_services', vars.doctorId] }),
  })
}

export function useUpdateClinic() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, name, address, city, phone, logo_url }: { id: string; name: string; address?: string; city?: string; phone?: string; logo_url?: string }) => {
      const updates: Record<string, any> = { name, address, city, phone }
      if (logo_url !== undefined) updates.logo_url = logo_url
      const coords = await geocodeAddress(address, city)
      if (coords) { updates.lat = coords.lat; updates.lng = coords.lng }
      const { error } = await supabase
        .from('clinics')
        .update(updates)
        .eq('id', id)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['clinic'] }),
  })
}

export function useCreateHealthRecord() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (record: {
      animal_id: string
      date: string
      type: string
      title: string
      description?: string
      professional_name?: string
    }) => {
      const { error } = await supabase.from('health_records').insert(record)
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['health_records', vars.animal_id] }),
  })
}

export function useUpdateHealthRecord() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, animal_id, ...updates }: {
      id: string
      animal_id: string
      date?: string
      type?: string
      title?: string
      description?: string
      professional_name?: string
    }) => {
      const { error } = await supabase.from('health_records').update(updates).eq('id', id)
      if (error) throw error
      return animal_id
    },
    onSuccess: (animalId) => qc.invalidateQueries({ queryKey: ['health_records', animalId] }),
  })
}

export function useDeleteHealthRecord() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string; animal_id: string }) => {
      const { error } = await supabase.from('health_records').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['health_records', vars.animal_id] }),
  })
}

export function useUpdateProfile() {
  const { profile, setProfile } = useAuthStore()
  return useMutation({
    mutationFn: async (updates: {
      first_name?: string
      last_name?: string
      phone?: string
      address?: string
      emergency_contact_name?: string
      emergency_contact_phone?: string
      avatar_url?: string
    }) => {
      if (!profile) throw new Error('Profil non chargé')
      const { data, error } = await supabase
        .from('profiles')
        .update(updates)
        .eq('user_id', profile.user_id)
        .select()
        .single()
      if (error) throw error
      return data
    },
    onSuccess: (data) => {
      // setProfile(data) est la vraie source de vérité lue partout (store
      // Zustand) — aucun useQuery(['profile']) n'existe dans le code,
      // l'invalidation qui était ici ne faisait donc rien.
      setProfile(data)
    },
  })
}

// Tuto de première connexion terminé ou fermé (voir OnboardingTour.tsx).
// Le store est mis à jour AVANT la requête : la visite disparaît tout de
// suite et ne peut pas se relancer par un re-rendu pendant l'aller-retour
// réseau. Si la requête échoue, le store est de toute façon réhydraté depuis
// la base à la prochaine connexion (le tuto se rejouera alors une fois).
export function useCompleteOnboarding() {
  const { profile, setProfile } = useAuthStore()
  return useMutation({
    mutationFn: async () => {
      if (!profile) throw new Error('Profil non chargé')
      const completedAt = new Date().toISOString()
      setProfile({ ...profile, onboarding_completed_at: completedAt })
      const { error } = await supabase
        .from('profiles')
        .update({ onboarding_completed_at: completedAt })
        .eq('user_id', profile.user_id)
      if (error) throw error
    },
  })
}

export function useUpdateDoctor() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async (updates: {
      specialties?: string[]
      bio?: string
      city?: string
      address?: string
      consultation_price?: number
      accepted_species?: string[]
      home_visit?: boolean
      messaging_enabled?: boolean
      is_listed?: boolean
    }) => {
      if (!user) throw new Error('Utilisateur non connecté')
      const payload: typeof updates & { lat?: number; lng?: number } = { ...updates }
      if (updates.city !== undefined || updates.address !== undefined) {
        const coords = await geocodeAddress(updates.address, updates.city)
        if (coords) { payload.lat = coords.lat; payload.lng = coords.lng }
      }
      const { error } = await supabase
        .from('doctors')
        .update(payload)
        .eq('user_id', user.id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['currentDoctor'] })
      qc.invalidateQueries({ queryKey: ['doctors'] })
    },
  })
}

// Suppression définitive du compte (RDV, animaux/dossiers de santé,
// cabinet possédé, messages, avis, etc.) via une RPC SECURITY DEFINER —
// nécessaire car le client ne peut pas supprimer une ligne auth.users, et
// certaines tables (appointments) ont une contrainte "on delete restrict"
// qui bloquerait sinon toute suppression dès qu'un RDV existe.
//
// Avec un abonnement en cours ou une carte enregistrée (`endSubscription`, nom historique), la fonction Edge delete-my-account
// programme d'abord la fin de l'abonnement chez Stripe puis supprime le compte : la
// personne n'a pas à passer par un écran de résiliation (indispensable dans l'application
// native, où aucun écran de paiement n'existe). Sans abonnement, appel direct de la RPC.
export function useDeleteAccount() {
  return useMutation({
    mutationFn: async (opts?: { endSubscription?: boolean }) => {
      if (opts?.endSubscription) {
        const { data, error } = await supabase.functions.invoke('delete-my-account', { body: {} })
        if (error) {
          let body: { error?: string; message?: string } | undefined
          try { body = await (error as any).context?.json() } catch { /* corps illisible */ }
          throw new Error(body?.error === 'delete_failed' && body.message ? body.message : billingErrorMessage(body?.error))
        }
        if (!data?.ok) throw new Error(data?.error === 'delete_failed' && data.message ? data.message : billingErrorMessage(data?.error))
        return
      }
      const { error } = await supabase.rpc('delete_my_account')
      if (error) throw new Error(error.message)
    },
  })
}

// Droit à la portabilité (RGPD, art. 20) — agrège toutes les données
// personnelles de l'utilisateur connecté via une RPC SECURITY DEFINER
// (voir migration 050_export_my_data.sql) et renvoie l'objet JSON brut ;
// le composant appelant se charge de proposer le téléchargement.
export function useExportMyData() {
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('export_my_data')
      if (error) throw new Error(error.message)
      return data
    },
  })
}

// ── NOTIFICATIONS PUSH NAVIGATEUR ──────────────────────────────────────────

export function usePushSubscriptionStatus() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['push-subscription-status', user?.id],
    queryFn: async () => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        return { supported: false, subscribed: false }
      }
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()
      return { supported: true, subscribed: !!subscription }
    },
    enabled: !!user,
  })
}

export function useEnablePushNotifications() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  return useMutation({
    mutationFn: async () => {
      // Repéré le 23/09/2026 : cette clé a été absente des variables
      // d'environnement de production pendant un temps (jamais configurée
      // sur Vercel) sans qu'aucun message clair ne le signale — l'appel
      // plantait avec "Cannot read properties of undefined (reading
      // 'length')" dans urlBase64ToUint8Array, un message qui ne dit rien
      // sur la vraie cause à quelqu'un cliquant sur "Activer les
      // notifications".
      if (!import.meta.env.VITE_VAPID_PUBLIC_KEY) {
        throw new Error("Notifications push indisponibles pour l'instant (configuration manquante). Réessayez plus tard.")
      }

      const permission = await Notification.requestPermission()
      // « denied » arrive aussi tout seul, sans question posée, en navigation
      // privée (Safari) : le message le dit, sinon « refusée » laisse croire à une
      // panne de l'application (constaté le 11/10/2026).
      if (permission === 'denied') {
        throw new Error("Permission refusée : les notifications sont bloquées par le navigateur (c'est toujours le cas en navigation privée). Autorisez-les dans ses réglages, ou utilisez une fenêtre normale.")
      }
      if (permission !== 'granted') throw new Error("Notifications non autorisées : cliquez sur Activer, puis sur Autoriser quand le navigateur vous le demande.")

      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(import.meta.env.VITE_VAPID_PUBLIC_KEY as string) as BufferSource,
      })
      const json = subscription.toJSON()

      const { error } = await supabase.from('push_subscriptions').upsert({
        user_id: user!.id,
        endpoint: json.endpoint!,
        p256dh: json.keys!.p256dh,
        auth: json.keys!.auth,
      }, { onConflict: 'user_id,endpoint' })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['push-subscription-status'] }),
  })
}

export function useDisablePushNotifications() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()
      if (!subscription) return
      // Erreur non vérifiée auparavant : si la suppression échouait (RLS,
      // réseau), on désabonnait quand même côté navigateur — la ligne
      // restait en base, et un futur envoi de rappel tentait de livrer vers
      // un endpoint mort.
      const { error } = await supabase.from('push_subscriptions').delete().eq('endpoint', subscription.endpoint)
      if (error) throw error
      await subscription.unsubscribe()
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['push-subscription-status'] }),
  })
}

// ── FLUX CALENDRIER ABONNABLE (praticien) ──────────────────────────────────
// Le jeton n'est jamais stocké sur `doctors` (table publiquement lisible,
// voir migration 086) : ces deux RPC résolvent le doctor_id depuis
// auth.uid() côté serveur, le client ne passe jamais de doctor_id en
// paramètre.

export function useCalendarFeedToken() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['calendar-feed-token', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_my_calendar_feed_token')
      if (error) throw error
      return data as string
    },
    enabled: !!user && user.role === 'doctor',
  })
}

export function useRegenerateCalendarFeedToken() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('regenerate_my_calendar_feed_token')
      if (error) throw error
      return data as string
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['calendar-feed-token'] }),
  })
}

// ── VÉRIFICATION PRATICIEN (documents justificatifs) ──────────────────────────

export function useDoctorVerificationDocuments(doctorId?: string) {
  return useQuery({
    queryKey: ['doctor_verification_documents', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('doctor_verification_documents')
        .select('*')
        .eq('doctor_id', doctorId!)
        .order('created_at', { ascending: false })
      if (error) throw error
      // file_url stocke le CHEMIN de stockage (pas une URL signée figée) —
      // un lien signé à durée fixe stocké tel quel expirait sans jamais
      // pouvoir être régénéré, cassant l'examen des documents par l'admin
      // un an après coup. Re-signé à chaque lecture, valable 1h. Les lignes
      // créées avant ce correctif ont encore une URL complète (commence par
      // http) en base : on la garde telle quelle plutôt que de la re-signer.
      const withFreshUrls = await Promise.all((data ?? []).map(async (doc: any) => {
        if (!doc.file_url || doc.file_url.startsWith('http')) return doc
        const { data: signed } = await supabase.storage
          .from('verification-documents')
          .createSignedUrl(doc.file_url, 60 * 60)
        return signed?.signedUrl ? { ...doc, file_url: signed.signedUrl } : doc
      }))
      return withFreshUrls
    },
    enabled: !!doctorId,
  })
}

export function useUploadVerificationDocument() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ doctorId, file, documentType, label }: { doctorId: string; file: File; documentType: string; label?: string }) => {
      const ext = file.name.split('.').pop()
      const path = `${doctorId}/${Date.now()}.${ext}`
      const { error: uploadError } = await supabase.storage.from('verification-documents').upload(path, file)
      if (uploadError) throw uploadError
      const { error } = await supabase.from('doctor_verification_documents').insert({
        doctor_id: doctorId,
        file_url: path,
        file_name: file.name,
        document_type: documentType,
        document_label: label?.trim() || null,
      })
      if (error) throw error

      // Email aux admins (Edge Function send-doctor-document-notification,
      // service Resend) en plus de la notification in-app déjà créée par le
      // trigger DB — best-effort, comme send-appointment-confirmation : le
      // document reste déposé même si l'email échoue.
      try {
        await supabase.functions.invoke('send-doctor-document-notification', {
          body: { doctorId, documentType, documentLabel: label?.trim() || null },
        })
      } catch (emailError) {
        console.error('Notification email admin non envoyée :', emailError)
      }
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['doctor_verification_documents', vars.doctorId] }),
  })
}

export function useDeleteVerificationDocument() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string; doctorId: string }) => {
      const { error } = await supabase.from('doctor_verification_documents').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['doctor_verification_documents', vars.doctorId] }),
  })
}

// ── ADMINISTRATION — vérification des praticiens ───────────────────────────────
// RPC SECURITY DEFINER (migration 051) : chacune vérifie is_admin() côté
// serveur, indépendamment de ce que le client envoie.

export function useAdminPendingDoctors() {
  return useQuery({
    queryKey: ['admin_pending_doctors'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_pending_doctors')
      if (error) throw error
      return (data ?? []) as any[]
    },
  })
}

export function useAdminPendingDoctorsCount() {
  return useQuery({
    queryKey: ['admin_pending_doctors_count'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_pending_doctors_count')
      if (error) throw error
      return (data ?? 0) as number
    },
  })
}

export function useAdminReviewDoctor() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ doctorId, approve, reason }: { doctorId: string; approve: boolean; reason?: string }) => {
      const { error } = await supabase.rpc('admin_review_doctor', {
        p_doctor_id: doctorId,
        p_approve: approve,
        p_reason: reason ?? null,
      })
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin_pending_doctors'] })
      qc.invalidateQueries({ queryKey: ['admin_pending_doctors_count'] })
      qc.invalidateQueries({ queryKey: ['admin_doctors_by_status'] })
      qc.invalidateQueries({ queryKey: ['admin_platform_stats'] })
    },
  })
}

// Offre d'un praticien (gratuite / abonnement), lue directement sur `doctors` :
// l'admin y a accès par la RLS (is_admin()), et on évite de réécrire la grosse
// RPC admin_doctor_detail pour un seul champ.
export function useAdminDoctorPlan(doctorId?: string) {
  return useQuery({
    queryKey: ['admin_doctor_plan', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase.from('doctors').select('plan').eq('id', doctorId!).single()
      if (error) throw error
      return (data?.plan ?? 'pro') as 'free' | 'pro'
    },
    enabled: !!doctorId,
  })
}

export function useAdminSetDoctorPlan() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ doctorId, plan }: { doctorId: string; plan: 'free' | 'pro' }) => {
      const { error } = await supabase.rpc('admin_set_doctor_plan', { p_doctor_id: doctorId, p_plan: plan })
      if (error) throw error
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['admin_doctor_plan', vars.doctorId] })
      qc.invalidateQueries({ queryKey: ['admin_doctor_flags'] })
      qc.invalidateQueries({ queryKey: ['doctor', vars.doctorId] })
      qc.invalidateQueries({ queryKey: ['doctors'] })
    },
  })
}

// Offre et visibilité de TOUS les praticiens, pour les pastilles des listes de
// l'administration (l'admin lit `doctors` en entier grâce à is_admin() dans la
// policy de lecture). Évite de réécrire chaque RPC de liste pour deux champs.
export type AdminDoctorFlags = Record<string, { plan: 'free' | 'pro'; is_listed: boolean }>

export function useAdminDoctorFlags() {
  return useQuery({
    queryKey: ['admin_doctor_flags'],
    queryFn: async () => {
      const { data, error } = await supabase.from('doctors').select('id, plan, is_listed')
      if (error) throw error
      const flags: AdminDoctorFlags = {}
      for (const d of data ?? []) flags[d.id] = { plan: (d.plan ?? 'pro') as 'free' | 'pro', is_listed: d.is_listed !== false }
      return flags
    },
  })
}

export function useAdminClinicFlags() {
  return useQuery({
    queryKey: ['admin_clinic_flags'],
    queryFn: async () => {
      const { data, error } = await supabase.from('clinics').select('id, plan')
      if (error) throw error
      const flags: Record<string, 'free' | 'cabinet'> = {}
      for (const c of data ?? []) flags[c.id] = (c.plan ?? 'cabinet') as 'free' | 'cabinet'
      return flags
    },
  })
}

// Même chose pour l'offre d'un cabinet (gratuit = non activé / abonnement cabinet).
export function useAdminClinicPlan(clinicId?: string | null) {
  return useQuery({
    queryKey: ['admin_clinic_plan', clinicId],
    queryFn: async () => {
      const { data, error } = await supabase.from('clinics').select('plan').eq('id', clinicId!).single()
      if (error) throw error
      return (data?.plan ?? 'cabinet') as 'free' | 'cabinet'
    },
    enabled: !!clinicId,
  })
}

export function useAdminSetClinicPlan() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ clinicId, plan }: { clinicId: string; plan: 'free' | 'cabinet' }) => {
      const { error } = await supabase.rpc('admin_set_clinic_plan', { p_clinic_id: clinicId, p_plan: plan })
      if (error) throw error
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['admin_clinic_plan', vars.clinicId] })
      qc.invalidateQueries({ queryKey: ['admin_clinic_flags'] })
      qc.invalidateQueries({ queryKey: ['clinic'] })
    },
  })
}

// Vue d'ensemble de la plateforme (compteurs + séries pour les graphiques)
// — migration 056, complétée en migration 057 (signups_weekly,
// appointments_by_status).
export function useAdminPlatformStats() {
  return useQuery({
    queryKey: ['admin_platform_stats'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_platform_stats')
      if (error) throw error
      return data as {
        patients_count: number; doctors_count: number; doctors_pending: number
        doctors_verified: number; doctors_rejected: number; secretaries_count: number
        clinics_count: number; appointments_total: number; appointments_upcoming: number
        reviews_count: number; reports_pending: number
        signups_weekly: { week_start: string; doctors: number; patients: number }[]
        appointments_by_status: { pending: number; confirmed: number; completed: number; cancelled: number; no_show: number }
      }
    },
  })
}

// Dossier complet des praticiens (profil + documents) filtrable par statut
// de vérification — contrairement à useAdminPendingDoctors, couvre aussi
// les praticiens déjà validés ou rejetés (migration 056).
export function useAdminDoctorsByStatus(status: 'pending' | 'verified' | 'rejected' | null) {
  return useQuery({
    queryKey: ['admin_doctors_by_status', status],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_doctors_by_status', { p_status: status })
      if (error) throw error
      return (data ?? []) as any[]
    },
    // p_status=null renvoie TOUS les praticiens de la plateforme (voir la
    // RPC) — sans ce garde-fou, les deux appels "verified"/"rejected" de
    // AdminDashboard passaient status=null au chargement de l'onglet
    // "pending" par défaut et déclenchaient chacun un fetch complet inutile.
    enabled: status !== null,
  })
}

// Fiche praticien exhaustive (coordonnées, cabinet, statistiques de
// rendez-vous) pour la vue détail cliquée depuis une liste — migration 057.
export function useAdminDoctorDetail(doctorId: string | null) {
  return useQuery({
    queryKey: ['admin_doctor_detail', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_doctor_detail', { p_doctor_id: doctorId })
      if (error) throw error
      return data as any
    },
    enabled: !!doctorId,
  })
}

// Tous les avis de la plateforme, pour repérer les avis très négatifs
// depuis la carte "Avis publiés" de la vue d'ensemble admin — tri/filtre
// (note, date) gérés côté client vu le faible volume (migration 058).
export function useAdminReviews() {
  return useQuery({
    queryKey: ['admin_reviews'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_reviews')
      if (error) throw error
      return (data ?? []) as any[]
    },
  })
}

// Profils propriétaires d'animaux — symétrique aux dossiers praticiens,
// atteint depuis la carte "Propriétaires" de la vue d'ensemble admin
// (migration 059).
export function useAdminPatients() {
  return useQuery({
    queryKey: ['admin_patients'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_patients')
      if (error) throw error
      return (data ?? []) as any[]
    },
  })
}

export function useAdminPatientDetail(userId: string | null) {
  return useQuery({
    queryKey: ['admin_patient_detail', userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_patient_detail', { p_user_id: userId })
      if (error) throw error
      return data as any
    },
    enabled: !!userId,
  })
}

// Dossiers cabinets — troisième type de profil consultable depuis l'espace
// admin, atteint depuis la carte "Cabinets" de la vue d'ensemble (migration 060).
export function useAdminClinics() {
  return useQuery({
    queryKey: ['admin_clinics'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_clinics')
      if (error) throw error
      return (data ?? []) as any[]
    },
  })
}

export function useAdminClinicDetail(clinicId: string | null) {
  return useQuery({
    queryKey: ['admin_clinic_detail', clinicId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_clinic_detail', { p_clinic_id: clinicId })
      if (error) throw error
      return data as any
    },
    enabled: !!clinicId,
  })
}

// Comptes secrétariat — atteint depuis la carte "Secrétariats" de la vue
// d'ensemble admin (migration 061). Chaque ligne renvoie vers la fiche
// du cabinet associé (AdminClinicDetail), pas de fiche dédiée séparée.
export function useAdminSecretaries() {
  return useQuery({
    queryKey: ['admin_secretaries'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_secretaries')
      if (error) throw error
      return (data ?? []) as any[]
    },
  })
}

// Rendez-vous de la plateforme (500 plus récents), atteint depuis les
// cartes "RDV à venir" / "RDV au total" de la vue d'ensemble admin
// (migration 061) — filtre appliqué côté client.
export function useAdminAppointments() {
  return useQuery({
    queryKey: ['admin_appointments'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_appointments')
      if (error) throw error
      return (data ?? []) as any[]
    },
  })
}

// ── ADMINISTRATION — modération avancée (migration 063) ────────────────────
// Suppression d'avis, suspension de compte, signalements, journal d'actions.

// Signaler un avis ou un praticien — utilisable par n'importe quel
// utilisateur connecté (bouton "Signaler" sur DoctorPage).
export function useCreateReport() {
  return useMutation({
    mutationFn: async ({ targetType, targetId, reason }: { targetType: 'review' | 'doctor'; targetId: string; reason: string }) => {
      const { error } = await supabase.rpc('create_report', {
        p_target_type: targetType, p_target_id: targetId, p_reason: reason,
      })
      if (error) throw error
    },
  })
}

export function useAdminReports() {
  return useQuery({
    queryKey: ['admin_reports'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_reports')
      if (error) throw error
      return (data ?? []) as any[]
    },
  })
}

// Résultat de l'email de retour envoyé au praticien qui a signalé un avis :
//   sent    : email parti ;
//   skipped : rien à envoyer (signalement d'un praticien, ou déjà envoyé) ;
//   failed  : la clôture a réussi mais l'email n'est pas parti — l'écran admin le
//             dit, pour que ça ne passe pas pour un succès silencieux.
export type ReportFeedbackResult = 'sent' | 'skipped' | 'failed'

export type ReportFeedbackOutcome = { feedback: ReportFeedbackResult; reason?: string }

export function useAdminResolveReport() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ reportId, status, note }: { reportId: string; status: 'resolved' | 'dismissed'; note?: string }): Promise<ReportFeedbackOutcome> => {
      const { error } = await supabase.rpc('admin_resolve_report', {
        p_report_id: reportId, p_status: status, p_note: note ?? null,
      })
      if (error) throw error

      // Best-effort : la clôture du signalement ne dépend jamais de cet email.
      let feedback: ReportFeedbackResult = 'failed'
      let reason: string | undefined
      try {
        const { data, error: fnError } = await supabase.functions.invoke('send-report-feedback', { body: { reportId } })
        if (!fnError && data?.emailSent) feedback = 'sent'
        else if (!fnError && data?.skipped) { feedback = 'skipped'; reason = data.skipped }
      } catch (e) {
        console.error('Email de retour au praticien non envoyé :', e)
      }
      return { feedback, reason }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin_reports'] })
      qc.invalidateQueries({ queryKey: ['admin_platform_stats'] })
      qc.invalidateQueries({ queryKey: ['admin_actions_log'] })
    },
  })
}

export function useAdminDeleteReview() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (reviewId: string) => {
      const { error } = await supabase.rpc('admin_delete_review', { p_review_id: reviewId })
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin_reviews'] })
      qc.invalidateQueries({ queryKey: ['admin_platform_stats'] })
      qc.invalidateQueries({ queryKey: ['admin_actions_log'] })
    },
  })
}

export function useAdminSuspendUser() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ userId, reason }: { userId: string; reason?: string }) => {
      const { error } = await supabase.rpc('admin_suspend_user', { p_user_id: userId, p_reason: reason ?? null })
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin_patient_detail'] })
      qc.invalidateQueries({ queryKey: ['admin_doctor_detail'] })
      qc.invalidateQueries({ queryKey: ['admin_actions_log'] })
      // Les listes (pas seulement la fiche détail ouverte) affichent aussi
      // le statut de suspension — restaient périmées si une liste restait
      // montée en parallèle du modal de détail.
      qc.invalidateQueries({ queryKey: ['admin_patients'] })
      qc.invalidateQueries({ queryKey: ['admin_doctors_by_status'] })
    },
  })
}

export function useAdminUnsuspendUser() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await supabase.rpc('admin_unsuspend_user', { p_user_id: userId })
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin_patient_detail'] })
      qc.invalidateQueries({ queryKey: ['admin_doctor_detail'] })
      qc.invalidateQueries({ queryKey: ['admin_actions_log'] })
      qc.invalidateQueries({ queryKey: ['admin_patients'] })
      qc.invalidateQueries({ queryKey: ['admin_doctors_by_status'] })
    },
  })
}

export function useAdminActionsLog() {
  return useQuery({
    queryKey: ['admin_actions_log'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_actions_log')
      if (error) throw error
      return (data ?? []) as any[]
    },
  })
}

// ── ABONNEMENT (Stripe) ──────────────────────────────────────────────────────
// Les fonctions Edge de paiement renvoient `{ ok, url }` ou `{ ok: false, error: <code> }`.
// Sur une réponse non-2xx, supabase-js met le corps dans `error.context` : on en
// extrait le code pour afficher un message précis en français (billingErrorMessage).
// L'erreur porte le code de la fonction (`code`) en plus du message en français : l'écran s'en sert pour
// proposer un secours (ex. la page de paiement classique quand la banque refuse la carte enregistrée).
export class BillingError extends Error {
  code: string | undefined
  constructor(code: string | undefined) {
    super(billingErrorMessage(code))
    this.code = code
  }
}

async function billingFunctionCall(name: string, body: Record<string, unknown>): Promise<any> {
  const { data, error } = await supabase.functions.invoke(name, { body })
  if (error) {
    let code: string | undefined
    try { code = (await (error as any).context?.json())?.error } catch { /* corps illisible */ }
    throw new BillingError(code)
  }
  if (!data?.ok) throw new BillingError(data?.error)
  return data
}

async function billingFunctionUrl(name: string, body: Record<string, unknown>): Promise<string> {
  const data = await billingFunctionCall(name, body)
  if (!data.url) throw new BillingError(undefined)
  return data.url as string
}

// Démarre le paiement : renvoie l'adresse de la page Stripe, vers laquelle l'appelant
// redirige. L'offre n'est activée que plus tard, par la confirmation signée de Stripe.
export function useStartCheckout() {
  return useMutation({
    mutationFn: ({ plan, clinicName, clinicCity }: { plan: 'pro' | 'cabinet'; clinicName?: string; clinicCity?: string }) =>
      billingFunctionUrl('create-checkout-session', { plan, clinicName, clinicCity }),
  })
}

// Demande de devis « Grand cabinet » (plus de 5 praticiens) : la fonction Edge valide,
// enregistre la demande et envoie les emails (voir request-cabinet-quote). Les messages
// d'erreur viennent du code renvoyé (quoteErrorMessage).
export function useRequestCabinetQuote() {
  return useMutation({
    mutationFn: async (input: QuoteInput) => {
      const { data, error } = await supabase.functions.invoke('request-cabinet-quote', { body: input })
      if (error) {
        let code: string | undefined
        try { code = (await (error as any).context?.json())?.error } catch { /* corps illisible */ }
        throw new Error(quoteErrorMessage(code))
      }
      if (!data?.ok) throw new Error(quoteErrorMessage(data?.error))
      return { adminNotified: data.adminNotified === true, confirmationSent: data.confirmationSent === true }
    },
  })
}

export interface QuoteRequestRow {
  id: string
  created_at: string
  requester_name: string | null
  requester_email: string
  clinic_name: string
  city: string | null
  practitioner_count: number
  practitioner_count_next_year: number | null
  secretary_count: number
  phone: string | null
  message: string | null
  status: QuoteStatus
  admin_note: string | null
  admin_notified_at: string | null
  // Offre et lien de paiement (migration 136)
  offer_price_cents: number | null
  offer_max_practitioners: number | null
  payment_token: string | null
  payment_prepared_at: string | null
  checkout_started_at: string | null
  paid_at: string | null
}

// Administration : toutes les demandes de devis, les plus récentes d'abord.
export function useAdminQuoteRequests() {
  return useQuery({
    queryKey: ['admin_quote_requests'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('quote_requests')
        .select('id, created_at, requester_name, requester_email, clinic_name, city, practitioner_count, practitioner_count_next_year, secretary_count, phone, message, status, admin_note, admin_notified_at, offer_price_cents, offer_max_practitioners, payment_token, payment_prepared_at, checkout_started_at, paid_at')
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data ?? []) as QuoteRequestRow[]
    },
  })
}

export function useAdminUpdateQuoteRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, status, adminNote }: { id: string; status?: QuoteStatus; adminNote?: string }) => {
      const patch: Record<string, unknown> = {}
      if (status) patch.status = status
      if (adminNote !== undefined) patch.admin_note = adminNote.trim() || null
      const { error } = await supabase.from('quote_requests').update(patch).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin_quote_requests'] }),
  })
}

// Lien de paiement d'un devis : l'admin fixe le prix et la limite, l'application renvoie le jeton
// du lien (/paiement-devis/<jeton>) qu'elle joint à son devis (migration 136).
export function useAdminPrepareQuotePayment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ quoteId, maxPractitioners, priceCents }: { quoteId: string; maxPractitioners: number; priceCents: number }) => {
      const { data, error } = await supabase.rpc('admin_prepare_quote_payment', {
        p_quote_id: quoteId, p_max: maxPractitioners, p_price_cents: priceCents,
      })
      if (error) throw error
      return data as string
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin_quote_requests'] }),
  })
}

export function useAdminClearQuotePayment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (quoteId: string) => {
      const { error } = await supabase.rpc('admin_clear_quote_payment', { p_quote_id: quoteId })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin_quote_requests'] }),
  })
}

// Côté cabinet : l'offre associée à son lien. La base ne renvoie que SA demande (RLS) ;
// un lien d'un autre compte donne donc « introuvable ».
export function useQuoteOffer(token?: string) {
  return useQuery({
    queryKey: ['quote_offer', token],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('quote_requests')
        .select('clinic_name, offer_price_cents, offer_max_practitioners, paid_at')
        .eq('payment_token', token!)
        .maybeSingle()
      if (error) throw error
      return data as { clinic_name: string; offer_price_cents: number | null; offer_max_practitioners: number | null; paid_at: string | null } | null
    },
    enabled: !!token,
  })
}

// Ouvre la page de paiement Stripe du devis ; renvoie son adresse (même gestion d'erreur que
// pour l'abonnement normal : messages en français).
export function useStartQuoteCheckout() {
  return useMutation({
    mutationFn: ({ token }: { token: string }) => billingFunctionUrl('create-quote-checkout', { token }),
  })
}

// Limite de praticiens d'un cabinet abonné : NULL = défaut (5). Relevée à la main par
// l'admin quand un devis « grand cabinet » est accepté (migration 135).
export function useAdminClinicMax(clinicId?: string | null) {
  return useQuery({
    queryKey: ['admin_clinic_max', clinicId],
    queryFn: async () => {
      const { data, error } = await supabase.from('clinics').select('max_practitioners').eq('id', clinicId!).single()
      if (error) throw error
      return (data?.max_practitioners ?? null) as number | null
    },
    enabled: !!clinicId,
  })
}

export function useAdminSetClinicMax() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ clinicId, max }: { clinicId: string; max: number | null }) => {
      const { error } = await supabase.rpc('admin_set_clinic_max_practitioners', { p_clinic_id: clinicId, p_max: max })
      if (error) throw error
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['admin_clinic_max', vars.clinicId] })
      qc.invalidateQueries({ queryKey: ['clinic'] })
    },
  })
}

// Portail client Stripe : changer de carte, voir les factures, résilier.
export function useOpenBillingPortal() {
  return useMutation({
    mutationFn: () => billingFunctionUrl('create-portal-session', {}),
  })
}

// ── Carte enregistrée dès l'inscription (migration 141) ─────────────────────────────────────────
// Carte du praticien connecté (RLS : la sienne), ou null. Rien n'est prélevé à l'enregistrement.
export function useMyCard() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['my-card', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('billing_cards').select('brand, last4, exp_month, exp_year').maybeSingle()
      if (error) throw error
      return parseSavedCard(data)
    },
    enabled: !!user && user.role === 'doctor',
  })
}

// Ouvre la page Stripe qui enregistre la carte (aucun prélèvement) : l'appelant redirige vers l'adresse.
export function useStartCardSetup() {
  return useMutation({
    mutationFn: () => billingFunctionUrl('create-card-setup-session', {}),
  })
}

// Au retour de cette page : recopie la carte enregistrée chez Stripe, puis rafraîchit l'affichage.
export function useSyncCard() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => parseSavedCard((await billingFunctionCall('sync-card', {})).card),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['my-card'] }) },
  })
}

// Lance l'abonnement sur la carte enregistrée. L'offre n'est activée que par la confirmation signée de
// Stripe : l'appelant recharge /abonnement?paiement=succes, qui attend cette confirmation.
export function useStartSubscriptionWithCard() {
  return useMutation({
    mutationFn: async () => { await billingFunctionCall('start-subscription', {}) },
  })
}

// Abonnements du titulaire connecté (RLS : les siens, ou ceux de son cabinet).
export function useMySubscriptions() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['my-subscriptions', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('subscriptions')
        .select('kind, status, current_period_end, cancel_at_period_end, created_at')
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data ?? []) as (SubscriptionRow & { kind: 'doctor' | 'clinic' })[]
    },
    enabled: !!user && user.role === 'doctor',
  })
}

// ── Pré-lancement (migration 137) ───────────────────────────────────────────────────────────
// Phase du site et date d'ouverture : lisibles par tous (même non connectés). En cas d'erreur de
// lecture on retombe sur « ouvert » : un incident ne doit jamais fermer le site aux propriétaires.
export function useLaunchSettings() {
  return useQuery({
    queryKey: ['launch_settings'],
    queryFn: async (): Promise<LaunchSettings> => {
      const { data, error } = await supabase.from('app_settings').select('key, value')
      if (error) return DEFAULT_LAUNCH_SETTINGS
      return parseLaunchSettings(data)
    },
    staleTime: 60_000,
  })
}

// Formule souhaitée du praticien connecté (null = pas encore choisie).
export function useMyIntendedPlan() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['my-intended-plan', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('doctor_intended_plans').select('intended_plan').eq('user_id', user!.id).maybeSingle()
      if (error) throw error
      return isIntendedPlan(data?.intended_plan) ? data!.intended_plan as IntendedPlan : null
    },
    enabled: !!user && user.role === 'doctor',
  })
}

export function useSetMyIntendedPlan() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (plan: IntendedPlan) => {
      const { error } = await supabase.rpc('set_my_intended_plan', { p_plan: plan })
      if (error) throw error
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['my-intended-plan'] }) },
  })
}

// Réglages réservés à l'admin (seuil inclus).
export function useAdminSettings() {
  return useQuery({
    queryKey: ['admin_settings'],
    queryFn: async () => {
      const { data, error } = await supabase.from('app_settings').select('key, value')
      if (error) throw error
      const map = new Map((data ?? []).map(r => [r.key as string, r.value as string]))
      const quota = Number(map.get('free_appointment_quota'))
      return {
        threshold: parseThreshold(map.get('prelaunch_threshold')),
        bookingQuota: Number.isInteger(quota) && quota >= 1 ? quota : DEFAULT_BOOKING_QUOTA,
      }
    },
  })
}

export function useAdminSetSetting() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ key, value }: { key: 'launch_phase' | 'public_launch_date' | 'prelaunch_threshold' | 'free_appointment_quota'; value: string }) => {
      const { error } = await supabase.rpc('admin_set_setting', { p_key: key, p_value: value })
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['launch_settings'] })
      qc.invalidateQueries({ queryKey: ['admin_settings'] })
      qc.invalidateQueries({ queryKey: ['admin_booking_counts'] })
    },
  })
}

export interface PrelaunchStats {
  total: number; verified: number; pending: number; rejected: number; last_7_days: number
  by_plan: { free: number; pro: number; cabinet: number; none: number }
  by_specialty: { name: string; count: number }[]
  weekly: { week_start: string; count: number }[]
}

export function useAdminPrelaunchStats() {
  return useQuery({
    queryKey: ['admin_prelaunch_stats'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_prelaunch_stats')
      if (error) throw error
      return data as PrelaunchStats
    },
  })
}

// Liste complète pour l'export : demandée au clic seulement, pas à l'ouverture de l'écran.
export async function fetchAdminPrelaunchList(): Promise<PrelaunchRow[]> {
  const { data, error } = await supabase.rpc('admin_prelaunch_list')
  if (error) throw error
  return (data ?? []) as PrelaunchRow[]
}

// ── Séjours de date à date (migration 138) ──────────────────────────────────────────────────
export interface Stay {
  id: string
  doctor_id: string
  patient_id: string
  service_id: string | null
  service_name: string
  unit: StayUnit
  start_date: string
  end_date: string
  units: number
  animal_ids: string[]
  animal_names: string[]
  unit_price: number | null
  total_price: number | null
  status: StayStatus
  message: string | null
  response_reason: string | null
  created_at: string
}

// Capacité d'accueil et plages d'arrivée/départ d'un praticien. Valeurs par défaut tant qu'il n'a rien
// enregistré (`saved` indique s'il a déjà réglé sa capacité : sans cela, aucune demande n'est possible).
export function useDoctorStaySettings(doctorId?: string) {
  return useQuery({
    queryKey: ['stay_settings', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase.from('doctor_stay_settings').select('*').eq('doctor_id', doctorId!).maybeSingle()
      if (error) throw error
      return { saved: !!data, settings: { ...DEFAULT_STAY_SETTINGS, ...(data ?? {}) } as StaySettings }
    },
    enabled: !!doctorId,
  })
}

export function useSaveStaySettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ doctorId, settings }: { doctorId: string; settings: StaySettings }) => {
      const { error } = await supabase.from('doctor_stay_settings')
        .upsert({ doctor_id: doctorId, ...settings, updated_at: new Date().toISOString() })
      if (error) throw new Error(error.message)
    },
    onSuccess: (_, vars) => qc.invalidateQueries({ queryKey: ['stay_settings', vars.doctorId] }),
  })
}

// Animaux accueillis par jour (séjours confirmés), jour 'AAAA-MM-JJ' -> nombre.
export function useStayOccupancy(doctorId: string | undefined, from: string, to: string) {
  return useQuery({
    queryKey: ['stay_occupancy', doctorId, from, to],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('stay_occupancy', { p_doctor_id: doctorId, p_from: from, p_to: to })
      if (error) throw error
      const map: Record<string, number> = {}
      for (const row of (data ?? []) as { day: string; occupied: number }[]) map[row.day] = row.occupied
      return map
    },
    enabled: !!doctorId,
  })
}

export interface StayOffer { id: string; name: string; price: number | null; billing_unit: StayUnit; duration: string | null }

// Tarifs réservables par séjour d'un praticien (visible par tous : voir get_stay_offers).
export function useStayOffers(doctorId?: string) {
  return useQuery({
    queryKey: ['stay_offers', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_stay_offers', { p_doctor_id: doctorId })
      if (error) throw error
      return (data ?? []) as StayOffer[]
    },
    enabled: !!doctorId,
  })
}

export function useMyStays() {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: ['my-stays', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from('stays').select('*')
        .eq('patient_id', user!.id).order('start_date', { ascending: false })
      if (error) throw error
      return (data ?? []) as Stay[]
    },
    enabled: !!user,
  })
}

// Séjours reçus par un praticien, avec le nom du client.
export function useDoctorStays(doctorId?: string) {
  return useQuery({
    queryKey: ['doctor-stays', doctorId],
    queryFn: async () => {
      const { data, error } = await supabase.from('stays')
        .select('*, profiles!patient_id(first_name, last_name, phone)')
        .eq('doctor_id', doctorId!).order('start_date', { ascending: true })
      if (error) throw error
      return (data ?? []) as (Stay & { profiles: { first_name: string; last_name: string; phone: string | null } | null })[]
    },
    enabled: !!doctorId,
  })
}

function invalidateStays(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['my-stays'] })
  qc.invalidateQueries({ queryKey: ['doctor-stays'] })
  qc.invalidateQueries({ queryKey: ['stay_occupancy'] })
  qc.invalidateQueries({ queryKey: ['notifications'] })
}

export function useRequestStay() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { doctorId: string; serviceId: string; animalIds: string[]; start: string; end: string; message?: string }) => {
      const { data, error } = await supabase.rpc('request_stay', {
        p_doctor_id: input.doctorId, p_service_id: input.serviceId, p_animal_ids: input.animalIds,
        p_start: input.start, p_end: input.end, p_message: input.message ?? '',
      })
      if (error) throw new Error(error.message)
      return data as string
    },
    onSuccess: () => invalidateStays(qc),
  })
}

export function useRespondStay() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ stayId, accept, reason }: { stayId: string; accept: boolean; reason?: string }) => {
      const { error } = await supabase.rpc('respond_stay', { p_stay_id: stayId, p_accept: accept, p_reason: reason ?? '' })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => invalidateStays(qc),
  })
}

export function useCancelStay() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (stayId: string) => {
      const { error } = await supabase.rpc('cancel_stay', { p_stay_id: stayId })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => invalidateStays(qc),
  })
}
