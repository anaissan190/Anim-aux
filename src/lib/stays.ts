// src/lib/stays.ts
// Séjours « de date à date » (migration 138). Tout praticien choisit, pour chacun de ses tarifs,
// s'il est facturé à la prestation (rendez-vous à heure fixe), à la journée ou à la nuit. Un tarif
// à la journée ou à la nuit se réserve par un séjour. Les règles de calcul ci-dessous sont celles de
// request_stay côté base : le serveur reste juge, l'écran les reprend pour afficher le prix et
// griser les jours impossibles sans attendre une erreur.
export type BillingUnit = 'prestation' | 'jour' | 'nuit'
export type StayUnit = 'jour' | 'nuit'
export type StayStatus = 'pending' | 'confirmed' | 'refused' | 'cancelled'

export const BILLING_UNIT_LABEL: Record<BillingUnit, string> = {
  prestation: 'À la prestation',
  jour: 'À la journée',
  nuit: 'À la nuit',
}

// Suffixe affiché à côté d'un prix : « 28 € / nuit ».
export const BILLING_UNIT_SUFFIX: Record<BillingUnit, string> = {
  prestation: '',
  jour: ' / jour',
  nuit: ' / nuit',
}

export const STAY_STATUS_LABEL: Record<StayStatus, string> = {
  pending: 'En attente de validation',
  confirmed: 'Confirmé',
  refused: 'Refusé',
  cancelled: 'Annulé',
}

export const MAX_STAY_UNITS = 60
export const MAX_STAY_ANIMALS = 10

export function isBillingUnit(value: unknown): value is BillingUnit {
  return value === 'prestation' || value === 'jour' || value === 'nuit'
}

export function isStayUnit(value: unknown): value is StayUnit {
  return value === 'jour' || value === 'nuit'
}

// Une valeur absente ou inconnue (tarif créé avant la migration) vaut « à la prestation ».
export function billingUnitOf(service: { billing_unit?: string | null } | null | undefined): BillingUnit {
  return isBillingUnit(service?.billing_unit) ? service!.billing_unit as BillingUnit : 'prestation'
}

export function isStayService(service: { billing_unit?: string | null } | null | undefined): boolean {
  return billingUnitOf(service) !== 'prestation'
}

// « 28 € / nuit », « 45 € » ou « Prix sur demande ».
export function formatServicePrice(service: { price?: number | string | null; billing_unit?: string | null }): string {
  if (service.price == null || service.price === '') return 'Prix sur demande'
  return `${formatEuros(Number(service.price))}${BILLING_UNIT_SUFFIX[billingUnitOf(service)]}`
}

