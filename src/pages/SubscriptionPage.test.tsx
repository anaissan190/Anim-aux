import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// La page assemble plusieurs hooks de données : on les remplace par des valeurs contrôlées.
const state = {
  doctor: { id: 'doc-1', verification_status: 'verified', plan: 'free' } as any,
  clinic: null as any,
  hasPro: false as boolean | undefined,
  subscriptions: [] as any[],
  launch: { phase: 'open', publicLaunchDate: null } as any,
  intended: null as any,
  card: null as any,
  cardError: null as any,
}
const mutateCheckout = vi.fn()
const mutateIntended = vi.fn()
const mutatePortal = vi.fn()
const mutateWithCard = vi.fn()

vi.mock('@/hooks/useData', () => ({
  useCurrentDoctor: () => ({ data: state.doctor }),
  useMyClinic: () => ({ data: state.clinic }),
  useDoctorQuota: () => ({ data: state.hasPro === undefined ? undefined : { paid: state.hasPro, used: 0, quota: 10 } }),
  useMySubscriptions: () => ({ data: state.subscriptions }),
  useStartCheckout: () => ({ mutate: mutateCheckout, isPending: false, error: null }),
  useOpenBillingPortal: () => ({ mutate: mutatePortal, isPending: false, error: null }),
  useMyCard: () => ({ data: state.card }),
  useStartSubscriptionWithCard: () => ({ mutate: mutateWithCard, isPending: false, error: state.cardError }),
  useLaunchSettings: () => ({ data: state.launch }),
  useMyIntendedPlan: () => ({ data: state.intended }),
  useSetMyIntendedPlan: () => ({ mutate: mutateIntended, isPending: false, error: null }),
}))
vi.mock('@/components/ui/Navbar', () => ({ default: () => null }))
vi.mock('@/components/ui/BackButton', () => ({ default: () => null }))

import { useAuthStore } from '@/lib/authStore'
import SubscriptionPage from './SubscriptionPage'

