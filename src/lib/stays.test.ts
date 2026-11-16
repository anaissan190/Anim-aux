import { describe, it, expect } from 'vitest'
import {
  billingUnitOf, isStayService, formatServicePrice, formatEuros, isValidDay, addDays, stayUnits, stayDays, stayCovers,
  stayTotal, firstFullDay, dayLoad, formatTimeRange, validateStaySettings, DEFAULT_STAY_SETTINGS, pickDay,
} from './stays'

describe('billingUnitOf / isStayService', () => {
  it('traite une valeur absente ou inconnue comme « à la prestation »', () => {
    expect(billingUnitOf(null)).toBe('prestation')
    expect(billingUnitOf({})).toBe('prestation')
    expect(billingUnitOf({ billing_unit: 'semaine' })).toBe('prestation')
    expect(billingUnitOf({ billing_unit: 'nuit' })).toBe('nuit')
  })
  it('ne propose un séjour que pour un tarif au jour ou à la nuit', () => {
    expect(isStayService({ billing_unit: 'prestation' })).toBe(false)
    expect(isStayService({ billing_unit: 'jour' })).toBe(true)
    expect(isStayService({ billing_unit: 'nuit' })).toBe(true)
  })
})

describe('formatServicePrice / formatEuros', () => {
  it("ajoute l'unité au prix", () => {
    expect(formatServicePrice({ price: 28, billing_unit: 'nuit' })).toBe('28 € / nuit')
    expect(formatServicePrice({ price: 18, billing_unit: 'jour' })).toBe('18 € / jour')
    expect(formatServicePrice({ price: 45, billing_unit: 'prestation' })).toBe('45 €')
    expect(formatServicePrice({ price: '12.5' })).toBe('12,50 €')
  })
  it('indique un prix sur demande quand il est absent', () => {
    expect(formatServicePrice({ price: null, billing_unit: 'nuit' })).toBe('Prix sur demande')
  })
  it('arrondit au centime', () => {
    expect(formatEuros(112)).toBe('112 €')
    expect(formatEuros(33.333)).toBe('33,33 €')
  })
})

describe('dates', () => {
  it('refuse un jour qui nexiste pas', () => {
    expect(isValidDay('2026-12-19')).toBe(true)
    expect(isValidDay('2026-02-30')).toBe(false)
    expect(isValidDay('19/12/2026')).toBe(false)
    expect(isValidDay(null)).toBe(false)
  })
  it('ajoute des jours en passant les fins de mois et dannée', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(addDays('2026-02-27', 2)).toBe('2026-03-01')
  })
})

describe('stayUnits', () => {
  it("compte les nuits : départ moins arrivée, au moins une", () => {
    expect(stayUnits('nuit', '2026-12-19', '2026-12-23')).toBe(4)
    expect(stayUnits('nuit', '2026-12-19', '2026-12-19')).toBeNull()
    expect(stayUnits('nuit', '2026-12-23', '2026-12-19')).toBeNull()
  })
  it('compte les jours : arrivée et départ inclus, une journée possible', () => {
    expect(stayUnits('jour', '2026-12-19', '2026-12-23')).toBe(5)
    expect(stayUnits('jour', '2026-12-19', '2026-12-19')).toBe(1)
    expect(stayUnits('jour', '2026-12-23', '2026-12-19')).toBeNull()
  })
  it('refuse des dates invalides', () => {
    expect(stayUnits('nuit', null, '2026-12-23')).toBeNull()
    expect(stayUnits('jour', '2026-13-01', '2026-12-23')).toBeNull()
  })
})

describe('stayDays / stayCovers', () => {
  it("une nuit n'occupe pas le jour du départ", () => {
    expect(stayDays('nuit', '2026-12-19', '2026-12-22')).toEqual(['2026-12-19', '2026-12-20', '2026-12-21'])
    expect(stayCovers('nuit', '2026-12-19', '2026-12-22', '2026-12-22')).toBe(false)
  })
  it('un séjour à la journée occupe le jour du départ', () => {
    expect(stayDays('jour', '2026-12-19', '2026-12-21')).toEqual(['2026-12-19', '2026-12-20', '2026-12-21'])
    expect(stayCovers('jour', '2026-12-19', '2026-12-21', '2026-12-21')).toBe(true)
  })
  it('est vide pour un séjour invalide', () => {
    expect(stayDays('nuit', '2026-12-22', '2026-12-19')).toEqual([])
  })
})

describe('stayTotal', () => {
  it('multiplie le prix par les unités et les animaux', () => {
    expect(stayTotal(28, 4, 1)).toBe(112)
    expect(stayTotal(28, 4, 2)).toBe(224)
    expect(stayTotal(12.5, 3, 1)).toBe(37.5)
  })
  it('reste inconnu sans prix', () => {
    expect(stayTotal(null, 4, 1)).toBeNull()
    expect(stayTotal(undefined, 4, 1)).toBeNull()
  })
})

describe('firstFullDay', () => {
  const occupancy = { '2026-12-20': 7, '2026-12-21': 8 }
  it('trouve le premier jour qui dépasse la capacité', () => {
    expect(firstFullDay('nuit', '2026-12-19', '2026-12-23', 1, 8, occupancy)).toBe('2026-12-21')
    expect(firstFullDay('nuit', '2026-12-19', '2026-12-23', 2, 8, occupancy)).toBe('2026-12-20')
  })
  it('laisse passer un séjour qui tient', () => {
    expect(firstFullDay('nuit', '2026-12-19', '2026-12-21', 1, 8, occupancy)).toBeNull()
  })
  it("ne compte pas la nuit du départ pour un séjour à la nuit, mais compte le jour de départ à la journée", () => {
    expect(firstFullDay('nuit', '2026-12-19', '2026-12-21', 1, 8, occupancy)).toBeNull()
    expect(firstFullDay('jour', '2026-12-19', '2026-12-21', 1, 8, occupancy)).toBe('2026-12-21')
  })
})

