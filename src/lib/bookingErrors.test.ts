import { describe, it, expect } from 'vitest'
import { classifyBookingError, BOOKING_ERROR_MESSAGES, bookingErrorAllowsAnotherSlot } from './bookingErrors'

describe('classifyBookingError', () => {
  it('reconnaît un créneau déjà pris, un créneau qui n\'existe plus et un praticien fermé aux réservations', () => {
    expect(classifyBookingError({ code: '23505' })).toBe('slot_taken')
    expect(classifyBookingError({ code: 'P0001' })).toBe('slot_gone')
    expect(classifyBookingError({ code: '42501', message: 'new row violates row-level security policy' })).toBe('doctor_unavailable')
  })
  it("renvoie 'unknown' pour une autre erreur et null quand il n'y a pas d'erreur", () => {
    expect(classifyBookingError({ code: '500', message: 'boom' })).toBe('unknown')
    expect(classifyBookingError(new Error('réseau'))).toBe('unknown')
    expect(classifyBookingError(null)).toBeNull()
    expect(classifyBookingError(undefined)).toBeNull()
  })
})

describe('messages de réservation', () => {
  it("dit que le praticien n'est plus disponible, sans demander de choisir un autre créneau", () => {
    const msg = BOOKING_ERROR_MESSAGES.doctor_unavailable
    expect(msg).toContain("n'est plus disponible à la réservation")
    expect(msg.toLowerCase()).not.toContain('créneau')
  })
  it('garde « choisir un autre » pour les erreurs de créneau', () => {
    expect(BOOKING_ERROR_MESSAGES.slot_taken).toContain('en choisir un autre')
    expect(BOOKING_ERROR_MESSAGES.slot_gone).toContain('en choisir un autre')
  })
  it("ne propose un autre créneau que si le praticien est encore réservable", () => {
    expect(bookingErrorAllowsAnotherSlot('slot_taken')).toBe(true)
    expect(bookingErrorAllowsAnotherSlot('slot_gone')).toBe(true)
    expect(bookingErrorAllowsAnotherSlot('unknown')).toBe(true)
    expect(bookingErrorAllowsAnotherSlot('doctor_unavailable')).toBe(false)
  })
})
