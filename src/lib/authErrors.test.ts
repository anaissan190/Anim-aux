import { describe, it, expect } from 'vitest'
import { classifyAuthError, resetPasswordErrorMessage, authErrorDetail, RESET_PASSWORD_MESSAGES } from './authErrors'

describe('classifyAuthError', () => {
  it('reconnaît un email non confirmé par son code ou son message', () => {
    expect(classifyAuthError({ code: 'email_not_confirmed' })).toBe('email_not_confirmed')
    expect(classifyAuthError({ message: 'Email not confirmed' })).toBe('email_not_confirmed')
  })
  it('reconnaît un échec de captcha', () => {
    expect(classifyAuthError({ code: 'captcha_failed' })).toBe('captcha')
    expect(classifyAuthError({ message: 'captcha verification process failed' })).toBe('captcha')
  })
  it('reconnaît une limite de débit', () => {
    expect(classifyAuthError({ code: 'over_email_send_rate_limit' })).toBe('rate_limit')
    expect(classifyAuthError({ message: 'For security purposes, you can only request this after 60 seconds' })).toBe('rate_limit')
    expect(classifyAuthError({ message: 'Too many requests' })).toBe('rate_limit')
  })
  it("renvoie 'other' pour le reste, y compris une erreur absente", () => {
    expect(classifyAuthError({ message: 'Invalid login credentials' })).toBe('other')
    expect(classifyAuthError(null)).toBe('other')
  })
})

describe('resetPasswordErrorMessage', () => {
  it("dit de choisir un nouveau mot de passe quand c'est le même que l'ancien (et jamais « lien expiré »)", () => {
    const viaCode = resetPasswordErrorMessage({ code: 'same_password', message: 'whatever' })
    const viaMessage = resetPasswordErrorMessage({ message: 'New password should be different from the old password.' })
    expect(viaCode).toBe(RESET_PASSWORD_MESSAGES.samePassword)
    expect(viaMessage).toBe(RESET_PASSWORD_MESSAGES.samePassword)
    expect(viaCode.toLowerCase()).toContain('nouveau mot de passe')
    expect(viaCode.toLowerCase()).not.toContain('expir')
  })
  it('signale un mot de passe trop faible', () => {
    expect(resetPasswordErrorMessage({ code: 'weak_password', message: 'Password should be at least 8 characters' })).toBe(RESET_PASSWORD_MESSAGES.weakPassword)
    expect(resetPasswordErrorMessage({ message: 'Password is known to be weak and easy to guess' })).toBe(RESET_PASSWORD_MESSAGES.weakPassword)
  })
  it('signale une limite de débit', () => {
    expect(resetPasswordErrorMessage({ code: 'over_email_send_rate_limit' })).toBe(RESET_PASSWORD_MESSAGES.rateLimit)
  })
  it("garde « lien expiré » pour une vraie session de récupération absente ou périmée", () => {
    expect(resetPasswordErrorMessage({ message: 'Auth session missing!' })).toBe(RESET_PASSWORD_MESSAGES.expiredLink)
    expect(resetPasswordErrorMessage({ code: 'session_not_found', message: 'Session not found' })).toBe(RESET_PASSWORD_MESSAGES.expiredLink)
    expect(resetPasswordErrorMessage({ code: 'bad_jwt', message: 'invalid JWT' })).toBe(RESET_PASSWORD_MESSAGES.expiredLink)
  })
  it("reste neutre (sans accuser le lien) pour une erreur inconnue ou absente", () => {
    expect(resetPasswordErrorMessage({ message: 'Database error' })).toBe(RESET_PASSWORD_MESSAGES.unknown)
    expect(resetPasswordErrorMessage(null)).toBe(RESET_PASSWORD_MESSAGES.unknown)
  })
})

describe('authErrorDetail', () => {
  it('assemble le code, le statut et le texte, dans cet ordre, en sautant ce qui manque', () => {
    expect(authErrorDetail({ code: 'same_password', status: 422, message: 'New password should be different' })).toBe('same_password · 422 · New password should be different')
    expect(authErrorDetail({ message: 'Auth session missing!' })).toBe('Auth session missing!')
    expect(authErrorDetail(null)).toBe('')
  })
  it('limite la longueur', () => {
    expect(authErrorDetail({ message: 'x'.repeat(1000) }).length).toBe(300)
  })
})
