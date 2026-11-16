import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const state = { stays: [] as any[], loading: false }
const cancel = vi.fn()
vi.mock('@/hooks/useData', () => ({
  useMyStays: () => ({ data: state.stays, isLoading: state.loading }),
  useCancelStay: () => ({ mutateAsync: cancel, isPending: false }),
}))
vi.mock('@/components/ui/Navbar', () => ({ default: () => null }))
vi.mock('@/components/ui/BackButton', () => ({ default: () => null }))
import MyStaysPage from './MyStaysPage'

const stay = (over: any) => ({
  id: 's1', unit: 'nuit', units: 3, service_name: 'Pension', animal_names: ['Rex'], total_price: 84,
  start_date: '2099-03-10', end_date: '2099-03-13', status: 'pending', response_reason: null, ...over,
})
const renderPage = () => render(<MemoryRouter><MyStaysPage /></MemoryRouter>)

beforeEach(() => { vi.clearAllMocks(); state.stays = []; state.loading = false; cancel.mockResolvedValue(undefined) })

describe('MyStaysPage', () => {
  it("invite à trouver un praticien quand il n'y a aucun séjour", () => {
    renderPage()
    expect(screen.getByText(/pas encore demandé de séjour/)).toBeTruthy()
  })

  it('affiche dates, animaux, unités et prix', () => {
    state.stays = [stay({})]
    renderPage()
    expect(screen.getByText('10/03/2099 → 13/03/2099')).toBeTruthy()
    expect(screen.getByText(/Rex · 3 nuits · Pension · 84 €/)).toBeTruthy()
    expect(screen.getByText('En attente de validation')).toBeTruthy()
  })

  it('annule une demande après confirmation', async () => {
    state.stays = [stay({})]
    renderPage()
    fireEvent.click(screen.getByText('Annuler ma demande'))
    fireEvent.click(screen.getByText('Oui, annuler'))
    await waitFor(() => expect(cancel).toHaveBeenCalledWith('s1'))
  })

  it("n'offre pas l'annulation d'un séjour refusé et montre le motif", () => {
    state.stays = [stay({ status: 'refused', response_reason: 'Complet ce week-end' })]
    renderPage()
    expect(screen.queryByText('Annuler ma demande')).toBeNull()
    expect(screen.getByText(/Complet ce week-end/)).toBeTruthy()
  })

  it("n'offre pas l'annulation d'un séjour confirmé déjà commencé", () => {
    state.stays = [stay({ status: 'confirmed', start_date: '2000-01-01', end_date: '2000-01-05' })]
    renderPage()
    expect(screen.queryByText('Annuler ma demande')).toBeNull()
  })
})
