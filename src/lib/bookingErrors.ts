// src/lib/bookingErrors.ts
// Classement des erreurs de réservation d'un rendez-vous en messages que le patient comprend.
// Avant, tout ce qui n'était pas « créneau pris » ou « créneau plus disponible » s'affichait
// « Une erreur est survenue. Veuillez en choisir un autre » : une personne qui tentait de réserver chez
// un praticien ayant utilisé tous ses rendez-vous offerts (refus de la base, code 42501) croyait que son
// créneau était en cause (retour d'Anaïs, test du 01/12/2026).
export type BookingErrorKind = 'slot_taken' | 'slot_gone' | 'doctor_unavailable' | 'unknown'

export function classifyBookingError(error: unknown): BookingErrorKind | null {
  if (!error) return null
  const code = (error as { code?: string }).code
  if (code === '23505') return 'slot_taken'
  // P0001 : exception levée par validate_patient_appointment_slot (migration 088).
  if (code === 'P0001') return 'slot_gone'
  // 42501 : la base a refusé l'insertion (politique restrictive : praticien sans accès aux
  // réservations, offre gratuite dont les rendez-vous offerts sont utilisés, profil masqué…).
  if (code === '42501') return 'doctor_unavailable'
  return 'unknown'
}

export const BOOKING_ERROR_MESSAGES: Record<BookingErrorKind, string> = {
  slot_taken: 'Ce créneau est déjà pris. Veuillez en choisir un autre.',
  slot_gone: "Ce créneau n'est plus disponible. Veuillez en choisir un autre.",
  doctor_unavailable:
    "Ce praticien n'est plus disponible à la réservation en ligne pour le moment. Vous pouvez le contacter directement ou choisir un autre praticien.",
  unknown: 'Une erreur est survenue. Réessayez dans un instant, ou choisissez un autre créneau.',
}

// Un créneau refusé se remplace par un autre ; un praticien fermé aux réservations, non.
export function bookingErrorAllowsAnotherSlot(kind: BookingErrorKind): boolean {
  return kind !== 'doctor_unavailable'
}
