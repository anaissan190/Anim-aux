// src/components/stays/StayCalendar.tsx
// Calendrier mensuel de séjours. En mode sélection (client) : un clic pour l'arrivée, un second pour
// le départ ; les jours passés ou complets sont barrés (règles dans pickDay, src/lib/stays.ts).
// En lecture seule (praticien) : chaque jour affiche son remplissage « 7/8 ».
import { useState } from 'react'
import { parisDateKey, shiftMonthKey } from '@/lib/parisTime'
import { dayLoad, pickDay, stayDays, type PickState, type StayUnit } from '@/lib/stays'

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

interface Props {
  capacity: number
  occupancy: Record<string, number>
  // Mois affiché au départ ('AAAA-MM') ; par défaut le mois de la date d'arrivée ou le mois courant.
  initialMonth?: string
  onMonthChange?: (month: string) => void
  // Mode sélection
  unit?: StayUnit
  animals?: number
  start?: string | null
  end?: string | null
  onChange?: (state: PickState) => void
  // Mode lecture seule
  readOnly?: boolean
}

export default function StayCalendar({
  capacity, occupancy, initialMonth, onMonthChange, unit = 'nuit', animals = 1, start = null, end = null, onChange, readOnly = false,
}: Props) {
  const today = parisDateKey()
  const [month, setMonth] = useState(initialMonth ?? (start ?? today).slice(0, 7))
  const [message, setMessage] = useState('')

  const [year, monthNumber] = month.split('-').map(Number)
  const offset = (new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay() + 6) % 7
  const total = daysInMonth(year, monthNumber)
  const selected = new Set(start && end ? stayDays(unit, start, end) : start ? [start] : [])

  function go(delta: number) {
    const next = shiftMonthKey(month, delta)
    setMonth(next)
    onMonthChange?.(next)
  }

  function click(day: string) {
    if (readOnly || !onChange) return
    const result = pickDay({ start, end }, day, { unit, today, capacity, animals, occupancy })
    setMessage(result.blocked ?? '')
    if (!result.blocked || result.start !== start || result.end !== end) onChange({ start: result.start, end: result.end })
  }

  const cells: (string | null)[] = [...Array(offset).fill(null), ...Array.from({ length: total }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)]

  return (
    <div className="bg-white border border-sand-200 rounded-2xl p-4">
      <div className="flex items-center justify-between mb-3">
        <button type="button" onClick={() => go(-1)} aria-label="Mois précédent" className="px-3 py-1 text-xl text-gray-400 hover:text-sage-600">‹</button>
        <p className="font-serif font-bold text-gray-900 capitalize" aria-live="polite">{MONTHS[monthNumber - 1]} {year}</p>
        <button type="button" onClick={() => go(1)} aria-label="Mois suivant" className="px-3 py-1 text-xl text-gray-400 hover:text-sage-600">›</button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((w, i) => <span key={i} className="text-xs text-gray-400 py-1">{w}</span>)}
        {cells.map((day, i) => {
          if (!day) return <span key={`e${i}`} />
          const occupied = occupancy[day] ?? 0
          const load = dayLoad(occupied, capacity)
          const past = day < today
          const isStart = day === start
          const isEnd = day === end
          const inRange = selected.has(day)
          const label = Number(day.slice(8))
          if (readOnly) {
            const tone = load === 'full' ? 'bg-sage-500 text-white' : load === 'few' ? 'bg-sage-100 text-sage-800' : 'bg-moss-100 text-moss-800'
            return (
              <div key={day} data-day={day} data-load={load}
                className={`rounded-lg py-1.5 text-sm ${past ? 'opacity-50' : ''} ${tone}`}>
                {label}
                <span className="block text-[10px] opacity-80 tabular-nums">{occupied}/{capacity}</span>
              </div>
            )
          }
          const blocked = past || load === 'full'
          return (
            <button key={day} type="button" data-day={day} data-load={load} data-selected={inRange || isStart || isEnd ? 'true' : 'false'}
              onClick={() => click(day)} disabled={past}
              aria-label={`${label} ${MONTHS[monthNumber - 1]}${load === 'full' ? ', complet' : load === 'few' ? ', dernières places' : ''}`}
              className={`rounded-lg py-2 text-sm transition-colors
                ${isStart || isEnd ? 'bg-sage-500 text-white font-bold' : inRange ? 'bg-sage-100 text-sage-800' : ''}
                ${!(isStart || isEnd || inRange) && blocked ? 'text-gray-300 line-through bg-sand-50' : ''}
                ${!(isStart || isEnd || inRange) && !blocked ? `hover:bg-sage-50 text-gray-800 ${load === 'few' ? 'shadow-[inset_0_-3px_0_#f2b45c]' : ''}` : ''}`}>
              {label}
            </button>
          )
        })}
      </div>
      {message && <p role="alert" className="text-xs text-red-600 mt-3">{message}</p>}
      <div className="flex flex-wrap gap-4 text-xs text-gray-500 mt-3">
        {readOnly ? (
          <>
            <span><i className="inline-block w-3 h-3 rounded bg-moss-100 align-[-1px] mr-1" />Places libres</span>
            <span><i className="inline-block w-3 h-3 rounded bg-sage-100 align-[-1px] mr-1" />Presque complet</span>
            <span><i className="inline-block w-3 h-3 rounded bg-sage-500 align-[-1px] mr-1" />Complet</span>
          </>
        ) : (
          <>
            <span><i className="inline-block w-3 h-3 rounded bg-sage-500 align-[-1px] mr-1" />Votre séjour</span>
            <span><i className="inline-block w-3 h-3 rounded bg-white border border-sand-200 shadow-[inset_0_-3px_0_#f2b45c] align-[-1px] mr-1" />Dernières places</span>
            <span><i className="inline-block w-3 h-3 rounded bg-sand-100 align-[-1px] mr-1" />Complet</span>
          </>
        )}
      </div>
    </div>
  )
}