describe('dayLoad', () => {
  it('distingue libre, dernières places et complet', () => {
    expect(dayLoad(3, 8)).toBe('free')
    expect(dayLoad(7, 8)).toBe('few')
    expect(dayLoad(8, 8)).toBe('full')
    expect(dayLoad(9, 8)).toBe('full')
  })
  it("traite une capacité nulle comme complet et garde « dernières places » sur une petite capacité", () => {
    expect(dayLoad(0, 0)).toBe('full')
    expect(dayLoad(1, 2)).toBe('few')
    expect(dayLoad(0, 2)).toBe('free')
  })
})

describe('formatTimeRange', () => {
  it('écrit les heures à la française', () => {
    expect(formatTimeRange('08:00:00', '10:00')).toBe('8h – 10h')
    expect(formatTimeRange('17:30', '19:00')).toBe('17h30 – 19h')
  })
})

describe('validateStaySettings', () => {
  it('accepte les réglages par défaut', () => {
    expect(validateStaySettings(DEFAULT_STAY_SETTINGS)).toBeNull()
  })
  it('refuse une capacité hors limites ou non entière', () => {
    expect(validateStaySettings({ ...DEFAULT_STAY_SETTINGS, capacity: 0 })).toMatch(/capacité/)
    expect(validateStaySettings({ ...DEFAULT_STAY_SETTINGS, capacity: 501 })).toMatch(/capacité/)
    expect(validateStaySettings({ ...DEFAULT_STAY_SETTINGS, capacity: 2.5 })).toMatch(/capacité/)
  })
  it("refuse une plage qui finit avant de commencer", () => {
    expect(validateStaySettings({ ...DEFAULT_STAY_SETTINGS, arrival_from: '11:00', arrival_to: '10:00' })).toMatch(/arrivée/)
    expect(validateStaySettings({ ...DEFAULT_STAY_SETTINGS, departure_from: '19:00', departure_to: '19:00' })).toMatch(/départ/)
  })
})

describe('pickDay', () => {
  const ctx = { unit: 'nuit' as const, today: '2026-12-10', capacity: 8, animals: 1, occupancy: { '2026-12-24': 8, '2026-12-25': 8 } }
  it("le premier clic choisit l'arrivée", () => {
    expect(pickDay({ start: null, end: null }, '2026-12-19', ctx)).toEqual({ start: '2026-12-19', end: null, blocked: null })
  })
  it('le second clic choisit le départ', () => {
    expect(pickDay({ start: '2026-12-19', end: null }, '2026-12-23', ctx)).toEqual({ start: '2026-12-19', end: '2026-12-23', blocked: null })
  })
  it('un clic après un séjour complet recommence une arrivée', () => {
    expect(pickDay({ start: '2026-12-19', end: '2026-12-23' }, '2026-12-28', ctx)).toEqual({ start: '2026-12-28', end: null, blocked: null })
  })
  it("un départ avant l'arrivée recommence une arrivée", () => {
    expect(pickDay({ start: '2026-12-19', end: null }, '2026-12-15', ctx).start).toBe('2026-12-15')
  })
  it("à la nuit, un départ le jour de l'arrivée recommence une arrivée (il faut au moins une nuit)", () => {
    expect(pickDay({ start: '2026-12-19', end: null }, '2026-12-19', ctx)).toEqual({ start: '2026-12-19', end: null, blocked: null })
  })
  it('à la journée, un second clic sur le même jour fait une journée', () => {
    expect(pickDay({ start: '2026-12-19', end: null }, '2026-12-19', { ...ctx, unit: 'jour' }))
      .toEqual({ start: '2026-12-19', end: '2026-12-19', blocked: null })
  })
  it('refuse un jour passé', () => {
    const r = pickDay({ start: null, end: null }, '2026-12-01', ctx)
    expect(r.start).toBeNull()
    expect(r.blocked).toMatch(/passé/)
  })
  it('refuse une arrivée un jour complet', () => {
    const r = pickDay({ start: null, end: null }, '2026-12-24', ctx)
    expect(r.start).toBeNull()
    expect(r.blocked).toBe('Plus assez de places le 24/12.')
  })
  it('refuse un départ qui traverse un jour complet, en gardant larrivée', () => {
    const r = pickDay({ start: '2026-12-22', end: null }, '2026-12-27', ctx)
    expect(r).toEqual({ start: '2026-12-22', end: null, blocked: 'Plus assez de places le 24/12 : choisissez un départ plus tôt.' })
  })
  it("autorise de partir un jour complet à la nuit (la nuit du départ n'est pas occupée)", () => {
    expect(pickDay({ start: '2026-12-22', end: null }, '2026-12-24', ctx).end).toBe('2026-12-24')
  })
  it('tient compte du nombre danimaux', () => {
    const r = pickDay({ start: null, end: null }, '2026-12-20', { ...ctx, animals: 2, occupancy: { '2026-12-20': 7 } })
    expect(r.blocked).toBe('Plus assez de places le 20/12.')
  })
})
