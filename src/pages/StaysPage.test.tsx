import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const state = {
  hasPro: true as boolean | undefined,
  saved: { saved: true, settings: { capacity: 8, arrival_from: '08:00:00', arrival_to: '10:00:00', departure_from: '17:00:00', departure_to: '19:00:00' } } as any,
  stays: [] as any[],
}
const save = vi.fn()
const respond = vi.fn()
vi.mock('@/hooks/useData', () => ({
  useCurrentDoctor: () => ({ data: { id: 'doc-1' } }),
  useDoctorHasPro: () => ({ data: state.hasPro }),
  useDoctorStaySettings: () => ({ data: state.saved }),
  useSaveStaySettings: () => ({ mutateAsync: save, isPending: false }),
  useStayOccupancy: () => ({ data: {} }),
  useDoctorStays: () => ({ data: state.stays }),
  useRespondStay: () => ({ mutateAsync: respond, isPending: false }),
}))
vi.mock('@/components/ui/Navbar', () => ({ default: () => null }))
vi.mock('@/components/ui/BackButton', () => ({ default: () => null }))
import StaysPage from './StaysPage'

const pendingStay = {
  id: 's1', unit: 'nuit', units: 3, service_name: 'Pension', animal_names: ['Rex'], total_price: 84, message: 'Allergique au poulet',
  start_date: '2099-03-10', end_date: '2099-03-13', status: 'pending', profiles: { first_name: 'Léa', last_name: 'Martin', phone: '0600000000' },
}
const renderPage = () => render(<MemoryRouter><StaysPage /></MemoryRouter>)

beforeEach(() => {
  vi.clearAllMocks(); state.hasPro = true; state.stays = []
  state.saved = { saved: true, settings: { capacity: 8, arrival_from: '08:00:00', arrival_to: '10:00:00', departure_from: '17:00:00', departure_to: '19:00:00' } }
  save.mockResolvedValue(undefined); respond.mockResolvedValue(undefined)
})

describe('StaysPage', () => {
  it('prévient quand la capacité na jamais été enregistrée', () => {
    state.saved = { saved: false, settings: state.saved.settings }
    renderPage()
    expect(screen.getByText(/capacité n.est pas encore enregistrée/)).toBeTruthy()
  })

  it("propose les formules quand le praticien n'a pas d'abonnement", () => {
    state.hasPro = false
    renderPage()
    expect(screen.getByText(/font partie de l.abonnement/)).toBeTruthy()
  })

  it('refuse une capacité invalide et enregistre une capacité valide', async () => {
    renderPage()
    const input = screen.getByLabelText(/Nombre d.animaux accueillis/) as HTMLInputElement
    fireEvent.change(input, { target: { value: '0' } })
    expect((screen.getByText('Enregistrer') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(input, { target: { value: '12' } })
    fireEvent.click(screen.getByText('Enregistrer'))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ doctorId: 'doc-1', settings: expect.objectContaining({ capacity: 12, arrival_from: '08:00' }) }))
  })

  it('accepte une demande en attente', async () => {
    state.stays = [pendingStay]
    renderPage()
    expect(screen.getByText(/Allergique au poulet/)).toBeTruthy()
    fireEvent.click(screen.getByText('Accepter'))
    await waitFor(() => expect(respond).toHaveBeenCalledWith({ stayId: 's1', accept: true, reason: undefined }))
  })

  it('refuse une demande avec un motif', async () => {
    state.stays = [pendingStay]
    renderPage()
    fireEvent.click(screen.getByText('Refuser'))
    fireEvent.change(screen.getByPlaceholderText(/Motif/), { target: { value: 'Complet' } })
    fireEvent.click(screen.getByText('Confirmer le refus'))
    await waitFor(() => expect(respond).toHaveBeenCalledWith({ stayId: 's1', accept: false, reason: 'Complet' }))
  })
})
