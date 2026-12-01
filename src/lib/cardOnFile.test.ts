import { describe, it, expect } from 'vitest'
import {
  parseSavedCard, cardBrandLabel, cardLine, cardExpiry, cardIsExpired, cardReturnFromSearch,
  onboardingSteps, CARD_COPY, needsClassicCheckout,
} from './cardOnFile'

const visa = { brand: 'visa', last4: '4242', expMonth: 8, expYear: 2030 }

describe('parseSavedCard', () => {
  it('lit une ligne de billing_cards', () => {
    expect(parseSavedCard({ brand: 'visa', last4: '4242', exp_month: 8, exp_year: 2030 })).toEqual(visa)
  })
  it('accepte une expiration inconnue', () => {
    expect(parseSavedCard({ brand: 'visa', last4: '4242', exp_month: null, exp_year: null })).toEqual({ ...visa, expMonth: null, expYear: null })
  })
  it('renvoie null pour une réponse illisible plutôt que de bloquer', () => {
    for (const raw of [null, undefined, 'x', 3, {}, { brand: 'visa' }, { brand: 'visa', last4: '12' }, { brand: '', last4: '4242' }, { brand: 'visa', last4: 4242 }]) {
      expect(parseSavedCard(raw)).toBeNull()
    }
  })
  it("ignore un mois ou une année hors limites", () => {
    expect(parseSavedCard({ brand: 'visa', last4: '4242', exp_month: 13, exp_year: 5 })).toMatchObject({ expMonth: null, expYear: null })
  })
})

describe('affichage de la carte', () => {
  it('nomme les marques courantes en français', () => {
    expect(cardBrandLabel('visa')).toBe('Visa')
    expect(cardBrandLabel('cartes_bancaires')).toBe('Carte Bancaire')
    expect(cardBrandLabel('amex')).toBe('American Express')
  })
  it('met une majuscule à une marque inconnue', () => {
    expect(cardBrandLabel('some_brand')).toBe('Some brand')
    expect(cardBrandLabel('')).toBe('Carte')
  })
  it('écrit « Carte Visa •••• 4242 »', () => {
    expect(cardLine(visa)).toBe('Carte Visa •••• 4242')
  })
  it("écrit l'expiration sur deux chiffres, ou rien si elle est inconnue", () => {
    expect(cardExpiry(visa)).toBe('08/30')
    expect(cardExpiry({ ...visa, expMonth: null })).toBeNull()
  })
})

describe('cardIsExpired', () => {
  it("une carte vaut jusqu'à la fin de son dernier mois", () => {
    expect(cardIsExpired({ ...visa, expMonth: 12, expYear: 2026 }, new Date('2026-12-01T10:00:00Z'))).toBe(false)
    expect(cardIsExpired({ ...visa, expMonth: 11, expYear: 2026 }, new Date('2026-12-01T10:00:00Z'))).toBe(true)
    expect(cardIsExpired({ ...visa, expMonth: 1, expYear: 2025 }, new Date('2026-12-01T10:00:00Z'))).toBe(true)
    expect(cardIsExpired({ ...visa, expMonth: 1, expYear: 2028 }, new Date('2026-12-01T10:00:00Z'))).toBe(false)
  })
  it("ne déclare jamais expirée une carte dont l'expiration est inconnue", () => {
    expect(cardIsExpired({ ...visa, expMonth: null, expYear: null })).toBe(false)
  })
})

describe('cardReturnFromSearch', () => {
  it("lit le retour de la page d'enregistrement", () => {
    expect(cardReturnFromSearch('?carte=succes')).toBe('success')
    expect(cardReturnFromSearch('?tab=profil&carte=annule')).toBe('cancelled')
    expect(cardReturnFromSearch('?carte=autre')).toBeNull()
    expect(cardReturnFromSearch('')).toBeNull()
  })
})

describe('onboardingSteps', () => {
  const states = (i: { hasDocument: boolean; hasCard: boolean }) => onboardingSteps(i).map(s => s.state)
  it('le compte est toujours fait, les documents sont la première étape', () => {
    expect(states({ hasDocument: false, hasCard: false })).toEqual(['done', 'current', 'todo'])
  })
  it('passe à la carte une fois les documents déposés', () => {
    expect(states({ hasDocument: true, hasCard: false })).toEqual(['done', 'done', 'current'])
  })
  it('tout est fait avec les documents et la carte', () => {
    expect(states({ hasDocument: true, hasCard: true })).toEqual(['done', 'done', 'done'])
  })
  it("la carte peut être faite avant les documents : l'étape en cours reste les documents", () => {
    expect(states({ hasDocument: false, hasCard: true })).toEqual(['done', 'current', 'done'])
  })
  it('garde les libellés dans l’ordre', () => {
    expect(onboardingSteps({ hasDocument: false, hasCard: false }).map(s => s.label)).toEqual(['Compte', 'Documents', 'Carte'])
  })
})

describe('CARD_COPY', () => {
  it('compte le rendez-vous qui suit le quota', () => {
    expect(CARD_COPY.savedNote(10)).toBe('Aucun prélèvement avant le 11e rendez-vous')
    expect(CARD_COPY.noCardWarning(10)).toContain('11e rendez-vous')
  })
  it('affiche le prix de l’abonnement dans le consentement, avec la carte concernée', () => {
    const text = CARD_COPY.startConsent(visa)
    expect(text).toContain('39,90 € par mois')
    expect(text).toContain('carte visa •••• 4242')
    expect(text).toContain('conditions générales')
  })
})

describe('needsClassicCheckout', () => {
  it('propose la page de paiement classique quand la carte ne passe pas ou manque', () => {
    for (const c of ['card_needs_action', 'card_refused', 'no_card']) expect(needsClassicCheckout(c)).toBe(true)
  })
  it('pas pour les autres erreurs', () => {
    for (const c of ['stripe_error', 'already_subscribed', 'internal', null, undefined]) expect(needsClassicCheckout(c)).toBe(false)
  })
})