function renderPage(search = '') {
  const queryClient = new QueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/abonnement${search}`]}><SubscriptionPage /></MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  state.doctor = { id: 'doc-1', verification_status: 'verified', plan: 'free' }
  state.clinic = null
  state.hasPro = false
  state.subscriptions = []
  state.launch = { phase: 'open', publicLaunchDate: null }
  state.intended = null
  state.card = null
  state.cardError = null
  useAuthStore.setState({ user: { id: 'u1', email: 'a@a.fr', role: 'doctor', is_admin: false, created_at: '' } as any, profile: null, loading: false })
})

describe('SubscriptionPage', () => {
  it('affiche les quatre offres : gratuite, abonnement, cabinet et grand cabinet sur mesure', () => {
    renderPage()
    expect(screen.getByText('Gratuite')).toBeInTheDocument()
    expect(screen.getByText(/39,90 €/)).toBeInTheDocument()
    expect(screen.getByText(/95,90 €/)).toBeInTheDocument()
    expect(document.querySelectorAll('[data-plan]')).toHaveLength(4)
    // Grand cabinet : pas de prix publié
    expect(screen.getByText('Grand cabinet')).toBeInTheDocument()
    expect(screen.getByText('Sur mesure')).toBeInTheDocument()
    // Aucune offre n'est « recommandée » : on ne connaît pas la situation du praticien.
    expect(screen.queryByText(/recommand/i)).not.toBeInTheDocument()
    expect(screen.getByText(/TVA non applicable, art\. 293 B du CGI/)).toBeInTheDocument()
    expect(screen.queryByText(/\bHT\b/)).not.toBeInTheDocument()
  })

  it("sans avoir coché les conditions, un clic sur « Choisir l'abonnement » explique quoi faire au lieu de partir payer", () => {
    renderPage()
    const choose = screen.getByRole('button', { name: "Choisir l'abonnement" })
    expect(choose).toBeEnabled() // pas de bouton grisé sans explication

    fireEvent.click(choose)
    expect(screen.getByRole('alert')).toHaveTextContent(/Cochez la case/)
    expect(screen.getByRole('alert')).toHaveTextContent(/choisir un abonnement/)
    expect(mutateCheckout).not.toHaveBeenCalled()
    expect(screen.getByRole('checkbox')).toHaveAttribute('aria-invalid', 'true')
  })

  it("une fois les conditions cochées, le message disparaît et le paiement démarre", () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: "Choisir l'abonnement" }))
    expect(screen.getByRole('alert')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: "Choisir l'abonnement" }))
    expect(mutateCheckout).toHaveBeenCalledTimes(1)
    expect(mutateCheckout.mock.calls[0][0]).toMatchObject({ plan: 'pro' })
  })

  it("explique qu'on ne paie jamais avant la validation du dossier, et bloque le paiement", () => {
    state.doctor = { id: 'doc-1', verification_status: 'pending', plan: 'free' }
    renderPage()
    expect(screen.getByText(/vous ne payez jamais avant/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox'))
    expect(screen.getByRole('button', { name: "Choisir l'abonnement" })).toBeDisabled()
  })

  it("pour un abonné : montre l'état, la date de renouvellement et le bouton de gestion (portail)", () => {
    state.hasPro = true
    state.doctor = { id: 'doc-1', verification_status: 'verified', plan: 'pro' }
    state.subscriptions = [{ status: 'active', current_period_end: '2026-12-01T10:00:00Z', cancel_at_period_end: false, created_at: '2026-10-13' }]
    renderPage()

    expect(screen.getByText(/prochain renouvellement le 1 décembre 2026/)).toBeInTheDocument()
    expect(screen.getByText(/Votre offre actuelle/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Gérer mon abonnement' }))
    expect(mutatePortal).toHaveBeenCalledTimes(1)
  })

  it("l'offre grand cabinet (plus de 5 praticiens) mène au questionnaire de devis, sans paiement", () => {
    renderPage()
    const link = screen.getByRole('link', { name: 'Demander un devis' })
    expect(link.getAttribute('href')).toBe('/devis-cabinet')
    // pas de paiement en ligne pour cette offre, même conditions cochées
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(link)
    expect(mutateCheckout).not.toHaveBeenCalled()
  })

  it("un abonné peut revenir à l'offre gratuite : le bouton ouvre le portail de résiliation", () => {
    state.hasPro = true
    state.doctor = { id: 'doc-1', verification_status: 'verified', plan: 'pro' }
    state.subscriptions = [{ status: 'active', current_period_end: '2026-12-01T10:00:00Z', cancel_at_period_end: false, created_at: '2026-10-13' }]
    renderPage()

    expect(screen.getByText(/jusqu'à la fin de la période déjà payée/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: "Revenir à l'offre gratuite" }))
    expect(mutatePortal).toHaveBeenCalledTimes(1)
  })

  it("si la résiliation est déjà programmée, annonce la date du retour à la gratuite sans proposer le bouton", () => {
    state.hasPro = true
    state.doctor = { id: 'doc-1', verification_status: 'verified', plan: 'pro' }
    state.subscriptions = [{ status: 'active', current_period_end: '2026-12-01T10:00:00Z', cancel_at_period_end: true, created_at: '2026-10-13' }]
    renderPage()

    expect(screen.getByText(/Retour à l'offre gratuite prévu le 1 décembre 2026/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: "Revenir à l'offre gratuite" })).not.toBeInTheDocument()
  })

  it("une offre « fondateur » (sans abonnement Stripe) est présentée comme offerte, sans bouton de gestion", () => {
    state.hasPro = true
    state.doctor = { id: 'doc-1', verification_status: 'verified', plan: 'pro' }
    renderPage()
    expect(screen.getByText(/offert par Banimak/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Gérer mon abonnement' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: "Revenir à l'offre gratuite" })).not.toBeInTheDocument()
  })

  it("au retour d'un paiement réussi, annonce l'activation en cours puis l'abonnement actif", () => {
    renderPage('?paiement=succes')
    expect(screen.getByText(/Activation de votre abonnement en cours/)).toBeInTheDocument()
  })

  it("confirme l'activation quand l'offre est bien passée en abonnement", () => {
    state.hasPro = true
    state.doctor = { id: 'doc-1', verification_status: 'verified', plan: 'pro' }
    renderPage('?paiement=succes')
    expect(screen.getByText(/votre abonnement est actif/)).toBeInTheDocument()
    // mène au tableau de bord, où la visite guidée se lance à la première arrivée
    expect(screen.getByRole('link', { name: 'Découvrir mon espace' })).toHaveAttribute('href', '/dashboard/doctor')
  })

  it("au retour d'un paiement annulé, rassure : rien n'a été débité", () => {
    renderPage('?paiement=annule')
    expect(screen.getByText(/rien n'a été débité/)).toBeInTheDocument()
  })

  it("ne met aucune offre en avant par défaut, puis passe en orange la carte survolée (jamais deux à la fois)", () => {
    const { container } = renderPage()
    const card = (id: string) => container.querySelector(`[data-plan="${id}"]`)!
    for (const id of ['free', 'pro', 'cabinet']) expect(card(id).getAttribute('data-highlighted')).toBe('false')

    fireEvent.mouseEnter(card('cabinet'))
    expect(card('cabinet').getAttribute('data-highlighted')).toBe('true')
    expect(card('pro').getAttribute('data-highlighted')).toBe('false')

    fireEvent.mouseEnter(card('pro'))
    expect(card('pro').getAttribute('data-highlighted')).toBe('true')
    expect(card('cabinet').getAttribute('data-highlighted')).toBe('false')
  })

  it("la formule gratuite ne passe jamais en orange, même survolée", () => {
    const { container } = renderPage()
    const free = container.querySelector('[data-plan="free"]')!
    fireEvent.mouseEnter(free)
    expect(free.getAttribute('data-highlighted')).toBe('false')
    expect(container.querySelector('[data-plan="pro"]')!.getAttribute('data-highlighted')).toBe('false')
  })

  it("pour le cabinet aussi : sans conditions cochées, un message s'affiche et rien ne s'ouvre", () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: "Choisir l'abonnement cabinet" }))
    expect(screen.getByRole('alert')).toHaveTextContent(/Cochez la case/)
    expect(screen.queryByPlaceholderText('Nom du cabinet')).not.toBeInTheDocument()
    expect(mutateCheckout).not.toHaveBeenCalled()
  })

  it("cabinet sans cabinet existant : demande le nom avant d'aller payer", () => {
    renderPage()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: "Choisir l'abonnement cabinet" }))

    const next = screen.getByRole('button', { name: 'Continuer vers le paiement' })
    expect(next).toBeDisabled() // nom vide
    fireEvent.change(screen.getByPlaceholderText('Nom du cabinet'), { target: { value: 'Cabinet du Parc' } })
    fireEvent.change(screen.getByPlaceholderText('Ville (facultatif)'), { target: { value: 'Paris' } })
    expect(next).toBeEnabled()
    fireEvent.click(next)

    expect(mutateCheckout.mock.calls[0][0]).toEqual({ plan: 'cabinet', clinicName: 'Cabinet du Parc', clinicCity: 'Paris' })
  })

  it("un membre qui n'est pas le créateur du cabinet ne peut pas l'activer", () => {
    state.clinic = { id: 'c1', owner_id: 'autre', plan: 'free' }
    renderPage()
    expect(screen.getByText(/Seul le créateur du cabinet peut activer/)).toBeInTheDocument()
  })

  describe('pendant le pré-lancement', () => {
    beforeEach(() => { state.launch = { phase: 'prelaunch', publicLaunchDate: '2027-01-15' } })

    it("annonce qu'aucun paiement n'est possible et affiche la date d'ouverture", () => {
      renderPage()
      const banner = screen.getByTestId('prelaunch-banner')
      expect(banner).toHaveTextContent(/aucun paiement/i)
      expect(banner).toHaveTextContent(/15 janvier/)
    })

    it('remplace les boutons de paiement par un choix de formule, sans jamais lancer le paiement', () => {
      renderPage()
      expect(screen.queryByText("Choisir l'abonnement")).not.toBeInTheDocument()
      expect(screen.queryByText("Choisir l'abonnement cabinet")).not.toBeInTheDocument()
      fireEvent.click(screen.getAllByText('Je choisis cette formule')[1])
      expect(mutateIntended).toHaveBeenCalledWith('pro')
      expect(mutateCheckout).not.toHaveBeenCalled()
    })

    it('marque la formule déjà choisie', () => {
      state.intended = 'cabinet'
      renderPage()
      expect(screen.getByText('✓ Formule choisie')).toBeInTheDocument()
      expect(screen.getByTestId('prelaunch-banner')).toHaveTextContent('Votre choix actuel : Abonnement cabinet')
    })

    it("ne demande pas d'accepter les conditions d'un abonnement qu'on ne paie pas", () => {
      renderPage()
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    })
  })
})

describe('SubscriptionPage : carte enregistrée dès l\'inscription', () => {
  const visa = { brand: 'visa', last4: '4242', expMonth: 8, expYear: 2030 }

  it("propose de lancer l'abonnement sur la carte enregistrée, au lieu de repasser par le paiement", () => {
    state.card = visa
    renderPage()
    expect(screen.getByRole('button', { name: 'Lancer mon abonnement' })).toBeInTheDocument()
    expect(screen.getByTestId('saved-card-line')).toHaveTextContent('Carte Visa •••• 4242')
    expect(screen.queryByRole('button', { name: "Choisir l'abonnement" })).not.toBeInTheDocument()
  })

  it("sans les conditions cochées, un clic explique quoi faire et ne lance rien", () => {
    state.card = visa
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Lancer mon abonnement' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/Cochez la case/)
    expect(mutateWithCard).not.toHaveBeenCalled()
  })

  it("une fois les conditions cochées, lance l'abonnement sur la carte (sans ouvrir la page de paiement)", () => {
    state.card = visa
    renderPage()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Lancer mon abonnement' }))
    expect(mutateWithCard).toHaveBeenCalledTimes(1)
    expect(mutateCheckout).not.toHaveBeenCalled()
  })

  it("si la banque refuse, explique et propose la page de paiement classique", () => {
    state.card = visa
    state.cardError = Object.assign(new Error('Votre carte a été refusée.'), { code: 'card_refused' })
    renderPage()
    fireEvent.click(screen.getByRole('checkbox'))
    expect(screen.getByRole('alert')).toHaveTextContent('Votre carte a été refusée.')
    fireEvent.click(screen.getByRole('button', { name: 'Continuer vers le paiement' }))
    expect(mutateCheckout).toHaveBeenCalledTimes(1)
    expect(mutateCheckout.mock.calls[0][0]).toMatchObject({ plan: 'pro' })
  })

  it("une erreur sans rapport avec la carte n'ajoute pas ce secours", () => {
    state.card = visa
    state.cardError = Object.assign(new Error('Le service de paiement n\'a pas répondu.'), { code: 'stripe_error' })
    renderPage()
    expect(screen.queryByRole('button', { name: 'Continuer vers le paiement' })).not.toBeInTheDocument()
  })

  it("avant la validation du dossier, le bouton reste fermé", () => {
    state.card = visa
    state.doctor = { id: 'doc-1', verification_status: 'pending', plan: 'free' }
    renderPage()
    expect(screen.getByRole('button', { name: 'Lancer mon abonnement' })).toBeDisabled()
  })
})
