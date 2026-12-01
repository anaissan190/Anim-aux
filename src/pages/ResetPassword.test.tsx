import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const updateUser = vi.fn()
vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { updateUser: (...a: unknown[]) => updateUser(...a) } },
  initialUrlHash: '',
}))

import ResetPassword from './ResetPassword'
import { RESET_PASSWORD_MESSAGES } from '@/lib/authErrors'

function renderPage() {
  return render(<MemoryRouter><ResetPassword /></MemoryRouter>)
}

function submit(password: string) {
  fireEvent.change(screen.getByPlaceholderText('Nouveau mot de passe (min. 8 caractères)'), { target: { value: password } })
  fireEvent.change(screen.getByPlaceholderText('Confirmer le mot de passe'), { target: { value: password } })
  fireEvent.click(screen.getByRole('button', { name: 'Mettre à jour le mot de passe' }))
}

beforeEach(() => { vi.clearAllMocks() })

describe("ResetPassword — message d'erreur", () => {
  it("dit de choisir un nouveau mot de passe quand c'est le même que l'ancien, sans parler de lien expiré", async () => {
    updateUser.mockResolvedValue({ data: {}, error: { code: 'same_password', message: 'New password should be different from the old password.' } })
    renderPage()
    submit('ancienmotdepasse')
    expect(await screen.findByText(RESET_PASSWORD_MESSAGES.samePassword)).toBeInTheDocument()
    expect(screen.queryByText(/expiré/i)).not.toBeInTheDocument()
  })

  it('montre en petit le détail technique de la réponse de Supabase pour pouvoir diagnostiquer', async () => {
    updateUser.mockResolvedValue({ data: {}, error: { code: 'weird_code', status: 400, message: 'Something odd' } })
    renderPage()
    submit('unnouveaumotdepasse')
    const detail = await screen.findByTestId('reset-error-detail')
    expect(detail.textContent).toContain('weird_code · 400 · Something odd')
  })

  it('garde le message « lien expiré » quand la session de récupération est absente', async () => {
    updateUser.mockResolvedValue({ data: {}, error: { message: 'Auth session missing!' } })
    renderPage()
    submit('unnouveaumotdepasse')
    expect(await screen.findByText(RESET_PASSWORD_MESSAGES.expiredLink)).toBeInTheDocument()
  })

  it("n'appelle pas Supabase quand les deux champs ne correspondent pas", async () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('Nouveau mot de passe (min. 8 caractères)'), { target: { value: 'motdepasse1' } })
    fireEvent.change(screen.getByPlaceholderText('Confirmer le mot de passe'), { target: { value: 'motdepasse2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mettre à jour le mot de passe' }))
    await waitFor(() => expect(screen.getByText('Les mots de passe ne correspondent pas.')).toBeInTheDocument())
    expect(updateUser).not.toHaveBeenCalled()
  })

  it('affiche la confirmation quand le mot de passe est bien mis à jour', async () => {
    updateUser.mockResolvedValue({ data: {}, error: null })
    renderPage()
    submit('unnouveaumotdepasse')
    expect(await screen.findByText('Mot de passe mis à jour !')).toBeInTheDocument()
  })
})
