import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'

const state = {
  canSell: true, phase: 'open', card: null as any, loading: false, setupError: null as any,
  syncMode: 'ok' as 'ok' | 'error',
}
const setupMutate = vi.fn()
const syncMutate = vi.fn((_: unknown, opts: { onSuccess?: () => void; onError?: (e: Error) => void }) => {
  if (state.syncMode === 'ok') opts.onSuccess?.()
  else opts.onError?.(new Error("Aucune carte bancaire n'a été enregistrée."))
})

vi.mock('@/hooks/useData', () => ({
  useLaunchSettings: () => ({ data: { phase: state.phase } }),
  useMyCard: () => ({ data: state.card, isLoading: state.loading }),
  useStartCardSetup: () => ({ mutate: setupMutate, isPending: false, error: state.setupError }),
  useSyncCard: () => ({ mutate: syncMutate }),
}))
vi.mock('@/lib/nativeApp', () => ({ canSellSubscriptions: () => state.canSell }))
import CardOnFileBox, { CardReturnNotice } from './CardOnFileBox'

const visa = { brand: 'visa', last4: '4242', expMonth: 8, expYear: 2099 }
const trial = { paid: false, used: 3, quota: 10 }

function Probe() { const l = useLocation(); return <div data-testid="where">{l.pathname}{l.search}</div> }
const renderBox = (props: Partial<React.ComponentProps<typeof CardOnFileBox>> = {}) =>
  render(<MemoryRouter><CardOnFileBox variant="onboarding" quota={trial} {...props} /></MemoryRouter>)

beforeEach(() => {
  vi.clearAllMocks()
  state.canSell = true; state.phase = 'open'; state.card = null; state.loading = false; state.setupError = null; state.syncMode = 'ok'
})

describe('CardOnFileBox : sans carte', () => {
  it("à l'inscription : « 0 € aujourd'hui » et les premiers rendez-vous offerts", () => {
    renderBox()
    const box = screen.getByTestId('card-missing')
    expect(box).toHaveTextContent('Enregistrez votre carte, rien ne sera prélevé')
    expect(box).toHaveTextContent("0 € aujourd'hui")
    expect(box).toHaveTextContent('Paiement sécurisé par Stripe')
  })

  it("ailleurs : un avertissement discret qui compte le rendez-vous suivant le quota", () => {
    renderBox({ variant: 'default', quota: { paid: false, used: 3, quota: 15 } })
    expect(screen.getByTestId('card-missing')).toHaveTextContent('au 16e rendez-vous')
  })

  it("le bouton ouvre la page d'enregistrement de Stripe", () => {
    renderBox()
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer ma carte' }))
    expect(setupMutate).toHaveBeenCalledTimes(1)
  })

  it("affiche l'erreur du service de paiement", () => {
    state.setupError = new Error("Le service de paiement n'a pas répondu.")
    renderBox()
    expect(screen.getByRole('alert')).toHaveTextContent("n'a pas répondu")
  })
})

describe('CardOnFileBox : carte enregistrée', () => {
  it('montre la carte, son expiration et rassure', () => {
    state.card = visa
    renderBox({ variant: 'default' })
    const box = screen.getByTestId('card-on-file')
    expect(box).toHaveTextContent('Carte Visa •••• 4242')
    expect(box).toHaveTextContent('expire 08/99')
    expect(box).toHaveTextContent('Aucun prélèvement avant le 11e rendez-vous')
    expect(screen.queryByTestId('card-missing')).toBeNull()
  })

  it('permet de la remplacer', () => {
    state.card = visa
    renderBox()
    fireEvent.click(screen.getByRole('button', { name: 'Modifier ma carte' }))
    expect(setupMutate).toHaveBeenCalledTimes(1)
  })

  it("prévient quand la carte a expiré", () => {
    state.card = { ...visa, expMonth: 1, expYear: 2020 }
    renderBox()
    expect(screen.getByTestId('card-on-file').getAttribute('data-state')).toBe('expired')
    expect(screen.getByTestId('card-on-file')).toHaveTextContent('a expiré')
  })
})

describe('CardOnFileBox : quand ne rien montrer', () => {
  it("dans l'application native (aucun écran de paiement)", () => {
    state.canSell = false
    renderBox()
    expect(screen.queryByTestId('card-missing')).toBeNull()
  })
  it('pendant le pré-lancement', () => {
    state.phase = 'prelaunch'
    renderBox()
    expect(screen.queryByTestId('card-missing')).toBeNull()
  })
  it('pour un abonné (sa carte se gère sur le portail Stripe)', () => {
    state.card = visa
    renderBox({ quota: { paid: true, used: 30, quota: 10 } })
    expect(screen.queryByTestId('card-on-file')).toBeNull()
  })
  it('tant que la carte se charge', () => {
    state.loading = true
    renderBox()
    expect(screen.queryByTestId('card-missing')).toBeNull()
  })
})

describe('CardReturnNotice', () => {
  const renderReturn = (search: string) => render(
    <MemoryRouter initialEntries={[`/dashboard/doctor${search}`]}><CardReturnNotice /><Probe /></MemoryRouter>,
  )

  it('au retour réussi : recopie la carte, confirme, et retire le paramètre en gardant les autres', async () => {
    renderReturn('?tab=profil&carte=succes')
    expect(syncMutate).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('card-return-notice').getAttribute('data-notice')).toBe('saved')
    expect(screen.getByTestId('card-return-notice')).toHaveTextContent("rien n'a été prélevé")
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/dashboard/doctor?tab=profil'))
    expect(screen.getByTestId('where').textContent).not.toContain('carte=')
  })

  it("au retour annulé : rassure sans rien synchroniser", () => {
    renderReturn('?carte=annule')
    expect(syncMutate).not.toHaveBeenCalled()
    expect(screen.getByTestId('card-return-notice').getAttribute('data-notice')).toBe('cancelled')
  })

  it("si Stripe n'a enregistré aucune carte, l'explique", () => {
    state.syncMode = 'error'
    renderReturn('?carte=succes')
    expect(screen.getByTestId('card-return-notice').getAttribute('data-notice')).toBe('error')
    expect(screen.getByTestId('card-return-notice')).toHaveTextContent("Aucune carte bancaire n'a été enregistrée")
  })

  it('sans paramètre : rien ne se passe', () => {
    renderReturn('?tab=profil')
    expect(syncMutate).not.toHaveBeenCalled()
    expect(screen.queryByTestId('card-return-notice')).toBeNull()
  })
})
