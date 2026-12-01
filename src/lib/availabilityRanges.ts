// src/lib/availabilityRanges.ts
// Saisie des disponibilités d'un praticien : plusieurs plages dans la même journée (8h-12h puis
// 14h-18h) et plusieurs jours d'un coup. Avant, le formulaire n'acceptait qu'un jour et une plage
// par ajout : un praticien qui fermait à midi devait refaire l'opération pour chaque demi-journée
// et chaque jour (demande d'Anaïs, test du 01/12/2026). La génération des créneaux
// (`generateAvailableSlots`) gérait déjà plusieurs plages par jour : seule la saisie change.
//
// Jours : 0 = dimanche … 6 = samedi, comme la colonne `availabilities.day_of_week`.

export interface TimeRange {
  start_time: string // « HH:MM » (la base renvoie « HH:MM:SS », on ne lit que HH:MM)
  end_time: string
}

export interface ExistingAvailability extends TimeRange {
  day_of_week: number
}

export interface AvailabilityRow extends TimeRange {
  doctor_id: string
  day_of_week: number
}

export const DAY_NAMES = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'] as const

// Lundi → dimanche, dans l'ordre d'affichage français (colonne `day_of_week` entre parenthèses).
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const
export const WEEKDAYS = [1, 2, 3, 4, 5] as const

export function timeToMinutes(t: string): number {
  const [h, m] = t.slice(0, 5).split(':').map(Number)
  return h * 60 + m
}

function minutesToTime(total: number): string {
  const h = Math.floor(total / 60)
  const m = total % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

// Lundi en premier : lundi = 0 … dimanche = 6.
const weekIndex = (day: number) => (day + 6) % 7
const byWeekOrder = (a: number, b: number) => weekIndex(a) - weekIndex(b)

const short = (t: string) => t.slice(0, 5)
const label = (r: TimeRange) => `${short(r.start_time)}–${short(r.end_time)}`
const overlaps = (a: TimeRange, b: TimeRange) =>
  timeToMinutes(a.start_time) < timeToMinutes(b.end_time) && timeToMinutes(b.start_time) < timeToMinutes(a.end_time)

// Contrôle des plages saisies, indépendamment des jours et de ce qui existe déjà.
export function validateRanges(ranges: TimeRange[]): string | null {
  if (ranges.length === 0) return 'Ajoutez au moins une plage horaire.'
  for (const r of ranges) {
    if (!r.start_time || !r.end_time) return 'Renseignez le début et la fin de chaque plage.'
    if (timeToMinutes(r.start_time) >= timeToMinutes(r.end_time)) {
      return `La plage ${label(r)} est incorrecte : l'heure de fin doit être après l'heure de début.`
    }
  }
  for (let i = 0; i < ranges.length; i++) {
    for (let j = i + 1; j < ranges.length; j++) {
      if (overlaps(ranges[i], ranges[j])) {
        return `Les plages ${label(ranges[i])} et ${label(ranges[j])} se chevauchent.`
      }
    }
  }
  return null
}

// Une plage qui en recouvre une déjà enregistrée proposerait deux fois les mêmes créneaux.
export function findConflict(
  days: number[],
  ranges: TimeRange[],
  existing: ExistingAvailability[],
): string | null {
  for (const day of [...days].sort(byWeekOrder)) {
    for (const r of ranges) {
      const clash = existing.find(e => e.day_of_week === day && overlaps(r, e))
      if (clash) {
        return `Le ${DAY_NAMES[day]}, la plage ${label(r)} chevauche ${label(clash)} déjà enregistrée. Supprimez-la d'abord ou ajustez les horaires.`
      }
    }
  }
  return null
}

// Une ligne par jour et par plage, prêtes à être insérées en une seule fois.
export function buildAvailabilityRows(doctorId: string, days: number[], ranges: TimeRange[]): AvailabilityRow[] {
  const sortedDays = [...days].sort(byWeekOrder)
  return sortedDays.flatMap(day =>
    ranges.map(r => ({
      doctor_id: doctorId,
      day_of_week: day,
      start_time: short(r.start_time),
      end_time: short(r.end_time),
    })),
  )
}

// Plage proposée par « + Ajouter une plage » : 2 h après la fin de la dernière, sur 4 h au plus
// (9h-12h → 14h-18h). Renvoie null quand il ne reste plus de place dans la journée.
export function suggestNextRange(ranges: TimeRange[]): TimeRange | null {
  const lastEnd = ranges.reduce((max, r) => Math.max(max, r.end_time ? timeToMinutes(r.end_time) : 0), 0)
  const start = lastEnd === 0 ? 9 * 60 : lastEnd + 120
  if (start >= 23 * 60) return null
  return { start_time: minutesToTime(start), end_time: minutesToTime(Math.min(start + 240, 23 * 60 + 59)) }
}

// Résumé affiché sous le bouton : « 4 créneaux (2 plages × 2 jours) ».
export function describeAddition(days: number[], ranges: TimeRange[]): string {
  const total = days.length * ranges.length
  if (total === 0) return ''
  if (total === 1) return 'Ajoute 1 plage horaire.'
  return `Ajoute ${total} plages horaires (${ranges.length} par jour × ${days.length} jour${days.length > 1 ? 's' : ''}).`
}
