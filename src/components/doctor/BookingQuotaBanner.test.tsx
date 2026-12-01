import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const state = { quota: null as any, canSell: true, card: null as any, phase: 'open', startError: null as any }
const startMutate = vi.fn()
const setupMutate = vi.fn()
vi.mock('@/hooks/useData', () => ({
  useDoctorQuota: () => ({ data: state.quota }),
  useMyCard: () => ({ data: state.card, isLoading: false }),
  useLaunchSettings: () => ({ data: { phase: state.phase } }),
  useStartCardSetup: () => ({ mutate: setupMutate, isPending: false, error: null }),
  useStartSubscriptionWithCard: () => ({ mutate: startMutate, isPending: false, error: state.startError }),
}))
vi.mock('@/lib/nativeApp', () => ({ canSellSubscriptions: () => state.canSell }))
import BookingQuotaBanner from './BookingQuotaBanner'

const renderBanner = () => render(<MemoryRouter><BookingQuotaBanner doctorId="doc-1" /></MemoryRouter>)

beforeEach(() => {
  vi.clearAllMocks()
  state.quota = null; state.canSell = true; state.card = null; state.phase = 'open'; state.startError = null
})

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

describe('BookingQuotaBanner : carte enregistrée', () => {
  const visa = { brand: 'visa', last4: '4242', expMonth: 8, expYear: 2030 }

  it('montre une pastille par rendez-vous offert, remplies selon les rendez-vous pris', () => {
    state.quota = { paid: false, used: 3, quota: 10 }
    const { container } = renderBanner()
    const dots = container.querySelectorAll('[role="progressbar"] > span')
    expect(dots).toHaveLength(10)
    expect([...dots].filter(d => d.className.includes('bg-sage-600'))).toHaveLength(3)
  })

  it('garde une barre quand le quota est grand', () => {
    state.quota = { paid: false, used: 30, quota: 50 }
    const { container } = renderBanner()
    expect(container.querySelectorAll('[role="progressbar"] > span')).toHaveLength(0)
    expect(screen.getByRole('progressbar').getAttribute('aria-valuemax')).toBe('50')
  })

  it("invite à enregistrer sa carte (0 €) tant qu'il n'y en a pas, avec un bouton", () => {
    state.quota = { paid: false, used: 3, quota: 10 }
    renderBanner()
    expect(screen.getByTestId('card-missing')).toHaveTextContent('Ajoutez votre carte (0 €) pour ne pas être interrompu au 11e rendez-vous.')
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer ma carte' }))
    expect(setupMutate).toHaveBeenCalledTimes(1)
  })

  it("montre la carte enregistrée et rassure : aucun prélèvement avant le 11e rendez-vous", () => {
    state.quota = { paid: false, used: 7, quota: 10 }
    state.card = visa
    renderBanner()
    const box = screen.getByTestId('card-on-file')
    expect(box).toHaveTextContent('Carte Visa •••• 4242')
    expect(box).toHaveTextContent('Aucun prélèvement avant le 11e rendez-vous')
    expect(screen.queryByTestId('card-missing')).toBeNull()
  })

  it("une fois les 10 rendez-vous utilisés, avec une carte : « Lancer mon abonnement » d'un clic, et le consentement", () => {
    state.quota = { paid: false, used: 10, quota: 10 }
    state.card = visa
    renderBanner()
    expect(screen.getByTestId('start-consent')).toHaveTextContent('39,90 € par mois')
    fireEvent.click(screen.getByRole('button', { name: 'Lancer mon abonnement' }))
    expect(startMutate).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/Voir l.abonnement/)).toBeNull()
  })

  it("quota atteint sans carte : le lien vers l'abonnement, pas de bouton d'un clic", () => {
    state.quota = { paid: false, used: 10, quota: 10 }
    renderBanner()
    expect(screen.queryByRole('button', { name: 'Lancer mon abonnement' })).toBeNull()
    expect(screen.getByText(/Voir l.abonnement/).getAttribute('href')).toBe('/abonnement')
  })

  it("si la banque refuse, explique et renvoie vers la page de paiement classique", () => {
    state.quota = { paid: false, used: 10, quota: 10 }
    state.card = visa
    state.startError = Object.assign(new Error('Votre carte a été refusée.'), { code: 'card_refused' })
    renderBanner()
    expect(screen.getByRole('alert')).toHaveTextContent('Votre carte a été refusée.')
    expect(screen.getByText('Continuer vers le paiement').getAttribute('href')).toBe('/abonnement')
  })

  it("n'affiche aucune carte dans l'application native", () => {
    state.canSell = false
    state.quota = { paid: false, used: 10, quota: 10 }
    state.card = visa
    renderBanner()
    expect(screen.queryByTestId('card-on-file')).toBeNull()
    expect(screen.queryByTestId('card-missing')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lancer mon abonnement' })).toBeNull()
  })

  it("n'affiche aucune carte pendant le pré-lancement (le paiement est fermé)", () => {
    state.phase = 'prelaunch'
    state.quota = { paid: false, used: 3, quota: 10 }
    renderBanner()
    expect(screen.queryByTestId('card-missing')).toBeNull()
  })
})
