import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const state = {
  offers: [] as any[], animals: [] as any[], offersLoading: false,
  settings: { capacity: 8, arrival_from: '08:00', arrival_to: '10:00', departure_from: '17:00', departure_to: '19:00' },
}
const mutate = vi.fn()
vi.mock('@/hooks/useData', () => ({
  useDoctor: () => ({ data: { id: 'doc-1', city: 'Lyon', profiles: { first_name: 'Marie', last_name: 'Durand' } } }),
  useStayOffers: () => ({ data: state.offers, isLoading: state.offersLoading }),
  useDoctorStaySettings: () => ({ data: { saved: true, settings: state.settings } }),
  useAnimals: () => ({ data: state.animals }),
  useStayOccupancy: () => ({ data: {} }),
  useRequestStay: () => ({ mutate, isPending: false, error: null }),
}))
vi.mock('@/lib/parisTime', async (orig) => ({ ...(await orig<any>()), parisDateKey: () => '2099-03-01' }))
vi.mock('@/components/ui/Navbar', () => ({ default: () => null }))
vi.mock('@/components/ui/BackButton', () => ({ default: () => null }))
import StayBookPage from './StayBookPage'

const renderPage = () => render(
  <MemoryRouter initialEntries={['/sejour/doc-1']}>
    <Routes><Route path="/sejour/:doctorId" element={<StayBookPage />} /></Routes>
  </MemoryRouter>,
)
const day = (d: string) => document.querySelector(`[data-day="${d}"]`) as HTMLElement

beforeEach(() => {
  vi.clearAllMocks()
  state.offers = [{ id: 'srv-1', name: 'Pension', price: 28, billing_unit: 'nuit' }]
  state.animals = [{ id: 'a1', name: 'Rex', species: 'dog' }, { id: 'a2', name: 'Mila', species: 'dog' }]
  state.offersLoading = false
})

describe('StayBookPage', () => {
  it("indique que le praticien ne propose pas de séjour s'il n'a aucun tarif au jour ou à la nuit", () => {
    state.offers = []
    renderPage()
    expect(screen.getByText(/ne propose pas de réservation de séjour/)).toBeTruthy()
  })

  it('calcule le total selon les nuits et le nombre danimaux, puis envoie la demande', () => {
    renderPage()
    fireEvent.click(screen.getByText('Rex'))
    fireEvent.click(day('2099-03-10'))
    fireEvent.click(day('2099-03-13'))
    const summary = screen.getByTestId('stay-summary')
    expect(summary.textContent).toContain('3 nuits')
    expect(summary.textContent).toContain('84 €')
    fireEvent.click(screen.getByText('Mila'))
    expect(screen.getByTestId('stay-summary').textContent).toContain('168 €')

    fireEvent.click(screen.getByText('Envoyer ma demande de séjour'))
    expect(mutate).toHaveBeenCalledWith(
      { doctorId: 'doc-1', serviceId: 'srv-1', animalIds: ['a1', 'a2'], start: '2099-03-10', end: '2099-03-13', message: '' },
      expect.any(Object),
    )
  })

  it("garde le bouton désactivé tant qu'aucun animal ni date ne sont choisis", () => {
    renderPage()
    const button = screen.getByText('Envoyer ma demande de séjour') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(screen.getByText('Rex'))
    expect(button.disabled).toBe(true)
    fireEvent.click(day('2099-03-10'))
    fireEvent.click(day('2099-03-12'))
    expect(button.disabled).toBe(false)
  })

  it("demande d'abord de choisir une formule quand il y en a plusieurs", () => {
    state.offers = [
      { id: 'srv-1', name: 'Pension', price: 28, billing_unit: 'nuit' },
      { id: 'srv-2', name: 'Garderie', price: 18, billing_unit: 'jour' },
    ]
    renderPage()
    expect(screen.getByText(/Choisissez d.abord une formule/)).toBeTruthy()
    fireEvent.click(screen.getByLabelText(/Garderie/))
    expect(day('2099-03-10')).toBeTruthy()
  })

  it("propose d'ajouter un animal quand le compte n'en a pas", () => {
    state.animals = []
    renderPage()
    expect(screen.getByText('Aucun animal enregistré')).toBeTruthy()
  })
})
