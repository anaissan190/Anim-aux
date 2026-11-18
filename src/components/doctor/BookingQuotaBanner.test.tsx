import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const state = { quota: null as any, canSell: true }
vi.mock('@/hooks/useData', () => ({ useDoctorQuota: () => ({ data: state.quota }) }))
vi.mock('@/lib/nativeApp', () => ({ canSellSubscriptions: () => state.canSell }))
import BookingQuotaBanner from './BookingQuotaBanner'

const renderBanner = () => render(<MemoryRouter><BookingQuotaBanner doctorId="doc-1" /></MemoryRouter>)

beforeEach(() => { state.quota = null; state.canSell = true })

describe('BookingQuotaBanner', () => {
  it('ne montre rien tant que la base na pas répondu', () => {
    renderBanner()
    expect(screen.queryByTestId('booking-quota-banner')).toBeNull()
  })

  it("ne montre rien à un abonné", () => {
    state.quota = { paid: true, used: 30, quota: 10 }
    renderBanner()
    expect(screen.queryByTestId('booking-quota-banner')).toBeNull()
  })

  it("rassure pendant l'essai, sans bouton d'abonnement", () => {
    state.quota = { paid: false, used: 3, quota: 10 }
    renderBanner()
    expect(screen.getByText('Vos 10 premiers rendez-vous sont offerts')).toBeTruthy()
    expect(screen.queryByText(/Voir l.abonnement/)).toBeNull()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('3')
  })

  it('prévient quand il reste peu de rendez-vous', () => {
    state.quota = { paid: false, used: 8, quota: 10 }
    renderBanner()
    expect(screen.getByText('Plus que 2 rendez-vous offerts')).toBeTruthy()
    expect(screen.getByText(/Voir l.abonnement/).getAttribute('href')).toBe('/abonnement')
  })

  it('explique la suspension une fois le quota atteint', () => {
    state.quota = { paid: false, used: 10, quota: 10 }
    renderBanner()
    expect(screen.getByTestId('booking-quota-banner').getAttribute('data-kind')).toBe('exhausted')
    expect(screen.getByText(/suspendues jusqu.à votre abonnement/)).toBeTruthy()
  })

  it("n'invite pas à s'abonner dans l'application native", () => {
    state.canSell = false
    state.quota = { paid: false, used: 10, quota: 10 }
    renderBanner()
    expect(screen.queryByText(/Voir l.abonnement/)).toBeNull()
    expect(screen.getByText(/ne sont plus disponibles avec votre offre actuelle/)).toBeTruthy()
  })
})
