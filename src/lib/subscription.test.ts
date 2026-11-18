import { describe, it, expect } from 'vitest'
import {
  PLAN_OFFERS, billingErrorMessage, BILLING_ERRORS, paymentReturnFromSearch, currentSubscription,
  describeSubscription, hasSubscriptionToEnd, TERMS_REQUIRED_MESSAGE, freePlanState,
} from './subscription'

describe('PLAN_OFFERS', () => {
  it('reprend les prix décidés (TVA non applicable : prix nets)', () => {
    expect(PLAN_OFFERS.free.priceHt).toBeNull()
    expect(PLAN_OFFERS.pro.priceHt).toBe('39,90')
    expect(PLAN_OFFERS.cabinet.priceHt).toBe('95,90')
  })

  it("l'offre gratuite offre les premiers rendez-vous, puis exclut les nouvelles réservations, l'agenda, les dossiers et les statistiques", () => {
    const included = PLAN_OFFERS.free.features.filter(f => f.included).map(f => f.label)
    const excluded = PLAN_OFFERS.free.features.filter(f => !f.included).map(f => f.label)
    expect(included).toContain('Vos premiers rendez-vous offerts, avec toutes les fonctions')
    expect(excluded).toHaveLength(2)
    expect(excluded.join(' ')).toMatch(/Nouvelles réservations/)
    expect(excluded.join(' ')).toMatch(/Agenda, dossiers des animaux et statistiques/)
  })

  it("les offres payantes n'excluent rien et le cabinet annonce ses 5 praticiens", () => {
    for (const id of ['pro', 'cabinet'] as const) {
      expect(PLAN_OFFERS[id].features.every(f => f.included)).toBe(true)
    }
    expect(PLAN_OFFERS.cabinet.tagline).toMatch(/5 praticiens/)
  })
})

describe('TERMS_REQUIRED_MESSAGE', () => {
  it("dit clairement qu'il faut cocher la case des conditions pour choisir un abonnement", () => {
    expect(TERMS_REQUIRED_MESSAGE).toMatch(/Cochez la case/)
    expect(TERMS_REQUIRED_MESSAGE).toMatch(/conditions générales/)
    expect(TERMS_REQUIRED_MESSAGE).toMatch(/choisir un abonnement/)
  })
})

describe('billingErrorMessage', () => {
  it('traduit chaque code connu et retombe sur un message neutre sinon', () => {
    for (const code of Object.keys(BILLING_ERRORS)) expect(billingErrorMessage(code).length).toBeGreaterThan(5)
    expect(billingErrorMessage('billing_not_configured')).toMatch(/pas encore ouvert/)
    expect(billingErrorMessage('code_inconnu')).toBe(BILLING_ERRORS.internal)
    expect(billingErrorMessage(null)).toBe(BILLING_ERRORS.internal)
    expect(billingErrorMessage(undefined)).toBe(BILLING_ERRORS.internal)
  })
})

describe('paymentReturnFromSearch', () => {
  it('lit le retour de la page de paiement', () => {
    expect(paymentReturnFromSearch('?paiement=succes')).toBe('success')
    expect(paymentReturnFromSearch('?paiement=annule')).toBe('cancelled')
    expect(paymentReturnFromSearch('?paiement=autre')).toBeNull()
    expect(paymentReturnFromSearch('')).toBeNull()
    expect(paymentReturnFromSearch('?x=1&paiement=succes')).toBe('success')
  })
})

describe('currentSubscription', () => {
  it('privilégie un abonnement payant même s\'il est plus ancien qu\'un abonnement terminé', () => {
    const rows = [
      { status: 'canceled', current_period_end: null, cancel_at_period_end: false, created_at: '2026-10-05' },
      { status: 'active', current_period_end: '2026-12-01', cancel_at_period_end: false, created_at: '2026-09-01' },
    ]
    expect(currentSubscription(rows)?.status).toBe('active')
  })
  it('prend le plus récent quand aucun n\'est payant, et null sans ligne', () => {
    const rows = [
      { status: 'canceled', current_period_end: null, cancel_at_period_end: false, created_at: '2026-01-01' },
      { status: 'incomplete_expired', current_period_end: null, cancel_at_period_end: false, created_at: '2026-02-01' },
    ]
    expect(currentSubscription(rows)?.status).toBe('incomplete_expired')
    expect(currentSubscription([])).toBeNull()
    expect(currentSubscription(null)).toBeNull()
  })
})

