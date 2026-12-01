import { describe, it, expect } from 'vitest'
import {
  validateRanges, findConflict, buildAvailabilityRows, suggestNextRange, describeAddition, timeToMinutes,
} from './availabilityRanges'

const r = (start_time: string, end_time: string) => ({ start_time, end_time })

describe('validateRanges', () => {
  it('accepte une matinée et une après-midi séparées par la pause', () => {
    expect(validateRanges([r('08:00', '12:00'), r('14:00', '18:00')])).toBeNull()
  })
  it('accepte deux plages qui se touchent (12h-12h)', () => {
    expect(validateRanges([r('08:00', '12:00'), r('12:00', '18:00')])).toBeNull()
  })
  it('refuse une liste vide, un champ vide et une fin avant le début', () => {
    expect(validateRanges([])).toContain('au moins une plage')
    expect(validateRanges([r('', '12:00')])).toContain('Renseignez')
    expect(validateRanges([r('12:00', '08:00')])).toContain('12:00–08:00')
    expect(validateRanges([r('09:00', '09:00')])).toContain('incorrecte')
  })
  it('refuse deux plages qui se chevauchent en les nommant', () => {
    const msg = validateRanges([r('08:00', '12:00'), r('11:00', '15:00')])
    expect(msg).toContain('08:00–12:00')
    expect(msg).toContain('11:00–15:00')
    expect(msg).toContain('chevauchent')
  })
})

describe('findConflict', () => {
  const existing = [
    { day_of_week: 1, start_time: '09:00:00', end_time: '12:00:00' },
    { day_of_week: 3, start_time: '14:00:00', end_time: '18:00:00' },
  ]
  it("ne signale rien quand les plages tombent à côté de l'existant ou un autre jour", () => {
    expect(findConflict([1], [r('14:00', '18:00')], existing)).toBeNull()
    expect(findConflict([2], [r('09:00', '12:00')], existing)).toBeNull()
    expect(findConflict([1], [r('12:00', '14:00')], existing)).toBeNull()
  })
  it('signale une plage qui recouvre une plage existante, avec le jour et les heures', () => {
    const msg = findConflict([1], [r('11:00', '13:00')], existing)
    expect(msg).toContain('lundi')
    expect(msg).toContain('11:00–13:00')
    expect(msg).toContain('09:00–12:00')
  })
  it('regarde chaque jour choisi et cite le premier de la semaine', () => {
    expect(findConflict([3, 0, 1], [r('10:00', '11:00')], existing)).toContain('lundi')
    expect(findConflict([2, 3], [r('15:00', '16:00')], existing)).toContain('mercredi')
  })
})

describe('buildAvailabilityRows', () => {
  it('crée une ligne par jour et par plage, du lundi au dimanche, heures sans secondes', () => {
    const rows = buildAvailabilityRows('d1', [0, 2, 1], [r('08:00:00', '12:00'), r('14:00', '18:00')])
    expect(rows.map(x => [x.day_of_week, x.start_time, x.end_time])).toEqual([
      [1, '08:00', '12:00'], [1, '14:00', '18:00'],
      [2, '08:00', '12:00'], [2, '14:00', '18:00'],
      [0, '08:00', '12:00'], [0, '14:00', '18:00'],
    ])
    expect(rows.every(x => x.doctor_id === 'd1')).toBe(true)
  })
  it("ne crée rien sans jour", () => {
    expect(buildAvailabilityRows('d1', [], [r('08:00', '12:00')])).toEqual([])
  })
})

describe('suggestNextRange', () => {
  it("propose l'après-midi après une matinée", () => {
    expect(suggestNextRange([r('09:00', '12:00')])).toEqual(r('14:00', '18:00'))
    expect(suggestNextRange([r('08:00', '12:00')])).toEqual(r('14:00', '18:00'))
  })
  it("part sur 9h quand il n'y a encore aucune plage et s'arrête avant minuit", () => {
    expect(suggestNextRange([])).toEqual(r('09:00', '13:00'))
    expect(suggestNextRange([r('09:00', '21:30')])).toBeNull()
  })
  it('plafonne la fin à 23:59', () => {
    expect(suggestNextRange([r('08:00', '19:00')])).toEqual(r('21:00', '23:59'))
  })
})

describe('describeAddition et timeToMinutes', () => {
  it('résume ce qui va être ajouté', () => {
    expect(describeAddition([1], [r('08:00', '12:00')])).toBe('Ajoute 1 plage horaire.')
    expect(describeAddition([1, 2, 3], [r('08:00', '12:00'), r('14:00', '18:00')]))
      .toBe('Ajoute 6 plages horaires (2 par jour × 3 jours).')
    expect(describeAddition([], [r('08:00', '12:00')])).toBe('')
  })
  it('lit HH:MM et HH:MM:SS', () => {
    expect(timeToMinutes('08:30')).toBe(510)
    expect(timeToMinutes('14:00:00')).toBe(840)
  })
})
