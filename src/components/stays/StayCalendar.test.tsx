import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import StayCalendar from './StayCalendar'

const day = (d: string) => document.querySelector(`[data-day="${d}"]`) as HTMLElement

describe('StayCalendar (sélection)', () => {
  it("un clic choisit l'arrivée et le suivant le départ", () => {
    const onChange = vi.fn()
    const { rerender } = render(<StayCalendar capacity={8} occupancy={{}} initialMonth="2099-03" unit="nuit" onChange={onChange} />)
    fireEvent.click(day('2099-03-10'))
    expect(onChange).toHaveBeenLastCalledWith({ start: '2099-03-10', end: null })
    rerender(<StayCalendar capacity={8} occupancy={{}} initialMonth="2099-03" unit="nuit" start="2099-03-10" end={null} onChange={onChange} />)
    fireEvent.click(day('2099-03-14'))
    expect(onChange).toHaveBeenLastCalledWith({ start: '2099-03-10', end: '2099-03-14' })
  })

  it('refuse un départ qui traverse un jour complet et explique pourquoi', () => {
    const onChange = vi.fn()
    render(<StayCalendar capacity={2} occupancy={{ '2099-03-12': 2 }} initialMonth="2099-03" unit="nuit" start="2099-03-10" end={null} onChange={onChange} />)
    fireEvent.click(day('2099-03-15'))
    expect(screen.getByRole('alert').textContent).toMatch(/Plus assez de places le 12\/03/)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('signale les jours complets et les dernières places dans le libellé', () => {
    render(<StayCalendar capacity={8} occupancy={{ '2099-03-12': 8, '2099-03-13': 7 }} initialMonth="2099-03" />)
    expect(day('2099-03-12').getAttribute('aria-label')).toMatch(/complet/)
    expect(day('2099-03-13').getAttribute('aria-label')).toMatch(/dernières places/)
    expect(day('2099-03-14').getAttribute('aria-label')).toBe('14 mars')
  })

  it('navigue entre les mois', () => {
    const onMonthChange = vi.fn()
    render(<StayCalendar capacity={8} occupancy={{}} initialMonth="2099-12" onMonthChange={onMonthChange} />)
    fireEvent.click(screen.getByLabelText('Mois suivant'))
    expect(onMonthChange).toHaveBeenCalledWith('2100-01')
    expect(screen.getByText(/janvier 2100/)).toBeTruthy()
  })
})

describe('StayCalendar (lecture seule)', () => {
  it("affiche le remplissage de chaque jour et n'est pas cliquable", () => {
    const onChange = vi.fn()
    render(<StayCalendar readOnly capacity={8} occupancy={{ '2099-03-12': 8, '2099-03-13': 3 }} initialMonth="2099-03" onChange={onChange} />)
    expect(day('2099-03-12').textContent).toContain('8/8')
    expect(day('2099-03-12').getAttribute('data-load')).toBe('full')
    expect(day('2099-03-13').textContent).toContain('3/8')
    fireEvent.click(day('2099-03-12'))
    expect(onChange).not.toHaveBeenCalled()
    expect(document.querySelector('button[data-day]')).toBeNull()
  })
})
