import { describe, it, expect } from 'vitest'
import { parseQuotaState, quotaRemaining, quotaKind, quotaProgress, quotaMessage, quotaBadge } from './bookingQuota'

const state = (used: number, over: Partial<{ paid: boolean; quota: number }> = {}) => ({ paid: false, used, quota: 10, ...over })

describe('parseQuotaState', () => {
  it('lit une réponse correcte', () => {
    expect(parseQuotaState({ paid: false, used: 4, quota: 10 })).toEqual({ paid: false, used: 4, quota: 10 })
  })
  it('refuse une réponse illisible plutôt que de bloquer le praticien', () => {
    expect(parseQuotaState(null)).toBeNull()
    expect(parseQuotaState('x')).toBeNull()
    expect(parseQuotaState({ paid: 'non', used: 1, quota: 10 })).toBeNull()
    expect(parseQuotaState({ paid: false, used: -1, quota: 10 })).toBeNull()
    expect(parseQuotaState({ paid: false, used: 1, quota: 0 })).toBeNull()
  })
})

describe('quotaRemaining / quotaKind', () => {
  it('compte les rendez-vous restants sans jamais passer sous zéro', () => {
    expect(quotaRemaining(state(4))).toBe(6)
    expect(quotaRemaining(state(10))).toBe(0)
    expect(quotaRemaining(state(13))).toBe(0)
  })
  it("distingue essai, avertissement et quota atteint", () => {
    expect(quotaKind(state(0))).toBe('trial')
    expect(quotaKind(state(7))).toBe('trial')
    expect(quotaKind(state(8))).toBe('warning')
    expect(quotaKind(state(9))).toBe('warning')
    expect(quotaKind(state(10))).toBe('exhausted')
  })
  it('un abonné n\'est jamais limité, même au-delà du quota', () => {
    expect(quotaKind(state(25, { paid: true }))).toBe('paid')
  })
  it('suit un quota modifié par l\'administration', () => {
    expect(quotaKind(state(10, { quota: 15 }))).toBe('trial')
    expect(quotaKind(state(3, { quota: 3 }))).toBe('exhausted')
  })
})

describe('quotaProgress', () => {
  it('donne un pourcentage plafonné à 100', () => {
    expect(quotaProgress(state(0))).toBe(0)
    expect(quotaProgress(state(5))).toBe(50)
    expect(quotaProgress(state(12))).toBe(100)
  })
})

describe('quotaMessage', () => {
  it('ne dit rien à un abonné', () => {
    expect(quotaMessage(state(3, { paid: true }), true)).toBeNull()
  })
  it("rassure pendant l'essai", () => {
    const m = quotaMessage(state(4), true)!
    expect(m.title).toBe('Vos 10 premiers rendez-vous sont offerts')
    expect(m.body).toContain('4 rendez-vous pris sur 10')
  })
  it('prévient avant la coupure, au singulier comme au pluriel', () => {
    expect(quotaMessage(state(8), true)!.title).toBe('Plus que 2 rendez-vous offerts')
    expect(quotaMessage(state(9), true)!.title).toBe('Plus que 1 rendez-vous offert')
  })
  it("explique ce qui reste accessible une fois le quota atteint", () => {
    const m = quotaMessage(state(10), true)!
    expect(m.title).toBe('Vous avez utilisé vos 10 rendez-vous offerts')
    expect(m.body).toMatch(/suspendues jusqu'à votre abonnement/)
    expect(m.body).toMatch(/agenda, les dossiers patients, les tarifs et les statistiques sont fermés/)
    expect(m.body).toMatch(/répondre à vos messages/)
  })
  it("n'invite pas à s'abonner dans l'application native", () => {
    expect(quotaMessage(state(10), false)!.body).not.toMatch(/abonnement/)
    expect(quotaMessage(state(9), false)!.body).not.toMatch(/abonnement/)
  })
})

describe('quotaBadge', () => {
  it('écrit « utilisés / quota »', () => {
    expect(quotaBadge(7, 10)).toBe('7 / 10')
  })
})