export function formatEuros(amount: number): string {
  const rounded = Math.round(amount * 100) / 100
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2).replace('.', ',')} €`
}

// 'AAAA-MM-JJ' qui désigne un vrai jour du calendrier.
export function isValidDay(day: string | null | undefined): day is string {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d, 12))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 86_400_000
}

export function addDays(day: string, n: number): string {
  const date = new Date((dayNumber(day) + n) * 86_400_000)
  return date.toISOString().slice(0, 10)
}

// Nombre de jours ou de nuits facturés : nuit = départ - arrivée ; jour = arrivée et départ inclus.
// null si les dates ne forment pas un séjour valide pour cette unité.
export function stayUnits(unit: StayUnit, start: string | null, end: string | null): number | null {
  if (!isValidDay(start) || !isValidDay(end)) return null
  const diff = dayNumber(end) - dayNumber(start)
  if (unit === 'nuit') return diff >= 1 ? diff : null
  return diff >= 0 ? diff + 1 : null
}

// Jours où un animal occupe une place : nuit = de l'arrivée à la veille du départ ; jour = tout l'intervalle.
export function stayDays(unit: StayUnit, start: string, end: string): string[] {
  const n = stayUnits(unit, start, end)
  if (n == null) return []
  return Array.from({ length: n }, (_, i) => addDays(start, i))
}

export function stayCovers(unit: StayUnit, start: string, end: string, day: string): boolean {
  return stayDays(unit, start, end).includes(day)
}

export function stayTotal(price: number | null | undefined, units: number, animals: number): number | null {
  if (price == null || !Number.isFinite(price)) return null
  return Math.round(price * units * animals * 100) / 100
}

// Premier jour du séjour qui dépasserait la capacité, étant donné l'occupation déjà confirmée
// (jour -> nombre d'animaux). null = le séjour passe.
export function firstFullDay(
  unit: StayUnit, start: string, end: string, animals: number, capacity: number, occupancy: Record<string, number>,
): string | null {
  for (const day of stayDays(unit, start, end)) {
    if ((occupancy[day] ?? 0) + animals > capacity) return day
  }
  return null
}

// État d'un jour pour le calendrier d'occupation / de réservation.
export type DayLoad = 'free' | 'few' | 'full'

export function dayLoad(occupied: number, capacity: number): DayLoad {
  if (capacity <= 0 || occupied >= capacity) return 'full'
  // « Dernières places » : il reste au plus 20 % de la capacité (au moins une place sur les petites crèches).
  return capacity - occupied <= Math.max(1, Math.floor(capacity * 0.2)) ? 'few' : 'free'
}

export interface StaySettings {
  capacity: number
  arrival_from: string
  arrival_to: string
  departure_from: string
  departure_to: string
}

export const DEFAULT_STAY_SETTINGS: StaySettings = {
  capacity: 1, arrival_from: '08:00', arrival_to: '10:00', departure_from: '17:00', departure_to: '19:00',
}

// « 8h – 10h » à partir de '08:00:00' / '10:00'.
export function formatTimeRange(from: string, to: string): string {
  const h = (t: string) => {
    const [hh, mm] = t.split(':')
    return mm && mm !== '00' ? `${Number(hh)}h${mm}` : `${Number(hh)}h`
  }
  return `${h(from)} – ${h(to)}`
}

// Réglages saisis : capacité entière entre 1 et 500, plages d'arrivée et de départ dans l'ordre.
export function validateStaySettings(s: StaySettings): string | null {
  if (!Number.isInteger(s.capacity) || s.capacity < 1 || s.capacity > 500) return 'La capacité doit être un nombre entre 1 et 500.'
  const norm = (t: string) => t.slice(0, 5)
  if (norm(s.arrival_from) >= norm(s.arrival_to)) return "La plage d'arrivée doit commencer avant sa fin."
  if (norm(s.departure_from) >= norm(s.departure_to)) return 'La plage de départ doit commencer avant sa fin.'
  return null
}

// ── Sélection des dates dans le calendrier ───────────────────────────────────────────────────
export interface PickState { start: string | null; end: string | null }
export interface PickContext {
  unit: StayUnit
  today: string
  capacity: number
  animals: number
  occupancy: Record<string, number>
}
export interface PickResult extends PickState { blocked: string | null }

// Un clic sur un jour : premier clic = arrivée, second = départ (un second clic sur le même jour fait un
// séjour d'une seule journée pour un tarif « jour »). Un jour passé ou complet ne peut pas être une
// arrivée ; un départ qui ferait traverser un jour complet est refusé avec une explication.
export function pickDay(state: PickState, day: string, ctx: PickContext): PickResult {
  const fullAt = (start: string, end: string) => firstFullDay(ctx.unit, start, end, ctx.animals, ctx.capacity, ctx.occupancy)
  const frDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`

  if (day < ctx.today) return { ...state, blocked: 'Ce jour est passé.' }

  const startNew = (): PickResult => {
    // Une arrivée doit pouvoir accueillir l'animal : à la nuit, la nuit qui suit ; à la journée, ce jour.
    const probeEnd = ctx.unit === 'nuit' ? addDays(day, 1) : day
    const full = fullAt(day, probeEnd)
    if (full) return { start: state.start, end: state.end, blocked: `Plus assez de places le ${frDay(full)}.` }
    return { start: day, end: null, blocked: null }
  }

  if (!state.start || state.end) return startNew()

  const earliestEnd = ctx.unit === 'nuit' ? addDays(state.start, 1) : state.start
  if (day < earliestEnd) return startNew()

  const full = fullAt(state.start, day)
  if (full) return { start: state.start, end: null, blocked: `Plus assez de places le ${frDay(full)} : choisissez un départ plus tôt.` }
  return { start: state.start, end: day, blocked: null }
}