describe('describeSubscription', () => {
  const end = '2026-12-01T10:00:00Z'
  it('un abonnement actif annonce son renouvellement', () => {
    const d = describeSubscription({ status: 'active', current_period_end: end, cancel_at_period_end: false })
    expect(d.tone).toBe('ok')
    expect(d.text).toMatch(/prochain renouvellement le 1 décembre 2026/)
  })
  it('une résiliation programmée annonce la date de fin', () => {
    const d = describeSubscription({ status: 'active', current_period_end: end, cancel_at_period_end: true })
    expect(d.tone).toBe('warning')
    expect(d.text).toMatch(/Résilié.*1 décembre 2026/)
  })
  it('un paiement en échec demande de mettre la carte à jour', () => {
    const d = describeSubscription({ status: 'past_due', current_period_end: end, cancel_at_period_end: false })
    expect(d.tone).toBe('warning')
    expect(d.text).toMatch(/carte/)
  })
  it('sans abonnement Stripe, parle d\'abonnement offert ; un abonnement fini est signalé', () => {
    expect(describeSubscription(null).text).toMatch(/offert/)
    expect(describeSubscription({ status: 'canceled', current_period_end: null, cancel_at_period_end: false }).text).toMatch(/terminé/)
  })
  it('reste correct sans date de fin', () => {
    expect(describeSubscription({ status: 'active', current_period_end: null, cancel_at_period_end: false }).text).toBe('Actif.')
  })
})

describe('hasSubscriptionToEnd', () => {
  it('bloque tant qu\'un abonnement actif n\'est pas résilié', () => {
    expect(hasSubscriptionToEnd([{ status: 'active', current_period_end: null, cancel_at_period_end: false }])).toBe(true)
    expect(hasSubscriptionToEnd([{ status: 'past_due', current_period_end: null, cancel_at_period_end: false }])).toBe(true)
  })
  it('ne bloque plus une fois la résiliation programmée, ni sans abonnement', () => {
    expect(hasSubscriptionToEnd([{ status: 'active', current_period_end: null, cancel_at_period_end: true }])).toBe(false)
    expect(hasSubscriptionToEnd([{ status: 'canceled', current_period_end: null, cancel_at_period_end: false }])).toBe(false)
    expect(hasSubscriptionToEnd([])).toBe(false)
    expect(hasSubscriptionToEnd(null)).toBe(false)
  })
})

describe('freePlanState', () => {
  const end = '2026-11-14T00:00:00Z'
  const active = { status: 'active', current_period_end: end, cancel_at_period_end: false }

  it("en offre gratuite : c'est l'offre actuelle", () => {
    expect(freePlanState(false, null)).toEqual({ kind: 'current' })
    expect(freePlanState(undefined, null)).toEqual({ kind: 'current' })
  })

  it('abonné via Stripe : peut revenir à la gratuite en résiliant', () => {
    expect(freePlanState(true, active)).toEqual({ kind: 'downgrade' })
    expect(freePlanState(true, { ...active, status: 'past_due' })).toEqual({ kind: 'downgrade' })
  })

  it('résiliation déjà programmée : annonce la date de retour à la gratuite', () => {
    const state = freePlanState(true, { ...active, cancel_at_period_end: true })
    expect(state).toMatchObject({ kind: 'scheduled' })
    expect((state as { until: string }).until).toMatch(/2026/)
    expect(freePlanState(true, { ...active, cancel_at_period_end: true, current_period_end: null })).toEqual({ kind: 'scheduled', until: null })
  })

  it('offre accordée sans abonnement Stripe (fondateur, cabinet payé par un autre) : pas de bouton', () => {
    expect(freePlanState(true, null)).toEqual({ kind: 'granted' })
    expect(freePlanState(true, { ...active, status: 'canceled' })).toEqual({ kind: 'granted' })
  })
})
